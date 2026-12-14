import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { test } from 'node:test'

import { createApp } from '../server.mts'
import { authClient, testAuthSecret } from './fixtures/session.mts'

async function open(database = ':memory:') {
  const server = createApp({ dbPath: database, authSecret: testAuthSecret })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const root = origin + '/api/v2'
  return {
    auth: authClient(origin),
    async call(method: string, path: string, status: number, { token, body }: { token?: string, body?: unknown } = {}) {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' }
      if (token) headers.Authorization = 'Bearer ' + token
      const res = await fetch(root + path, { method, headers, body: JSON.stringify(body), signal: AbortSignal.timeout(5000) })
      const raw = await res.text()
      assert.equal(res.status, status, `${method} ${path} returned ${raw}`)
      return raw ? JSON.parse(raw) : null
    },
    async close() {
      if (server.listening) await new Promise(resolve => server.close(resolve))
    },
  }
}

type Service = Awaited<ReturnType<typeof open>>

async function login(service: Service, username: string, register = true) {
  const password = 'View integration test password'
  const token = register ? await service.auth.signUp({ username, password }) : await service.auth.signIn({ username, password })
  return (method: string, path: string, status = 200, body?: unknown) => service.call(method, path, status, { token, body })
}

const members = (board: { items: { title: string, tasks?: { title: string }[] }[] }) => Object.fromEntries(board.items.map(bucket => [bucket.title, bucket.tasks?.map((task: { title: string }) => task.title) ?? []]))

test('default views are exposed and board placement tracks completion and legacy status', async t => {
  const service = await open()
  t.after(service.close)
  const call = await login(service, 'mika')
  const project = await call('POST', '/projects', 201, { title: 'Studio' })
  const path = `/projects/${project.id}/views`
  const { items } = await call('GET', path)
  assert.deepEqual(project.views, items)
  assert.deepEqual(items.map((view: { view_kind: string }) => view.view_kind), ['list', 'gantt', 'table', 'kanban'])
  const [list, , , kanban] = items
  const buckets = path + '/' + kanban.id + '/buckets'
  const columns = buckets + '/tasks'
  const { items: [todo, doing, done] } = await call('GET', buckets)
  assert.equal(todo.id, kanban.default_bucket_id)
  assert.equal(done.id, kanban.done_bucket_id)
  const task = await call('POST', `/projects/${project.id}/tasks`, 201, { title: 'Review' })
  const taskPath = '/tasks/' + task.id
  assert.equal(task.bucket_id, 0)
  assert.deepEqual(members(await call('GET', columns)), { 'To-Do': ['Review'], Doing: [], Done: [] })
  assert.equal((await call('PUT', buckets + '/' + done.id + '/tasks', 200, { task_id: task.id })).task.done, true)
  assert.equal((await call('GET', taskPath)).done, true)
  assert.equal((await call('GET', path + '/' + list.id + '/tasks')).total, 0)
  assert.deepEqual(members(await call('GET', columns)), { 'To-Do': [], Doing: [], Done: ['Review'] })
  await call('PATCH', taskPath, 200, { done: false })
  assert.deepEqual(members(await call('GET', columns)), { 'To-Do': ['Review'], Doing: [], Done: [] })
  await call('PATCH', taskPath, 200, { status: 'doing' })
  assert.equal((await call('GET', columns)).items[1].tasks[0].bucket_id, doing.id)
  await call('PATCH', taskPath, 200, { status: 'todo' })
  assert.equal((await call('GET', columns)).items[0].count, 1)
})

