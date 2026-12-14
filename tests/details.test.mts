import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { test, type TestContext } from 'node:test'
import { createApp } from '../server.mts'
import { authClient, testAuthSecret } from './fixtures/session.mts'

async function fixture(t: TestContext) {
  const server = createApp({ dbPath: ':memory:', authSecret: testAuthSecret })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())))
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const url = origin + '/api/v2'
  const auth = authClient(origin)

  async function call(method: string, path: string, status: number, body?: unknown, token?: string) {
    const headers: Record<string, string> = {}
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    if (token) headers.Authorization = `Bearer ${token}`
    const response = await fetch(url + path, {
      method,
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(5000),
    })
    const payload = await response.text()
    assert.equal(response.status, status, `${method} ${path} → ${payload}`)
    return payload ? JSON.parse(payload) : undefined
  }

  async function account(username: string) {
    const token = await auth.signUp({ username, password: 'test fixture password' })
    const request = (method: string, path: string, status: number, body?: unknown) => call(method, path, status, body, token)
    const { id } = await request('POST', '/projects', 201, { title: 'Private project' })
    return {
      request,
      addTask: (title: string) => request('POST', `/projects/${id}/tasks`, 201, { title }),
    }
  }

  return { account, call }
}

type Account = Awaited<ReturnType<Awaited<ReturnType<typeof fixture>>['account']>>

test('task comment lifecycle preserves content and constrains access to the task', async t => {
  const { account, call } = await fixture(t)
  const alice = await account('alice')
  const bob = await account('bob')
  const task = await alice.addTask('Review exhibit text')
  const wrongTask = await alice.addTask('Review flyer')
  const path = `/tasks/${task.id}/comments`
  await call('GET', path, 401)
  await alice.request('POST', path, 422, { comment: '' })
  const comment = await alice.request('POST', path, 201, { comment: '  <b>Draft</b> released  ' })
  assert.equal(comment.author.username, 'alice')
  assert.equal(comment.author.email, undefined)
  assert.equal(comment.reactions, null)
  assert.equal(comment.comment, '  <b>Draft</b> released  ')
  await bob.request('GET', path, 403)
  await bob.request('PATCH', `${path}/${comment.id}`, 403, { comment: 'Access denied' })
  await alice.request('GET', `/tasks/${wrongTask.id}/comments/${comment.id}`, 404)
  assert.equal((await alice.request('GET', `${path}?q=DRAFT`, 200)).total, 1)
  assert.equal((await alice.request('GET', `${path}?q=unrelated`, 200)).total, 0)
  const detail = `${path}/${comment.id}`
  assert.deepEqual(await bob.request('PATCH', detail, 403, { comment: null }), { message: 'Forbidden' })
  await alice.request('PATCH', detail, 304, { extra: true })
  assert.deepEqual(await alice.request('PUT', detail, 422, { extra: true }), { message: 'A comment is required.' })
  await alice.request('POST', detail, 405, { comment: 'Wrong method' })
  const read = await alice.request('GET', detail, 200)
  assert.equal(read.max_permission, 2)
  assert.equal(read.comment, comment.comment)
  assert.equal((await alice.request('PUT', detail, 200, { comment: 'Approved' })).comment, 'Approved')
  await alice.request('PATCH', detail, 304, { comment: 'Approved' })
  await alice.request('DELETE', detail, 204)
  assert.equal((await alice.request('GET', path, 200)).total, 0)
  await alice.request('GET', detail, 404)
})

