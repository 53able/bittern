import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { test } from 'node:test'
import type { TestContext } from 'node:test'

import { createApp } from '../server.mts'
import { authClient, testAuthSecret } from './fixtures/session.mts'

// Response shapes: only the fields these tests read.
interface Page<T> { items: T[], total: number }
interface Project { id: number, title: string, parent_project_id: number, views: { id: number, view_kind: string }[] }
interface Task {
  id: number, title: string, status: string, done: boolean, done_at: string, due_date: string, tags: string[],
  priority: number, is_favorite: boolean, attachments: unknown[]
}
interface Notice { id: number, read_at: string, notification: { task: { id: number } } }
interface CallOptions { token?: string, body?: unknown, status?: number }
type Call = <T = unknown>(method: string, path: string, options?: CallOptions) => Promise<T>

async function open(t: TestContext, dbPath: string) {
  const server = createApp({ dbPath, authSecret: testAuthSecret })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const prefix = origin + '/api/v2'
  const auth = authClient(origin)
  function close() {
    if (!server.listening) return
    return new Promise<void>((resolve, reject) =>
      server.close(error => error ? reject(error) : resolve()))
  }
  t.after(close)

  async function call<T = unknown>(method: string, path: string, { token, body, status = 200 }: CallOptions = {}): Promise<T> {
    const headers: Record<string, string> = {}
    if (token) headers.Authorization = `Bearer ${token}`
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    const response = await fetch(prefix + path, {
      method,
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(5000),
    })
    const data = await response.text()
    assert.equal(response.status, status, `${method} ${path} → ${data}`)
    return (data ? JSON.parse(data) : undefined) as T
  }
  return { call, close, server, auth }
}

async function createAccount(auth: ReturnType<typeof authClient>, username: string) {
  const password = 'Testing an account in isolation'
  const result = await auth.call('/sign-up/email', { username, name: username, email: `${username}@example.org`, password })
  assert.equal(result.status, 200, JSON.stringify(result.data))
  assert.equal(result.data.user.username, username)
  assert.equal(result.data.user.password_hash, undefined)
  assert.ok(result.token)
  return result.token
}

test('account boundaries prevent access to other projects and tasks', async t => {
  const { call, auth } = await open(t, ':memory:')
  await call('GET', '/projects', { status: 401 })
  const alice = await createAccount(auth, 'alice')
  const bob = await createAccount(auth, 'bob')
  assert.equal((await call<{ username: string }>('GET', '/user', { token: alice })).username, 'alice')
  const p = await call<Project>('POST', '/projects', { token: alice, body: { title: 'Private' }, status: 201 })
  const task = await call<Task>('POST', `/projects/${p.id}/tasks`, {
    token: alice, body: { title: 'Private task' }, status: 201,
  })
  assert.deepEqual((await call<Page<Project>>('GET', '/projects', { token: bob })).items.map(x => x.title), ['Inbox'])
  await call('GET', `/projects/${p.id}`, { token: bob, status: 404 })
  await call('GET', `/tasks/${task.id}`, { token: bob, status: 404 })
  await call('PATCH', `/tasks/${task.id}`, { token: bob, body: { done: true }, status: 404 })
  await call('POST', '/projects', { token: bob, body: { title: 'Child', parent_project_id: p.id }, status: 404 })
  await auth.signOut(bob)
  await call('GET', '/user', { token: bob, status: 401 })
  assert.equal((await call<Task>('GET', `/tasks/${task.id}`, { token: alice })).done, false)
})

test('tasks persist across restart and keep board and completion state in sync', async t => {
  const dbDir = await mkdtemp(join(tmpdir(), 'bittern-test-'))
  const dbPath = join(dbDir, 'test.sqlite')
  const first = await open(t, dbPath)
  const token = await createAccount(first.auth, 'alex')
  const { id } = await first.call<Project>('POST', '/projects', { token, body: { title: 'Launch' }, status: 201 })
  const tasks = `/projects/${id}/tasks`
  await first.call('POST', tasks, { token, body: { title: ' ' }, status: 422 })
  const task = await first.call<Task>('POST', tasks, {
    token, body: { title: 'Review', due_date: '2026-12-15', priority: 3, tags: ['release'] }, status: 201,
  })
  const path = `/tasks/${task.id}`
  await first.call('PATCH', path, { token, body: { status: 'doing' } })
  await first.close()

  const second = await open(t, dbPath)
  t.after(async () => {
    await second.close()
    await rm(dbDir, { recursive: true, force: true })
  })
  const restored = await second.call<Task>('GET', path, { token })
  assert.equal(restored.status, 'doing')
  assert.equal(restored.done, false)
  assert.equal(restored.due_date, '2026-12-15T00:00:00.000Z')
  assert.deepEqual(restored.tags, ['release'])
  const done = await second.call<Task>('PATCH', path, { token, body: { done: true } })
  assert.equal(done.status, 'done')
  assert.ok(Date.parse(done.done_at))
  await second.call('PATCH', path, { token, body: { done: true }, status: 304 })
  const reopened = await second.call<Task>('PATCH', path, { token, body: { status: 'todo' } })
  assert.equal(reopened.done, false)
  assert.equal(reopened.done_at, null)
  await second.call('DELETE', `/projects/${id}`, { token, status: 204 })
  await second.call('GET', path, { token, status: 404 })
})