test('custom view and bucket persist, enforce limits and isolate access', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'bittern-views-'))
  const database = join(directory, 'app.sqlite')
  let service = await open(database)
  t.after(async () => {
    await service.close()
    await rm(directory, { recursive: true, force: true })
  })
  let call = await login(service, 'nori')
  const project = await call('POST', '/projects', 201, { title: 'Studio' })
  const path = `/projects/${project.id}/views`
  const view = await call('POST', path, 201, { title: 'Delivery', view_kind: 'kanban' })
  const viewPath = path + '/' + view.id
  const buckets = viewPath + '/buckets'
  const columns = buckets + '/tasks'
  const custom = await call('POST', buckets, 201, { title: 'Waiting', limit: 1 })
  const target = buckets + '/' + custom.id + '/tasks'
  const first = await call('POST', `/projects/${project.id}/tasks`, 201, { title: 'Draft' })
  const second = await call('POST', `/projects/${project.id}/tasks`, 201, { title: 'Publish' })
  assert.equal((await call('PUT', target, 200, { task_id: first.id })).bucket.count, 1)
  assert.equal((await call('PUT', target, 200, { task_id: first.id })).task, null)
  await call('PUT', target, 412, { task_id: second.id })
  const other = await login(service, 'other')
  const strangerProject = await other('POST', '/projects', 201, { title: 'Elsewhere' })
  const strangerTask = await other('POST', `/projects/${strangerProject.id}/tasks`, 201, { title: 'Private' })
  await other('GET', columns, 404)
  await call('PUT', target, 404, { task_id: strangerTask.id })
  await call('GET', `/projects/${project.id}/views/${strangerProject.views[0].id}`, 404)
  await service.close()
  service = await open(database)
  call = await login(service, 'nori', false)
  assert.deepEqual(members(await call('GET', columns)).Waiting, ['Draft'])
  await call('DELETE', buckets + '/' + custom.id, 204)
  assert.deepEqual(members(await call('GET', columns))['To-Do'], ['Publish', 'Draft'])
  const { items: [firstPage] } = await call('GET', columns + '?per_page=1')
  const { items: [secondPage] } = await call('GET', columns + '?per_page=1&page=2')
  assert.equal(firstPage.count, 2)
  assert.deepEqual(firstPage.tasks.map((task: { id: number }) => task.id), [second.id])
  assert.deepEqual(secondPage.tasks.map((task: { id: number }) => task.id), [first.id])
  const { items } = await call('GET', buckets)
  await call('DELETE', buckets + '/' + items[1].id, 204)
  await call('DELETE', buckets + '/' + items[2].id, 204)
  await call('DELETE', buckets + '/' + items[0].id, 412)
  await call('DELETE', viewPath, 204)
  await call('GET', viewPath, 404)
})

test('view filters compose and query filters can select view tasks', async t => {
  const service = await open()
  t.after(service.close)
  const call = await login(service, 'sora')
  const project = await call('POST', '/projects', 201, { title: 'Studio' })
  const path = `/projects/${project.id}/views`
  const configured = await call('POST', path, 201, {
    title: 'Review', view_kind: 'kanban', bucket_configuration_mode: 'filter',
    filter: { filter: 'done = false' },
    bucket_configuration: [
      { title: 'High priority', filter: { filter: 'priority >= 2 && (title like "draft" || priority = 5)' } },
      { title: 'Low priority', filter: { filter: 'priority in 0,1' } },
    ],
  })
  const tasks = `/projects/${project.id}/tasks`
  await call('POST', tasks, 201, { title: 'Review draft', priority: 4 })
  await call('POST', tasks, 201, { title: 'Outline' })
  await call('POST', tasks, 201, { title: 'Old draft', priority: 3, done: true })
  const viewPath = path + '/' + configured.id
  assert.deepEqual(members(await call('GET', viewPath + '/buckets/tasks')), {
    'High priority': ['Review draft'], 'Low priority': ['Outline'],
  })
  const query = new URLSearchParams({ filter: 'done = true', sort_by: 'priority', order_by: 'desc' })
  assert.equal((await call('GET', viewPath + '/tasks?' + query)).total, 0)
  query.delete('filter')
  const view = await call('GET', viewPath + '/tasks?' + query)
  assert.deepEqual(view.items.map((task: { title: string }) => task.title), ['Review draft', 'Outline'])
  await call('GET', viewPath + '/tasks?filter=' + encodeURIComponent('missing = false'), 400)
  await call('PATCH', viewPath, 304, { title: 'Review' })
})

test('task creation respects requested bucket ownership, limits and completion', async t => {
  const service = await open()
  t.after(service.close)
  const call = await login(service, 'ryo')
  const project = await call('POST', '/projects', 201, { title: 'Studio' })
  const other = await call('POST', '/projects', 201, { title: 'Second Project' })
  const view = project.views.find((item: { view_kind: string }) => item.view_kind === 'kanban')
  const bucketPath = `/projects/${project.id}/views/${view.id}/buckets`
  const taskPath = `/projects/${project.id}/tasks`
  const done = await call('POST', taskPath, 201, { title: 'Finished', done: false, bucket_id: view.done_bucket_id })
  assert.equal(done.done, true)
  assert.equal(done.bucket_id, view.done_bucket_id)
  assert.equal((await call('GET', '/tasks/' + done.id)).bucket_id, 0)

  const limited = await call('POST', bucketPath, 201, { title: 'Waiting', limit: 1 })
  await call('POST', taskPath, 201, { title: 'Wait', bucket_id: limited.id })
  await call('POST', taskPath, 412, { title: 'Over limit', bucket_id: limited.id })
  await call('POST', `/projects/${other.id}/tasks`, 404, { title: 'Wrong board', bucket_id: limited.id })
  assert.deepEqual(members(await call('GET', bucketPath + '/tasks')).Waiting, ['Wait'])
  assert.equal((await call('GET', taskPath)).total, 2)
})

