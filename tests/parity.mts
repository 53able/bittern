import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {readFileSync,writeFileSync} from 'node:fs'

import {createServer} from 'node:http'
import {once} from 'node:events'
import type {AddressInfo} from 'node:net'
import {authClient,testAuthSecret} from './fixtures/session.mts'

// Response shape: only the fields this script reads.
interface Task{id:number,title:string,priority:number,done:boolean,project_id:number}

// The recorded trace starts with the upstream /register and /login. Bittern moved
// accounts to /api/auth (specs/019-better-auth), so it signs up there and is
// compared from the third step on; --record against upstream still uses v2.
const accountSteps=[['POST','/register'],['POST','/login']]

async function exercise(port:number,timeout=5000,upstream=false) {
  let token:string|undefined
  const trace:[string,string,number,unknown][]=[]
  async function call<T=unknown>(method:string,path:string,body?:unknown,project:(data:T)=>unknown=()=>({})):Promise<T> {
    const response=await fetch('http://127.0.0.1:'+port+'/api/v2'+path,{
      method,signal:AbortSignal.timeout(timeout), redirect:'error',
      headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},
      body:JSON.stringify(body)
    })
    const data:T=await response.json().catch(()=>null)
    trace.push([method,path.replace(/\d+/g,':id'),response.status,response.ok?project(data):{}])
    if(!response.ok && ![304,400,404,422].includes(response.status)) throw Error(JSON.stringify(trace))
    return data
  }
  const username='case'+randomUUID().slice(0,8)
  const password=randomUUID()
  if(upstream){
    await call('POST','/register',{username,password,email:username+'@example.org'})
    token=(await call<{token:string}>('POST','/login',{username,password})).token
  }else{
    const origin='http://127.0.0.1:'+port
    token=await authClient(origin,(path,init)=>fetch(origin+path,{...init,signal:AbortSignal.timeout(timeout),redirect:'error'}))
      .signUp({username,password})
  }
  const p=await call<{id:number,title:string}>('POST','/projects',{title:'Launch'},x=>x.title)
  const tasks='/projects/'+p.id+'/tasks'
  await call('POST',tasks,{title:''})
  const fields=(x:Task)=>[x.title,x.priority,x.done,x.project_id===p.id]
  const t=await call('POST',tasks,{title:'Review',priority:3},fields)
  const path='/tasks/'+t.id
  await call<{items:Task[]}>('GET',tasks,undefined,x=>x.items.map(fields))
  for(const done of [true,true,false]) await call('PATCH',path,{done},fields)
  await Promise.all([1,2].map(()=>call('GET',path,undefined,fields)))
  await call('DELETE',path)
  await call('GET',path)
  await call<{items:Task[]}>('GET',tasks,undefined,x=>x.items.length)
  await call('DELETE','/projects/'+p.id)
  return trace
}

const file=new URL('../docs/oracle.json',import.meta.url)
if(process.argv.includes('--record')){
  const trace=await exercise(34756,5000,true)
  assert.deepEqual(await exercise(34756,5000,true),trace)
  console.log(trace)
  writeFileSync(file,JSON.stringify(trace,null,2)+'\n')
}else{
  const recorded=JSON.parse(readFileSync(file,'utf8'))
  assert.deepEqual(recorded.slice(0,2).map(([method,path]:[string,string])=>[method,path]),accountSteps)
  const expected=recorded.slice(accountSteps.length)
  const mutant=structuredClone(expected)
  mutant[4][3][2]=false
  assert.throws(()=>assert.deepEqual(mutant,expected))
  assert.throws(()=>assert.deepEqual(expected.slice(0,-1),expected))
  // A stalled or disconnected peer must fail the run, even before login.
  for(const fault of ['disconnect','timeout']){
    const peer=createServer(req=>{ if(fault==='disconnect')req.socket.destroy() })
    peer.listen(0,'127.0.0.1')
    await once(peer,'listening')
    try{
      await assert.rejects(exercise((peer.address() as AddressInfo).port,fault==='timeout'?100:5000),
        {name:fault==='timeout'?'TimeoutError':'TypeError'})
    }finally{
      peer.closeAllConnections()
      peer.close()
    }
  }
  const {createApp}=await import('../server.mts')
  const server=createApp({dbPath:':memory:',authSecret:testAuthSecret})
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  let actual
  try{ actual=await exercise((server.address() as AddressInfo).port) }
  finally{ server.close() }
  assert.deepEqual(actual,expected)
  console.log(actual.length+' responses match Vikunja v2.8.0 after sign-up through /api/auth • mutation detected')
}
