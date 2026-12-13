import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createApi, session } from '../dist/web/api.js'
import { read, readFile } from '../dist/web/rpc.js'
import { createHonoApp } from '../dist/server/app.js'

function setup(t, send) {
  const previous = Object.getOwnPropertyDescriptor(globalThis,'sessionStorage')
  const storage = new Map()
  Object.defineProperty(globalThis,'sessionStorage',{configurable:true,value:{
    setItem:(key,value)=>storage.set(key,value), getItem:key=>storage.get(key)??null, removeItem:key=>storage.delete(key),
  }})
  t.after(()=>{
    if (previous) Object.defineProperty(globalThis,'sessionStorage',previous)
    else delete globalThis.sessionStorage
  })
  t.mock.method(globalThis,'fetch',send)
  const events = []
  const api = createApi(()=>events.push('expired'),()=>events.push('write'))
  return {api,events}
}

test('hc uses real v2 paths, unchanged 304 and bodyless deletes without duplicate notifications',async t=>{
  const {app,close} = createHonoApp({dbPath:':memory:'})
  t.after(close)
  const {api,events} = setup(t,(url,init)=>app.request(url,init))
  const credentials = {username:'rpc-user',password:'example-password'}
  await api.client.register.$post({json:{...credentials,email:'rpc@example.org'}})
  session.start((await read(api.client.login.$post({json:credentials}))).token)
  assert.equal((await api.user()).username,credentials.username)
  const [project] = await api.projects()
  events.length = 0
  const task = await api.createTask(project.id,{title:'Draft'})
  assert.equal((await api.task(task.id)).title,'Draft')
  assert.equal(await api.updateTask(task.id,{title:'Draft'}),undefined)
  assert.equal((await api.updateTask(task.id,{priority:1})).priority,1)
  assert.equal(await api.deleteTask(task.id),undefined)
  await api.client.logout.$post()
  assert.deepEqual(events,['write','write','write'])
  await assert.rejects(api.user(),/Authentication required/)
  assert.deepEqual(events,['write','write','write','expired'])
})

test('an obsolete 401 cannot sign out a new account, failed writes preserve detail and never announce',async t=>{
  const tokens = []
  const {api,events} = setup(t,(_url,init)=>{
    tokens.push(init.headers.get('Authorization'))
    if (tokens.length === 1) {
      session.start('second')
      return Response.json({message:'Expired'},{status:401})
    }
    return Response.json({detail:'Rejected'},{status:422})
  })
  session.start('first')
  await assert.rejects(api.user(),/ログイン状態が変わりました/)
  await assert.rejects(api.updateTask(4,{done:true}),/Rejected/)
  assert.deepEqual(tokens,['Bearer first','Bearer second'])
  assert.deepEqual(events,[])
})

test('account changes while reading JSON or a download invalidate the body',async t=>{
  setup(t,()=>assert.fail('unexpected network request'))
  for (const format of ['json','blob']) {
    session.start('original')
    const started = Promise.withResolvers()
    const body = Promise.withResolvers()
    const response = {status:200,[format]:()=>{started.resolve();return body.promise}}
    const result = (format==='json' ? read : readFile)(Promise.resolve(response))
    await started.promise
    session.start('new')
    body.resolve(format==='json' ? {id:1} : new Blob(['private']))
    await assert.rejects(result,/ログイン状態が変わりました/)
  }
})
