import assert from 'node:assert/strict'
import { test } from 'node:test'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { createApp } from '../server.mts'
import { authClient, testAuthSecret } from './fixtures/session.mts'

test('authentication precedes unknown routes, resource access and field validation',async t=>{
  const server=createApp({dbPath:':memory:',authSecret:testAuthSecret})
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>new Promise(resolve=>server.close(resolve)))
  const origin='http://127.0.0.1:'+(server.address() as AddressInfo).port
  const api=origin+'/api/v2'
  const auth=authClient(origin)
  async function call(path: string,status: number,auth?: string | null,method='GET',body?: unknown) {
    const r=await fetch(api+path,{method,headers:auth?{Authorization:auth}:{},body:JSON.stringify(body)})
    const text=await r.text()
    assert.equal(r.status,status,method+' '+path+' '+text)
    if(method==='HEAD'||[204,304].includes(status)) assert.equal(text,'')
    return text && JSON.parse(text)
  }
  const session=async (username: string)=>'Bearer '+await auth.signUp({username,password:'demo-only-123'})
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
  await auth.signOut(first.slice('Bearer '.length))
  await call(path,401,first)
  await call('/user',200,second)
})

test('the removed v2 account routes need a token, and sign-in failures do not reveal accounts', async t => {
  const server = createApp({dbPath: ':memory:', authSecret: testAuthSecret})
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise(resolve => server.close(resolve)))
  const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  const auth = authClient(origin)
  // Account routes moved to /api/auth (specs/019-better-auth); /api/v2 authenticates first.
  for (const route of ['register', 'login', 'logout']) {
    const response = await fetch(origin + '/api/v2/' + route, {method: 'POST', body: '{}'})
    assert.equal(response.status, 401)
    assert.deepEqual(await response.json(), {message: 'Authentication required'})
  }
  const invalid = await auth.call('/sign-up/email', {username: 'test', name: 'test', email: 'bad', password: 'demo-only-123'})
  assert.equal(invalid.status, 400)
  assert.equal(invalid.token, null)
  await auth.signUp({username: 'known', password: 'demo-only-123'})
  // Two sign-ins stay under the limit of 3 per 10 s.
  const wrongPassword = await auth.call('/sign-in/username', {username: 'known', password: 'not-the-password'})
  const unknownUser = await auth.call('/sign-in/username', {username: 'nobody', password: 'not-the-password'})
  assert.equal(wrongPassword.status, 401)
  assert.deepEqual([unknownUser.status, unknownUser.data], [wrongPassword.status, wrongPassword.data])
})
