import assert from 'node:assert/strict'
import { randomBytes, scryptSync } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test, type TestContext } from 'node:test'
import { getMigrations } from 'better-auth/db/migration'
import { authOptions } from '#dist/server/auth.js'
import { openDatabase } from '#dist/server/database.js'
import { createApp } from '../server.mts'

// Why: specs/019-better-auth replaces the hand-written accounts with better-auth.
// Sign-in moves to /api/auth, the Bearer token keeps working for /api/v2, accounts
// created before the change keep their password and data, and the hand-written
// schema must be exactly what better-auth expects.

const secret = randomBytes(32).toString('base64url')

async function serve(t: TestContext, dbPath = ':memory:') {
  const server = createApp({dbPath, authSecret: secret})
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise(resolve => server.close(resolve)))
  const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  async function call(path: string, init: {method?: string, token?: string, body?: unknown} = {}) {
    // Same-origin like the browser UI: better-auth rejects /api/auth requests that carry
    // Fetch Metadata (Node's fetch sends Sec-Fetch-Mode) without a trusted Origin.
    const headers: Record<string, string> = {'content-type': 'application/json', origin}
    if (init.token) headers.authorization = 'Bearer ' + init.token
    const response = await fetch(origin + path, {method: init.method ?? (init.body ? 'POST' : 'GET'), headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body)})
    const text = await response.text()
    return {status: response.status, headers: response.headers, body: text ? JSON.parse(text) : null}
  }
  return {call}
}

async function signIn(call: Awaited<ReturnType<typeof serve>>['call'], username: string, password: string) {
  const response = await call('/api/auth/sign-in/username', {body: {username, password}})
  assert.equal(response.status, 200, `sign-in failed: ${JSON.stringify(response.body)}`)
  const token = response.headers.get('set-auth-token')
  assert.ok(token, 'the Bearer token comes in the set-auth-token header')
  return {token, response}
}

test('a new account signs in through /api/auth and its Bearer token opens /api/v2', async t => {
  const {call} = await serve(t)
  const signUp = await call('/api/auth/sign-up/email',
    {body: {username: 'Gallery', name: 'Gallery', email: 'gallery@example.org', password: 'demo-only-123'}})
  assert.equal(signUp.status, 200, JSON.stringify(signUp.body))
  const {token, response} = await signIn(call, 'gallery', 'demo-only-123')
  const cookies = response.headers.getSetCookie()
  assert.ok(!cookies.some(cookie => /session_token|session_data/.test(cookie)),
    `session cookies must be stripped so /api/auth authenticates by Bearer only: ${JSON.stringify(cookies)}`)
  const user = await call('/api/v2/user', {token})
  assert.equal(user.status, 200, JSON.stringify(user.body))
  assert.equal(typeof user.body.id, 'number')
  assert.equal(user.body.username, 'Gallery')
  const inbox = await call('/api/v2/projects', {token})
  assert.equal(inbox.status, 200, JSON.stringify(inbox.body))
  assert.deepEqual(inbox.body.items.map((project: {title: string}) => project.title), ['Inbox'],
    'registration still creates the Inbox project')
})

test('a sign-up whose Inbox cannot be created leaves no account behind and can be retried', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'bittern-signup-'))
  t.after(() => rmSync(dir, {recursive: true, force: true}))
  const dbPath = join(dir, 'db.sqlite')
  const {call} = await serve(t, dbPath)
  const db = new DatabaseSync(dbPath)
  t.after(() => db.close())
  const body = {username: 'Retry', name: 'Retry', email: 'retry@example.org', password: 'demo-only-123'}
  db.exec(`CREATE TRIGGER no_projects BEFORE INSERT ON projects BEGIN SELECT RAISE(ABORT, 'no projects'); END`)
  const failed = await call('/api/auth/sign-up/email', {body})
  assert.equal(failed.status, 500, JSON.stringify(failed.body))
  for (const table of ['users', 'account', 'session', 'projects']) {
    assert.equal((db.prepare(`SELECT count(*) n FROM ${table}`).get() as {n: number}).n, 0, `${table} must be empty`)
  }
  db.exec('DROP TRIGGER no_projects')
  const retried = await call('/api/auth/sign-up/email', {body})
  assert.equal(retried.status, 200, JSON.stringify(retried.body))
  const token = retried.headers.get('set-auth-token')
  assert.ok(token)
  const projects = await call('/api/v2/projects', {token})
  assert.deepEqual(projects.body.items.map((project: {title: string}) => project.title), ['Inbox'])
})

