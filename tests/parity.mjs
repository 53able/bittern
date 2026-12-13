import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {readFileSync,writeFileSync} from 'node:fs'

import {createServer} from 'node:http'
import {once} from 'node:events'

async function exercise(port,timeout=5000) {
  let token
  const trace=[]
  async function call(method,path,body,project=()=>({})) {
    const response=await fetch('http://127.0.0.1:'+port+'/api/v2'+path,{
      method,signal:AbortSignal.timeout(timeout), redirect:'error',
      headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},
      body:JSON.stringify(body)
    })
    const data=await response.json().catch(()=>null)
    trace.push([method,path.replace(/\d+/g,':id'),response.status,response.ok?project(data):{}])
    if(!response.ok && ![304,400,404,422].includes(response.status)) throw Error(JSON.stringify(trace))
    return data
  }
  const username='case'+randomUUID().slice(0,8)
  const password=randomUUID()
  await call('POST','/register',{username,password,email:username+'@example.org'})
  token=(await call('POST','/login',{username,password})).token
  const p=await call('POST','/projects',{title:'Launch'},x=>x.title)
  const tasks='/projects/'+p.id+'/tasks'
  await call('POST',tasks,{title:''})
  const fields=x=>[x.title,x.priority,x.done,x.project_id===p.id]
  const t=await call('POST',tasks,{title:'Review',priority:3},fields)
  const path='/tasks/'+t.id
  await call('GET',tasks,undefined,x=>x.items.map(fields))
  for(const done of [true,true,false]) await call('PATCH',path,{done},fields)
  await Promise.all([1,2].map(()=>call('GET',path,undefined,fields)))
  await call('DELETE',path)
  await call('GET',path)
  await call('GET',tasks,undefined,x=>x.items.length)
  await call('DELETE','/projects/'+p.id)
  return trace
}

const file=new URL('../docs/oracle.json',import.meta.url)
if(process.argv.includes('--record')){
  const trace=await exercise(34756)
  assert.deepEqual(await exercise(34756),trace)
  console.log(trace)
  writeFileSync(file,JSON.stringify(trace,null,2)+'\n')
}else{
  const expected=JSON.parse(readFileSync(file))
  const mutant=structuredClone(expected)
  mutant[6][3][2]=false
  assert.throws(()=>assert.deepEqual(mutant,expected))
  assert.throws(()=>assert.deepEqual(expected.slice(0,-1),expected))
  // A stalled or disconnected peer must fail the run, even before login.
  for(const fault of ['disconnect','timeout']){
    const peer=createServer(req=>{ if(fault==='disconnect')req.socket.destroy() })
    peer.listen(0,'127.0.0.1')
    await once(peer,'listening')
    try{
      await assert.rejects(exercise(peer.address().port,fault==='timeout'?100:5000),
        {name:fault==='timeout'?'TimeoutError':'TypeError'})
    }finally{
      peer.closeAllConnections()
      peer.close()
    }
  }
  const {createApp}=await import('../server.mjs')
  const server=createApp({dbPath:':memory:'})
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  let actual
  try{ actual=await exercise(server.address().port) }
  finally{ server.close() }
  assert.deepEqual(actual,expected)
  console.log(actual.length+' responses match Vikunja v2.8.0 • mutation detected')
}
