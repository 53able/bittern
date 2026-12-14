import { test } from 'node:test'
import type { TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { createApi, session } from '#dist/web/api.js'
import { read, readFile } from '#dist/web/rpc.js'
import { createHonoApp } from '#dist/server/app.js'
import { SessionExpired, changePassword, listSessions, signOut, signUp } from '#dist/web/auth-api.js'
import { testAuthSecret } from './fixtures/session.mts'


/** Installs storage as sessionStorage or localStorage. Passing a tab's earlier storage switches back to that tab. */
function mockStorage(t: TestContext, name: 'sessionStorage' | 'localStorage', storage = new Map<string, string>()) {
  const previous = Object.getOwnPropertyDescriptor(globalThis,name)
  Object.defineProperty(globalThis,name,{configurable:true,value:{
    setItem:(key: string,value: string)=>storage.set(key,value), getItem:(key: string)=>storage.get(key)??null, removeItem:(key: string)=>storage.delete(key),
  }})
  t.after(()=>{
    if (previous) Object.defineProperty(globalThis,name,previous)
    else Reflect.deleteProperty(globalThis,name)
  })
  return storage
}

function setup(t: TestContext, send: (url: string | URL | Request, init?: RequestInit) => Response | Promise<Response>) {
  mockStorage(t,'sessionStorage')
  mockStorage(t,'localStorage')
  t.mock.method(globalThis,'fetch',send)
  const events: string[] = []
  const api = createApi(()=>events.push('expired'),()=>events.push('write'))
  return {api,events}
}

test('a new tab starts with the last sign-in, and each tab keeps its own account',t=>{
  const shared = mockStorage(t,'localStorage')
  const openTab = () => { const own = mockStorage(t,'sessionStorage'); session.restore(); return own }
  openTab()
  assert.equal(session.token(),null)
  session.start('owner')
  openTab()
  assert.equal(session.token(),'owner')
  session.start('other')
  openTab()
  assert.equal(session.token(),'other')
  // Signing out of an older account leaves the later sign-in for the next tab.
  sessionStorage.setItem('token','owner')
  session.end()
  assert.equal(shared.get('token'),'other')
  openTab()
  session.end()
  assert.equal(shared.has('token'),false)
  openTab()
  assert.equal(session.token(),null)
})

test('a tab that signed out does not take over another tab\'s sign-in when reloaded',t=>{
  mockStorage(t,'localStorage')
  const first = mockStorage(t,'sessionStorage')
  session.start('owner')
  mockStorage(t,'sessionStorage')
  session.start('other')
  // Back in the first tab: sign out, then reload it (sessionStorage survives a reload).
  mockStorage(t,'sessionStorage',first)
  session.end()
  session.restore()
  assert.equal(session.token(),null)
  // Signing in again clears the mark.
  session.start('owner')
  session.restore()
  assert.equal(session.token(),'owner')
})

test('a renewed token replaces the shared one only when it was this session\'s',t=>{
  const shared = mockStorage(t,'localStorage')
  const first = mockStorage(t,'sessionStorage')
  session.start('owner')
  session.renew('owner-renewed')
  assert.equal(shared.get('token'),'owner-renewed')
  mockStorage(t,'sessionStorage')
  session.start('other')
  // A password change in the first tab after another tab signed in.
  mockStorage(t,'sessionStorage',first)
  session.renew('owner-again')
  assert.equal(session.token(),'owner-again')
  assert.equal(shared.get('token'),'other')
})

test('a failed write never leaves an earlier account for new tabs, and an unremovable one is reported',t=>{
  const shared = mockStorage(t,'localStorage')
  mockStorage(t,'sessionStorage')
  const stale: string[] = []
  session.watch(()=>stale.push('stale'))
  t.after(()=>session.watch(()=>{}))
  session.start('owner')
  const storage = globalThis.localStorage
  t.mock.method(storage,'setItem',()=>{ throw Error('QuotaExceededError') })
  session.start('other')
  assert.equal(shared.has('token'),false,'the earlier account is not left to new tabs')
  assert.deepEqual(stale,[])
  shared.set('token','other')
  t.mock.method(storage,'removeItem',()=>{ throw Error('SecurityError') })
  session.end()
  assert.deepEqual(stale,['stale'])
  // An unreachable localStorage may still hold an earlier account's token when it comes back.
  Object.defineProperty(globalThis,'localStorage',{configurable:true,get(){ throw Error('SecurityError') }})
  session.start('third')
  assert.deepEqual(stale,['stale','stale'])
})

test('signing out goes on when the signed-out mark cannot be kept',t=>{
  const shared = mockStorage(t,'localStorage')
  const tab = mockStorage(t,'sessionStorage')
  session.start('owner')
  t.mock.method(globalThis.sessionStorage,'setItem',()=>{ throw Error('QuotaExceededError') })
  session.end()
  assert.equal(tab.has('token'),false)
  assert.equal(shared.has('token'),false)
})

test('hc uses real v2 paths, unchanged 304 and bodyless deletes without duplicate notifications',async t=>{
  const {app,close} = createHonoApp({dbPath:':memory:',authSecret:testAuthSecret})
  t.after(close)
  // Same-origin like the page: the browser adds Origin, which better-auth requires.
  const {api,events} = setup(t,(url,init)=>{
    const headers = new Headers(init?.headers)
    headers.set('Origin','http://localhost')
    return app.request(url,{...init,headers})
  })
  const credentials = {username:'rpc-user',password:'example-password'}
  // /api/auth sits outside the hc client (src/web/auth-api.ts) and stores the token in session.
  await signUp({...credentials,email:'rpc@example.org'})
  assert.equal((await api.user()).username,credentials.username)
  const [project] = await api.projects()
  events.length = 0
  const task = await api.createTask(project.id,{title:'Draft'})
  assert.equal((await api.task(task.id)).title,'Draft')
  assert.equal(await api.updateTask(task.id,{title:'Draft'}),undefined)
  assert.equal((await api.updateTask(task.id,{priority:1}))?.priority,1)
  assert.equal(await api.deleteTask(task.id),undefined)
  await signOut()
  assert.deepEqual(events,['write','write','write'])
  await assert.rejects(api.user(),/Authentication required/)
  assert.deepEqual(events,['write','write','write','expired'])
})

test('an obsolete 401 cannot sign out a new account, failed writes preserve detail and never announce',async t=>{
  const tokens: (string | null)[] = []
  const {api,events} = setup(t,(_url,init)=>{
    tokens.push(new Headers(init?.headers).get('Authorization'))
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
    const started = Promise.withResolvers<void>()
    const json = Promise.withResolvers<unknown>()
    const blob = Promise.withResolvers<Blob>()
    const result = format==='json'
      ? read(Promise.resolve({status:200,json:()=>{started.resolve();return json.promise}}))
      : readFile(Promise.resolve({blob:()=>{started.resolve();return blob.promise}}))
    await started.promise
    session.start('new')
    if (format==='json') json.resolve({id:1})
    else blob.resolve(new Blob(['private']))
    await assert.rejects(result,/ログイン状態が変わりました/)
  }
})

for (const order of ['after sign-out ends', 'while sign-out is in flight']) {
  test(`a settings answer that arrives ${order} does not sign the page back in`,async t=>{
    const {app,close} = createHonoApp({dbPath:':memory:',authSecret:testAuthSecret})
    t.after(close)
    const gate = () => ({reached: Promise.withResolvers<void>(), release: Promise.withResolvers<void>()})
    const change = gate(), out = gate()
    let issued: string | null = null, signOuts = 0
    setup(t,async (url,init)=>{
      const headers = new Headers(init?.headers)
      headers.set('Origin','http://localhost')
      const response = await app.request(url,{...init,headers})
      const path = String(url)
      if (path.endsWith('/change-password')) {
        issued = response.headers.get('set-auth-token')
        change.reached.resolve()
        await change.release.promise
      }
      // Only the user's own sign-out is held; a later one for the late token goes through.
      if (path.endsWith('/sign-out') && ++signOuts === 1) {
        out.reached.resolve()
        await out.release.promise
      }
      return response
    })
    await signUp({username:'late-answer',email:'late@example.org',password:'example-password'})
    const pending = changePassword('example-password','example-password-2',true)
    await change.reached.promise
    const leaving = signOut()
    await out.reached.promise
    if (order === 'after sign-out ends') {
      out.release.resolve(); await leaving
      change.release.resolve()
    } else {
      change.release.resolve()
      await assert.rejects(pending,/ログイン状態が変わりました/)
      out.release.resolve(); await leaving
    }
    await assert.rejects(pending,/ログイン状態が変わりました/)
    assert.equal(session.token(),null,'the late token is not stored')
    assert.ok(issued,'the change did issue a new token')
    const status = (await app.request('/api/v2/user',{headers:{Authorization:'Bearer '+issued}})).status
    assert.equal(status,401,'and that session is signed out on the server')
  })
}

test('a late 401 about a previous session does not sign out the account signed in since',async t=>{
  const {app,close} = createHonoApp({dbPath:':memory:',authSecret:testAuthSecret})
  t.after(close)
  const reached = Promise.withResolvers<void>(), release = Promise.withResolvers<void>()
  setup(t,async (url,init)=>{
    const headers = new Headers(init?.headers)
    headers.set('Origin','http://localhost')
    const response = await app.request(url,{...init,headers})
    if (String(url).endsWith('/list-sessions') && response.status === 401) {
      reached.resolve()
      await release.promise
    }
    return response
  })
  await signUp({username:'first-user',email:'first@example.org',password:'example-password'})
  const first = session.token()
  // The first session ends on the server while the list request is on its way.
  await app.request('/api/auth/sign-out',{method:'POST',headers:{Authorization:'Bearer '+first,Origin:'http://localhost'}})
  const listing = listSessions()
  await reached.promise
  session.end()
  await signUp({username:'second-user',email:'second@example.org',password:'example-password'})
  const second = session.token()
  release.resolve()
  await assert.rejects(listing,error=>!(error instanceof SessionExpired) && /ログイン状態が変わりました/.test(String(error)))
  assert.equal(session.token(),second,'the new account stays signed in')
})