test('project updates validate hierarchy and paginate filtered results', async t => {
  const { call, auth } = await open(t, ':memory:')
  const token = await createAccount(auth, 'sam')
  const p = await call<Project>('POST', '/projects', { token, body: { title: 'Launch alpha' }, status: 201 })
  const child = await call<Project>('POST', '/projects', {
    token, body: { title: 'Launch beta', parent_project_id: p.id }, status: 201,
  })
  await call('PATCH', `/projects/${p.id}`, { token, body: { parent_project_id: child.id }, status: 400 })
  assert.equal((await call<Project>('GET', `/projects/${p.id}`, { token })).parent_project_id, 0)
  await call('DELETE', `/projects/${p.id}`, { token, status: 409 })
  const page = await call<Page<Project>>('GET', '/projects?q=launch&page=2&per_page=1', { token })
  assert.deepEqual(page, { items: [child], page: 2, per_page: 1, total: 2, total_pages: 2 })
  const updated = await call<Project>('PATCH', `/projects/${child.id}`, { token, body: { parent_project_id: null } })
  assert.equal(updated.parent_project_id, 0)
})

test('expired session tokens cannot authenticate', async t => {
  const { call, auth } = await open(t, ':memory:')
  const token = await createAccount(auth, 'river')
  // better-auth sessions last 7 days (specs/019-better-auth). Mock Date itself:
  // better-auth compares expiresAt with new Date(), not with Date.now().
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 7 * 24 * 60 * 60 * 1000 + 1 })
  await call('GET', '/user', { token, status: 401 })
  const wrong = await auth.call('/sign-in/username', { username: 'river', password: 'A different password' })
  assert.equal(wrong.status, 401)
  assert.equal(wrong.token, null)
})

test('multiple attachment bytes, metadata and deletion stay inside task and account boundaries', async t => {
  const {call,server,auth}=await open(t,':memory:')
  const alice=await createAccount(auth,'aiko')
  const bob=await createAccount(auth,'riko')
  const [p]=(await call<Page<Project>>('GET','/projects',{token:alice})).items
  const add=(title: string)=>call<Task>('POST','/projects/'+p.id+'/tasks',{token:alice,status:201,body:{title}})
  const a=await add('Artwork'), b=await add('Other')
  const path='/tasks/'+a.id+'/attachments'
  const url='http://127.0.0.1:'+(server.address() as AddressInfo).port+'/api/v2'
  const files=new FormData()
  files.append('files',new Blob([Uint8Array.from([0,255,1,2])]),'写真.bin')
  files.append('files',new Blob(['Brief']), 'brief.txt')
  const headers={Authorization:'Bearer '+alice}
  const response=await fetch(url+path,{method:'POST',headers,body:files})
  assert.equal(response.status,201)
  const {success}=await response.json() as {success:{id:number,file:{name:string,size:number}}[]}
  assert.deepEqual(success.map(f=>f.file.size),[4,5])
  assert.equal(success[0].file.name,'写真.bin')
  const id=success[0].id
  const download=await fetch(url+path+'/'+id,{headers})
  assert.match(download.headers.get('content-disposition') ?? '',/^attachment;/)
  assert.deepEqual([...new Uint8Array(await download.arrayBuffer())],[0,255,1,2])
  await call('GET',path+'/'+id,{token:bob,status:404})
  await call('DELETE',path+'/'+id,{token:bob,status:404})
  await call('GET','/tasks/'+b.id+'/attachments/'+id,{token:alice,status:404})
  assert.equal((await call<Task>('GET','/tasks/'+a.id,{token:alice})).attachments.length,2)
  await call('DELETE',path+'/'+id,{token:alice,status:204})
  assert.equal((await call<Page<unknown>>('GET',path,{token:alice})).total,1)
  await call('DELETE','/tasks/'+a.id,{token:alice,status:204})
  await call('GET',path,{token:alice,status:404})
})