test('the old /api/v2 authentication routes are gone', async t => {
  const {call} = await serve(t)
  await call('/api/auth/sign-up/email',
    {body: {username: 'studio', name: 'studio', email: 'studio@example.org', password: 'demo-only-123'}})
  const {token} = await signIn(call, 'studio', 'demo-only-123')
  for (const path of ['/register', '/login', '/logout']) {
    // Authentication still precedes routing under /api/v2 (BND-009), so the 404 shows with a valid token.
    assert.equal((await call('/api/v2' + path, {method: 'POST', body: {}})).status, 401, path + ' without a token')
    assert.equal((await call('/api/v2' + path, {method: 'POST', token, body: {}})).status, 404, path + ' with a token')
  }
  const signOut = await call('/api/auth/sign-out', {token, body: {}})
  assert.equal(signOut.status, 200, JSON.stringify(signOut.body))
  assert.equal((await call('/api/v2/user', {token})).status, 401, 'signing out revokes the Bearer token')
})

test('an account from before the migration signs in with its old password and keeps its data', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'bittern-auth-'))
  t.after(() => rmSync(dir, {recursive: true, force: true}))
  const dbPath = join(dir, 'db.sqlite')
  const salt = randomBytes(16).toString('hex')
  const hash = `${salt}:${scryptSync('legacy-pass-1', salt, 64).toString('hex')}`
  const legacy = new DatabaseSync(dbPath)
  // Schema and password format as shipped in v0.2.0.
  legacy.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE, password_hash TEXT NOT NULL, created TEXT NOT NULL);
    CREATE TABLE projects (id INTEGER PRIMARY KEY AUTOINCREMENT, owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      parent_id INTEGER REFERENCES projects(id) ON DELETE RESTRICT, value TEXT NOT NULL);
    CREATE TABLE tasks (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      value TEXT NOT NULL);
  `)
  legacy.prepare('INSERT INTO users VALUES (7, ?, ?, ?, ?)').run('Legacy User', 'legacy@example.org', hash, '2026-01-02T03:04:05.000Z')
  const project = {title: 'Archive', description: '', is_archived: false, hex_color: '', position: 0, is_favorite: false,
    created: '2026-01-02T03:04:05.000Z', updated: '2026-01-02T03:04:05.000Z'}
  legacy.prepare('INSERT INTO projects (id, owner_id, value) VALUES (11, 7, ?)').run(JSON.stringify(project))
  const task = {title: 'Before migration', description: '', done: false, done_at: null, status: 'todo', priority: 0,
    due_date: null, start_date: null, end_date: null, is_favorite: false, tags: [],
    created: '2026-01-02T03:04:05.000Z', updated: '2026-01-02T03:04:05.000Z'}
  legacy.prepare('INSERT INTO tasks (id, project_id, value) VALUES (13, 11, ?)').run(JSON.stringify(task))
  legacy.close()

  const {call} = await serve(t, dbPath)
  const {token} = await signIn(call, 'legacy user', 'legacy-pass-1')
  const user = await call('/api/v2/user', {token})
  assert.deepEqual({id: user.body.id, username: user.body.username, created: user.body.created},
    {id: 7, username: 'Legacy User', created: '2026-01-02T03:04:05.000Z'})
  const archive = await call('/api/v2/projects/11', {token})
  assert.equal(archive.status, 200, JSON.stringify(archive.body))
  assert.equal(archive.body.title, 'Archive')
  const kept = await call('/api/v2/tasks/13', {token})
  assert.equal(kept.status, 200, JSON.stringify(kept.body))
  assert.deepEqual({title: kept.body.title, project_id: kept.body.project_id}, {title: 'Before migration', project_id: 11})
  const created = await call('/api/v2/projects/11/tasks', {token, body: {title: 'After migration'}})
  assert.equal(created.status, 201, JSON.stringify(created.body))
  assert.equal(created.body.project_id, 11)
})

test('the hand-written schema is exactly what better-auth expects', async () => {
  const db = openDatabase(':memory:')
  try {
    const {toBeCreated, toBeAdded} = await getMigrations(authOptions(db, secret))
    assert.deepEqual({created: toBeCreated.map(table => table.table), added: toBeAdded.map(table => table.table)},
      {created: [], added: []})
  } finally {
    db.close()
  }
})

test('telemetry stays off and nothing is sent outside the machine', async t => {
  const db = openDatabase(':memory:')
  t.after(() => db.close())
  assert.equal(authOptions(db, secret).telemetry?.enabled, false)
  const original = globalThis.fetch
  const outbound: string[] = []
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    if (url.hostname !== '127.0.0.1') outbound.push(url.href)
    return original(input, init)
  }
  t.after(() => { globalThis.fetch = original })
  const {call} = await serve(t)
  await call('/api/auth/sign-up/email',
    {body: {username: 'quiet', name: 'quiet', email: 'quiet@example.org', password: 'demo-only-123'}})
  await signIn(call, 'quiet', 'demo-only-123')
  assert.deepEqual(outbound, [])
})
