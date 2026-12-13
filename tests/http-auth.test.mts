import assert from 'node:assert/strict'
import { test } from 'node:test'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { createApp } from '../server.mts'

test('authentication precedes unknown routes, resource access and field validation',async t=>{
  const server=createApp({dbPath:':memory:'})
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>new Promise(resolve=>server.close(resolve)))
  const api='http://127.0.0.1:'+(server.address() as AddressInfo).port+'/api/v2'
  async function call(path: string,status: number,auth?: string | null,method='GET',body?: unknown) {
    const r=await fetch(api+path,{method,headers:auth?{Authorization:auth}:{},body:JSON.stringify(body)})
    const text=await r.text()
    assert.equal(r.status,status,method+' '+path+' '+text)
    if(method==='HEAD'||[204,304].includes(status)) assert.equal(text,'')
    return text && JSON.parse(text)
  }
  async function session(username: string) {
    const input={username,email:username+'@example.org',password:'demo-only-123'}
    await call('/register',201,null,'POST',input)
    return 'Bearer '+(await call('/login',200,null,'POST',input)).token
  }
  const first=await session('gallery')
  const second=await session('studio')
  await call('/user',401,first.replace(' ','  '))
  await call('/unknown',404,first)
  await call('/tasks/',404,first)
  await call('/tasks',405,first,'HEAD')
  await call('/user',404,first,'HEAD')
  await call('/tasks/not-numeric',404,first)
  await call('/projects/1/tasks',405,first,'HEAD')
  await call('/projects',405,first,'OPTIONS')
  const task=await call('/projects/1/tasks',201,first,'POST',{title:'Poster'})
  const path='/tasks/'+task.id
  await call(path,404,second,'PATCH',{title:1})
  await call(path,304,first,'PATCH',{title:'Poster'})
  const later=await call('/projects/1/tasks',201,first,'POST',{title:'Poster'})
  const sorted=await call('/tasks?sort_by=title&sort_by=id&order_by=asc&order_by=desc',200,first)
  assert.deepEqual(sorted.items.map((item: {id: number})=>item.id),[later.id,task.id])
  await call('/logout',204,first,'POST')
  await call(path,401,first)
  await call('/user',200,second)
})

test('registration errors are ordered and malformed credentials share a generic login error', async t => {
  const server = createApp({dbPath: ':memory:'})
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise(resolve => server.close(resolve)))
  async function check(route: string, body: unknown, status: number, message: string) {
    const response = await fetch('http://127.0.0.1:' + (server.address() as AddressInfo).port + '/api/v2/' + route,
      {method: 'POST', body: JSON.stringify(body)})
    assert.equal(response.status, status)
    assert.deepEqual(await response.json(), {message})
  }
  await check('register', {}, 400, 'username must be between 1 and 64 characters')
  await check('register', {username: 'test', email: 'bad'}, 400, 'Email address is invalid')
  await check('login', {username: [], password: 1}, 401, 'Invalid username or password')
})