test('task filters and multiple sort keys apply before pagination across projects',async t=>{
  const {call,auth}=await open(t,':memory:')
  const token=await createAccount(auth,'sorter')
  const [p]=(await call<Page<Project>>('GET','/projects',{token})).items
  const path='/projects/'+p.id+'/tasks'
  for(const [title,priority,done] of [['B',4,false],['A',4,false],['C',3,false],['D',5,true]]){
    await call('POST',path,{token,status:201,body:{title,priority,done}})
  }
  const params=new URLSearchParams({filter:'done = false && priority >= 3',per_page:'2'})
  for(const [key,direction] of [['priority','desc'],['title','asc']]){
    params.append('sort_by',key)
    params.append('order_by',direction)
  }
  for(const route of [path,'/tasks']){
    const page=await call<Page<Task>>('GET',route+'?'+params,{token})
    assert.equal(page.total,3)
    assert.deepEqual(page.items.map(row=>row.title),['A','B'])
  }
})

test('projects saved before views existed retain their task state on first board read',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'bittern-upgrade-'))
  t.after(()=>rm(directory,{recursive:true,force:true}))
  const path=join(directory,'legacy.sqlite')
  const first=await open(t,path)
  const token=await createAccount(first.auth,'legacy')
  await first.close()
  // Simulate the previous schema with an existing Inbox and no board assignments.
  const db=new DatabaseSync(path)
  const {id}=db.prepare('SELECT id FROM projects').get() as { id: number }
  for(const status of ['todo','doing','done']){
    db.prepare('INSERT INTO tasks(project_id,value) VALUES(?,?)').run(id,JSON.stringify({
      title:status,status,done:status==='done',priority:0,tags:[]
    }))
  }
  db.close()
  const next=await open(t,path)
  const [p]=(await next.call<Page<Project>>('GET','/projects',{token})).items
  const board=p.views.find(v=>v.view_kind==='kanban')
  assert.ok(board)
  const result=await next.call<Page<{tasks:{title:string}[]}>>('GET','/projects/'+id+'/views/'+board.id+'/buckets/tasks',{token})
  assert.deepEqual(result.items.map(b=>b.tasks.map(t=>t.title)),[['todo'],['doing'],['done']])
  await next.close()
})

test('reminder inbox isolates accounts, records one occurrence and preserves dismissal',async t=>{
  const {call,auth}=await open(t,':memory:')
  const token=await createAccount(auth,'reminder')
  const other=await createAccount(auth,'otherReminders')
  const [p]=(await call<Page<Project>>('GET','/projects',{token})).items
  const path='/notifications'
  const list=()=>call<Page<Notice>>('GET',path,{token})
  assert.equal((await list()).total,0)
  const task=await call<Task>('POST','/projects/'+p.id+'/tasks',{token,status:201,body:{
    title:'Follow up',reminders:[{reminder:'2020-01-01T12:00:00Z'},{reminder:'2091-01-01T12:00:00Z'}]}})
  const [notice]=(await list()).items
  assert.equal(notice.notification.task.id,task.id)
  assert.equal((await list()).total,1)
  assert.equal((await call<Page<unknown>>('GET',path,{token:other})).total,0)
  const one=path+'/'+notice.id
  await call('PUT',one,{token:other,body:{read:true},status:403})
  await call('PUT',one,{token,body:{read:true}})
  assert.ok(Date.parse((await list()).items[0].read_at)>0)
  await call('PUT',one,{token,body:{read:false}})
  assert.match((await list()).items[0].read_at,/^0001/)
  assert.equal((await call<{message:string}>('POST',path,{token})).message,'success')
  assert.ok(Date.parse((await list()).items[0].read_at)>0)
  await call('DELETE',path,{token,status:204})
  assert.equal((await list()).total,0)
})

test('JSON field precedence, omitted fields and explicit resets', async t => {
  const { call, auth } = await open(t, ':memory:')
  const token = await createAccount(auth, 'fields')
  const task = await call<Task>('POST', '/projects/1/tasks', { token, status: 201,
    body: { title: ' Keep ', priority: 4, is_favorite: true, due_date: '2027-02-01' } })
  const path = '/tasks/' + task.id
  const patch = (body: unknown, status = 200) => call<Task>('PATCH', path, { token, body, status })
  assert.deepEqual(await patch({ title: '', priority: -1 }, 422),
    { message: 'title must be between 1 and 250 characters' })
  assert.deepEqual(await patch({ project_id: 0, title: '' }, 400),
    { message: 'project_id must be an integer between 1 and 9007199254740991' })
  assert.equal((await call<Task>('GET', path, { token })).priority, 4)
  const updated = await patch({ priority: 0, is_favorite: false, due_date: null, extra: true })
  assert.equal(updated.title, 'Keep')
  assert.equal(updated.priority, 0)
  assert.equal(updated.is_favorite, false)
  assert.equal(updated.due_date, null)
  assert.equal('extra' in updated, false)
  await patch({ extra: true }, 304)
})