test('label assignment replacement is atomic and deletion removes its task references', async t => {
  const { account } = await fixture(t)
  const alice = await account('alice')
  const bob = await account('bob')
  const task = await alice.addTask('Order supplies')
  const taskPath = `/tasks/${task.id}`
  const path = `${taskPath}/labels`
  const create = (account: Account, title: string, hex_color: string) => account.request('POST', '/labels', 201, { title, hex_color })
  const green = await create(alice, 'Urgent', '#00AB99')
  const teal = await create(alice, 'Design', '#F0A')
  const privateLabel = await create(bob, 'Private', '')
  assert.equal(green.hex_color, '00AB99')
  assert.equal(teal.hex_color, 'F0A')
  await alice.request('POST', '/labels', 422, { title: 'Bad color', hex_color: 'blue' })
  assert.deepEqual(await alice.request('POST', '/labels', 422, { title: '', description: 1, hex_color: 'blue' }),
    { message: 'Title must be between 1 and 250 characters.' })
  await alice.request('GET', `/labels/${privateLabel.id}`, 403)
  assert.equal((await alice.request('GET', '/labels?q=urgent', 200)).total, 1)
  await alice.request('POST', path, 201, { label_id: green.id })
  await alice.request('POST', path, 400, { label_id: green.id })
  assert.deepEqual((await alice.request('GET', taskPath, 200)).labels.map((l: { id: number }) => l.id), [green.id])
  await alice.request('PUT', `${path}/bulk`, 403, { labels: [{ id: teal.id }, { id: privateLabel.id }] })
  assert.deepEqual(await alice.request('PUT', `${path}/bulk`, 403, { labels: [{ id: privateLabel.id }, { id: 'bad' }] }),
    { message: 'Forbidden' })
  assert.deepEqual(await alice.request('PUT', `${path}/bulk`, 422, { labels: [{ id: teal.id }, { id: 'bad' }] }),
    { message: 'A numeric label ID is required.' })
  assert.deepEqual((await alice.request('GET', path, 200)).items.map((l: { id: number }) => l.id), [green.id])
  const bulk = await alice.request('PUT', `${path}/bulk`, 200,
    { labels: [{ id: teal.id, title: 42, description: 'echo', hex_color: 'blue' }, { id: teal.id }] })
  assert.equal(bulk.labels[0].title, '')
  assert.equal(bulk.labels[0].description, 'echo')
  assert.equal(bulk.labels[0].hex_color, 'blue')
  assert.deepEqual((await alice.request('GET', path, 200)).items.map((l: { id: number }) => l.id), [teal.id])
  const labelPath = `/labels/${teal.id}`
  await alice.request('PATCH', labelPath, 200, { title: 'Drafting' })
  await alice.request('PATCH', labelPath, 304, { title: 'Drafting' })
  assert.equal((await alice.request('GET', taskPath, 200)).labels[0].title, 'Drafting')
  await alice.request('DELETE', labelPath, 204)
  assert.equal((await alice.request('GET', taskPath, 200)).labels, null)
  await alice.request('POST', path, 201, { label_id: green.id })
  await alice.request('DELETE', `${path}/${green.id}`, 204)
  await alice.request('DELETE', `${path}/${green.id}`, 403)
  await alice.request('POST', path, 201, { label_id: green.id })
  assert.deepEqual(await alice.request('PUT', `${path}/bulk`, 200, { extra: true }), { labels: null })
  assert.equal((await alice.request('GET', path, 200)).total, 0)
  assert.deepEqual(await alice.request('PUT', `${path}/bulk`, 200, { labels: null }), { labels: null })
})

test('task relations enforce access and keep inverse relations consistent after deletes', async t => {
  const { account } = await fixture(t)
  const alice = await account('alice')
  const bob = await account('bob')
  const parent = await alice.addTask('Plan exhibit')
  const child = await alice.addTask('Measure table')
  const privateTask = await bob.addTask('Secret')
  const parentPath = `/tasks/${parent.id}`
  const childPath = `/tasks/${child.id}`
  const rel = (relation_kind: string, other_task_id: unknown) => ({ relation_kind, other_task_id })
  await alice.request('POST', `${parentPath}/relations`, 403, rel('subtask', privateTask.id))
  await alice.request('POST', `${parentPath}/relations`, 400, rel('subtask', parent.id))
  await alice.request('POST', `${parentPath}/relations`, 422, rel('wrong', child.id))
  assert.deepEqual(await bob.request('POST', `${parentPath}/relations`, 403, rel('wrong', 'bad')),
    { message: 'Forbidden' })
  assert.deepEqual(await alice.request('POST', `${parentPath}/relations`, 422, rel('subtask', '2')),
    { message: 'A valid other_task_id and relation_kind are required.' })
  const created = await alice.request('POST', `${parentPath}/relations`, 201, rel('subtask', child.id))
  assert.equal(created.task_id, parent.id)
  assert.equal(created.created_by.username, 'alice')
  await alice.request('POST', `${childPath}/relations`, 409, rel('parenttask', parent.id))
  assert.equal((await alice.request('GET', parentPath, 200)).related_tasks.subtask[0].id, child.id)
  assert.equal((await alice.request('GET', childPath, 200)).related_tasks.parenttask[0].id, parent.id)
  await alice.request('DELETE', `${childPath}/relations/parenttask/${parent.id}`, 204)
  await alice.request('DELETE', `${parentPath}/relations/subtask/${child.id}`, 404)
  await alice.request('POST', `${parentPath}/relations`, 201, rel('blocking', child.id))
  await alice.request('DELETE', childPath, 204)
  assert.deepEqual((await alice.request('GET', parentPath, 200)).related_tasks, {})
})

test('notification read validation precedes visibility checks and accepts false', async t => {
  const { account } = await fixture(t)
  const { addTask, request } = await account('alice')
  const task = await addTask('Past reminder')
  await request('PATCH', `/tasks/${task.id}`, 200,
    { reminders: [{ reminder: '2000-01-01T00:00:00Z' }] })
  const { items: [notification] } = await request('GET', '/notifications', 200)
  const unavailable = `/notifications/${notification.id + 1}`
  assert.deepEqual(await request('PUT', unavailable, 422, { read: 'false' }), { message: 'Expected read boolean' })
  assert.deepEqual(await request('PUT', unavailable, 403, { read: false }), { message: 'Forbidden' })
  const path = `/notifications/${notification.id}`
  assert.equal((await request('PUT', path, 200, { read: true })).read, true)
  const cleared = await request('PUT', path, 200, { read: false })
  assert.equal(cleared.read, false)
  assert.equal(cleared.read_at, '0001-01-01T00:00:00Z')
})