test('both completion paths advance a recurring card and restore the default bucket',async t=>{
  const service=await open()
  t.after(service.close)
  const call=await login(service,'weekly')
  const project=await call('POST','/projects',201,{title:'Planning'})
  const board=project.views.find((v: { view_kind: string })=>v.view_kind==='kanban')
  const path='/projects/'+project.id
  const buckets=path+'/views/'+board.id+'/buckets'
  const doing=(await call('GET',buckets)).items[1]
  const task=await call('POST',path+'/tasks',201,{
    title:'Review',due_date:'2091-01-15T12:00:00Z',repeat_after:604800,
    reminders:[{relative_to:'due_date',relative_period:-3600}]
  })
  const move=(id: number)=>call('PUT',buckets+'/'+id+'/tasks',200,{task_id:task.id})
  for(const day of [22,29]){
    await move(doing.id)
    const saved = day === 22
      ? (await move(board.done_bucket_id)).task
      : await call('PATCH','/tasks/'+task.id,200,{done:true})
    if (day === 22) assert.equal(saved.done_at, null)
    else assert.ok(Date.parse(saved.done_at))
    const next=await call('GET','/tasks/'+task.id)
    assert.equal(next.done_at, saved.done_at)
    assert.equal(next.done,false)
    assert.equal(next.status,'todo')
    assert.equal(Date.parse(next.due_date),Date.UTC(2091,0,day,12))
    assert.equal(Date.parse(next.reminders[0].reminder),Date.UTC(2091,0,day,11))
    assert.deepEqual(members(await call('GET',buckets+'/tasks')),{'To-Do':['Review'],Doing:[],Done:[]})
  }
})

test('board writes preserve lookup precedence, field errors and permissive input', async t => {
  const service = await open()
  t.after(service.close)
  const call = await login(service, 'board-fields')
  const project = await call('POST', '/projects', 201, { title: 'Studio' })
  const views = `/projects/${project.id}/views`
  const view = project.views.find((item: { view_kind: string }) => item.view_kind === 'kanban')
  const viewPath = views + '/' + view.id
  const miss = views + '/999999'
  assert.deepEqual(await call('PATCH', miss, 400, []), { message: 'Expected a JSON object' })
  assert.deepEqual(await call('PATCH', miss, 404, { title: '' }), { message: 'View not found' })
  assert.deepEqual(await call('PUT', viewPath, 422, { title: ' ', view_kind: false }),
    { message: 'title must be between 1 and 250 characters' })
  assert.deepEqual(await call('PATCH', viewPath, 422, { filter: { order_by: ['ASC'] }, position: null }),
    { message: 'Invalid view filter' })
  assert.deepEqual(await call('PATCH', viewPath, 422, {
    bucket_configuration: [{ title: '', filter: 1 }],
  }), { message: 'bucket title must be between 1 and 250 characters' })
  await call('PATCH', viewPath, 304, { extra: true })
  assert.equal((await call('GET', viewPath)).title, view.title)

  const buckets = viewPath + '/buckets'
  const bucket = await call('POST', buckets, 201, { title: ' Waiting ', limit: null, position: null })
  assert.equal(bucket.title, 'Waiting')
  assert.equal(bucket.limit, 0)
  const bucketPath = buckets + '/' + bucket.id
  assert.deepEqual(await call('PUT', bucketPath, 422, { title: 'Try', limit: -1, position: false }),
    { message: 'limit is invalid' })
  assert.equal((await call('GET', buckets)).items.find((item: { id: number }) => item.id === bucket.id).title, 'Waiting')
  const updated = await call('PUT', bucketPath, 200, { title: 'Ready', limit: null, position: 2.5 })
  assert.equal(updated.limit, 0)
  assert.equal(updated.position, 2.5)
  assert.deepEqual(await call('PUT', bucketPath + '/tasks', 422, { task_id: '1' }),
    { message: 'task_id is invalid' })
})
