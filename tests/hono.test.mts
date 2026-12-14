import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import type { TestContext } from 'node:test'
import { createHonoApp } from '#dist/server/app.js'
import { authClient, testAuthSecret } from './fixtures/session.mts'

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'bittern-hono-'))
  const dbPath = join(dir, 'test.db')
  const {app, close} = createHonoApp({dbPath, authSecret: testAuthSecret})
  const db = new DatabaseSync(dbPath)
  t.after(() => {
    db.close()
    close()
    rmSync(dir, {recursive:true, force:true})
  })
  const request = (path: string, method = 'GET', token?: string | null, data?: unknown) => app.request('/api/v2' + path, {
    method, body: JSON.stringify(data), headers: token ? {Authorization: 'Bearer ' + token} : {},
  })
  // app.request sees the URL http://localhost/..., so that is the same origin.
  const auth = authClient('http://localhost', (path, init) => app.request(path, init))
  const register = (username: string) => auth.signUp({username, password: 'fixture-password'})
  return {request, register, db}
}

test('Hono request identities are isolated and expired sessions are rejected', async t => {
  const {request, register, db} = fixture(t)
  const names = ['one', 'two']
  const tokens = await Promise.all(names.map(register))
  const users = await Promise.all(tokens.map(async token => (await request('/user','GET',token)).json()))
  assert.deepEqual(users.map(user => user.username), names)
  db.prepare("UPDATE session SET expiresAt = '2000-01-01T00:00:00.000Z' WHERE userId = ?").run(String(users[0].id))
  for (const token of [undefined, tokens[0]]) {
    const r = await request('/user','GET',token)
    assert.equal(r.status, 401)
    assert.deepEqual(await r.json(), {message:'Authentication required'})
  }
  assert.equal((await request('/user','GET',tokens[1])).status, 200)
})

test('notification HEAD keeps the old 405 and materializes a due reminder only once', async t => {
  const {request, register, db} = fixture(t)
  const token = await register('notice')
  const task = await request('/projects/1/tasks','POST',token,{
    title:'Follow up', reminders:[{reminder:'2020-01-01T12:00:00Z'}],
  })
  assert.equal(task.status, 201)
  const count = () => (db.prepare('SELECT count(*) AS n FROM reminder_notifications').get() as {n: number}).n
  assert.equal(count(), 0)
  const head = await request('/notifications','HEAD',token)
  assert.equal(head.status, 405)
  assert.equal(await head.text(), '')
  assert.equal(count(), 1)
  const list = await request('/notifications','GET',token)
  assert.equal((await list.json()).items.length, 1)
  assert.equal(count(), 1)
})

test('Hono publishes the React bundle with the existing static asset contract', async t => {
  const {app, close} = createHonoApp({dbPath: ':memory:', authSecret: testAuthSecret})
  t.after(close)
  const path = '/app.js'
  const bundle = readFileSync(new URL('../dist/web/app.js', import.meta.url), 'utf8')
  assert.ok(bundle.length > 0)

  for (const method of ['GET', 'HEAD']) {
    const response = await app.request(path, {method})
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('Content-Type'), 'text/javascript; charset=utf-8')
    assert.equal(response.headers.get('Cache-Control'), 'no-cache')
    assert.equal(await response.text(), method === 'GET' ? bundle : '')
  }
  assert.equal((await app.request(path, {method: 'POST'})).status, 404)
  for (const path of ['/react-list.js', '/app.tsx', '/app.js.map', '/editor.js', '/task-list.js']) {
    assert.equal((await app.request(path)).status, 404, path)
  }
})
