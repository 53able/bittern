import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {readFileSync,writeFileSync} from 'node:fs'

async function exercise(port){
  let token
  const trace=[]
  async function call(method,path,body,select){
    const form=body instanceof FormData
    const r=await fetch('http://127.0.0.1:'+port+'/api/v2'+path,{
      method,signal:AbortSignal.timeout(5000),redirect:'error',
      headers:{...(form?{}:{'Content-Type':'application/json'}),...(token?{Authorization:'Bearer '+token}:{})},
      body:form?body:JSON.stringify(body)
    })
    const raw=await r.text()
    let x=raw
    if(raw && r.headers.get('content-type')?.includes('json'))x=JSON.parse(raw)
    trace.push([method,path.replace(/\d+/g,':id'),r.status,select&&r.ok?select(x):null])
    if(r.status===429 || r.status>=500)throw Error(JSON.stringify(trace))
    return x
  }
  const username='test'+randomUUID().slice(0,8), password=randomUUID()
  await call('POST','/register',{username,password,email:username+'@example.org'})
  token=(await call('POST','/login',{username,password})).token
  const p=await call('POST','/projects',{title:'Studio'},x=>x.views.map(v=>v.view_kind))
  const project='/projects/'+p.id
  const create=title=>call('POST',project+'/tasks',{title},x=>x.title)
  const a=await create('Design'), b=await create('Review')
  const path='/tasks/'+a.id
  const views=await call('GET',project+'/views',undefined,x=>x.items.map(v=>v.title))
  const board=project+'/views/'+views.items.find(v=>v.view_kind==='kanban').id
  const buckets=await call('GET',board+'/buckets',undefined,x=>x.items.map(v=>v.title))
  const custom=await call('POST',board+'/buckets',{title:'Waiting'},x=>x.title)
  for(const bucket of [custom,buckets.items[2]]){
    await call('PUT',board+'/buckets/'+bucket.id+'/tasks',{task_id:a.id},x=>x.bucket_id===bucket.id)
    await call('GET',board+'/buckets/tasks',undefined,x=>x.items.find(v=>v.id===bucket.id).tasks?.map(t=>t.title))
    await call('GET',path,undefined,x=>x.done)
  }
  const comments=path+'/comments'
  await call('POST',comments,{comment:''})
  const c=await call('POST',comments,{comment:'Draft'},x=>x.comment)
  await call('PATCH',comments+'/'+c.id,{comment:'Ready'},x=>x.comment)
  await call('GET',comments,undefined,x=>x.items.map(y=>y.comment))
  await call('DELETE',comments+'/'+c.id)
  await call('GET',comments+'/'+c.id)
  const l=await call('POST','/labels',{title:'Art',hex_color:'#127755'},x=>[x.title,x.hex_color])
  for(let i=0;i<2;i++)await call('POST',path+'/labels',{label_id:l.id})
  await call('GET',path,undefined,x=>x.labels?.map(y=>y.title))
  await call('DELETE',path+'/labels/'+l.id)
  await call('DELETE','/labels/'+l.id)
  const relation={other_task_id:b.id,relation_kind:'subtask'}
  await call('POST',path+'/relations',relation)
  await call('POST',path+'/relations',relation)
  await call('GET','/tasks/'+b.id,undefined,x=>Object.keys(x.related_tasks))
  await call('DELETE',path+'/relations/subtask/'+b.id)
  const files=path+'/attachments'
  const form=new FormData()
  form.append('files',new Blob(['test body'],{type:'text/plain'}),'notes.txt')
  const upload=await call('POST',files,form,x=>x.success.map(a=>[a.file.name,a.file.size]))
  await call('GET',files,undefined,x=>x.items.map(a=>a.file.name))
  const file=files+'/'+upload.success[0].id
  await call('GET',file,undefined,x=>x)
  await call('DELETE',file)
  await call('GET',file)
  await call('DELETE',project)
  return trace
}

const file=new URL('../docs/compat-v2.json',import.meta.url)
if(process.argv.includes('--record')){
  const trace=await exercise(34757)
  assert.deepEqual(await exercise(34757),trace)
  writeFileSync(file,JSON.stringify(trace,null,2)+'\n')
  console.log(trace)
}else{
  const {createApp}=await import('../server.mjs')
  const server=createApp({dbPath:':memory:'})
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  try{
    const expected=JSON.parse(readFileSync(file))
    const actual=await exercise(server.address().port)
    assert.deepEqual(actual,expected)
    console.log(actual.length+' responses match • views, buckets, comments, labels, relations, files')
  }finally{server.close()}
}
