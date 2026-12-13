import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {readFileSync,writeFileSync} from 'node:fs'
import type {AddressInfo} from 'node:net'
import {authClient,testAuthSecret} from './fixtures/session.mts'

// Response shapes: only the fields this script reads.
interface Entity{id:number,title:string}
interface Bucket extends Entity{tasks?:Entity[]}
interface Attachment{id:number,file:{name:string,size:number}}

// The recorded trace starts with the upstream /register and /login. Bittern moved
// accounts to /api/auth (specs/018-better-auth), so it signs up there and is
// compared from the third step on; --record against upstream still uses v2.
const accountSteps=[['POST','/register'],['POST','/login']]

async function exercise(port:number,upstream=false){
  let token:string|undefined
  const trace:[string,string,number,unknown][]=[]
  async function call<T=unknown>(method:string,path:string,body?:unknown,select?:(x:T)=>unknown):Promise<T>{
    const form=body instanceof FormData
    const r=await fetch('http://127.0.0.1:'+port+'/api/v2'+path,{
      method,signal:AbortSignal.timeout(5000),redirect:'error',
      headers:{...(form?{}:{'Content-Type':'application/json'}),...(token?{Authorization:'Bearer '+token}:{})},
      body:form?body:JSON.stringify(body)
    })
    const raw=await r.text()
    let x:unknown=raw
    if(raw && r.headers.get('content-type')?.includes('json'))x=JSON.parse(raw)
    trace.push([method,path.replace(/\d+/g,':id'),r.status,select&&r.ok?select(x as T):null])
    if(r.status===429 || r.status>=500)throw Error(JSON.stringify(trace))
    return x as T
  }
  const username='test'+randomUUID().slice(0,8), password=randomUUID()
  if(upstream){
    await call('POST','/register',{username,password,email:username+'@example.org'})
    token=(await call<{token:string}>('POST','/login',{username,password})).token
  }else{
    const origin='http://127.0.0.1:'+port
    token=await authClient(origin,(path,init)=>fetch(origin+path,{...init,signal:AbortSignal.timeout(5000),redirect:'error'}))
      .signUp({username,password})
  }
  const p=await call<{id:number,views:{view_kind:string}[]}>('POST','/projects',{title:'Studio'},x=>x.views.map(v=>v.view_kind))
  const project='/projects/'+p.id
  const create=(title:string)=>call<Entity>('POST',project+'/tasks',{title},x=>x.title)
  const a=await create('Design'), b=await create('Review')
  const path='/tasks/'+a.id
  const views=await call<{items:(Entity&{view_kind:string})[]}>('GET',project+'/views',undefined,x=>x.items.map(v=>v.title))
  const kanban=views.items.find(v=>v.view_kind==='kanban')
  assert.ok(kanban)
  const board=project+'/views/'+kanban.id
  const buckets=await call<{items:Entity[]}>('GET',board+'/buckets',undefined,x=>x.items.map(v=>v.title))
  const custom=await call<Entity>('POST',board+'/buckets',{title:'Waiting'},x=>x.title)
  for(const bucket of [custom,buckets.items[2]]){
    await call<{bucket_id:number}>('PUT',board+'/buckets/'+bucket.id+'/tasks',{task_id:a.id},x=>x.bucket_id===bucket.id)
    await call<{items:Bucket[]}>('GET',board+'/buckets/tasks',undefined,x=>x.items.find(v=>v.id===bucket.id)?.tasks?.map(t=>t.title))
    await call<{done:boolean}>('GET',path,undefined,x=>x.done)
  }
  const comments=path+'/comments'
  await call('POST',comments,{comment:''})
  const c=await call<{id:number,comment:string}>('POST',comments,{comment:'Draft'},x=>x.comment)
  await call<{comment:string}>('PATCH',comments+'/'+c.id,{comment:'Ready'},x=>x.comment)
  await call<{items:{comment:string}[]}>('GET',comments,undefined,x=>x.items.map(y=>y.comment))
  await call('DELETE',comments+'/'+c.id)
  await call('GET',comments+'/'+c.id)
  const l=await call<{id:number,title:string,hex_color:string}>('POST','/labels',{title:'Art',hex_color:'#127755'},x=>[x.title,x.hex_color])
  for(let i=0;i<2;i++)await call('POST',path+'/labels',{label_id:l.id})
  await call<{labels?:{title:string}[]}>('GET',path,undefined,x=>x.labels?.map(y=>y.title))
  await call('DELETE',path+'/labels/'+l.id)
  await call('DELETE','/labels/'+l.id)
  const relation={other_task_id:b.id,relation_kind:'subtask'}
  await call('POST',path+'/relations',relation)
  await call('POST',path+'/relations',relation)
  await call<{related_tasks:object}>('GET','/tasks/'+b.id,undefined,x=>Object.keys(x.related_tasks))
  await call('DELETE',path+'/relations/subtask/'+b.id)
  const files=path+'/attachments'
  const form=new FormData()
  form.append('files',new Blob(['test body'],{type:'text/plain'}),'notes.txt')
  const upload=await call<{success:Attachment[]}>('POST',files,form,x=>x.success.map(a=>[a.file.name,a.file.size]))
  await call<{items:Attachment[]}>('GET',files,undefined,x=>x.items.map(a=>a.file.name))
  const file=files+'/'+upload.success[0].id
  await call('GET',file,undefined,x=>x)
  await call('DELETE',file)
  await call('GET',file)
  await call('DELETE',project)
  return trace
}

const file=new URL('../docs/compat-v2.json',import.meta.url)
if(process.argv.includes('--record')){
  const trace=await exercise(34757,true)
  assert.deepEqual(await exercise(34757,true),trace)
  writeFileSync(file,JSON.stringify(trace,null,2)+'\n')
  console.log(trace)
}else{
  const {createApp}=await import('../server.mts')
  const server=createApp({dbPath:':memory:',authSecret:testAuthSecret})
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  try{
    const recorded=JSON.parse(readFileSync(file,'utf8'))
    assert.deepEqual(recorded.slice(0,2).map(([method,path]:[string,string])=>[method,path]),accountSteps)
    const expected=recorded.slice(accountSteps.length)
    const actual=await exercise((server.address() as AddressInfo).port)
    assert.deepEqual(actual,expected)
    console.log(actual.length+' responses match • views, buckets, comments, labels, relations, files')
  }finally{server.close()}
}
