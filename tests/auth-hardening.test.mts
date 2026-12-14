import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { request } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test, type TestContext } from 'node:test'
import { createApp } from '../server.mts'
import { authClient, testAuthSecret, totp } from './fixtures/session.mts'

// Why: the review of specs/019-better-auth found ways around the intended rules.
// - Session cookies leaked under NODE_ENV=production (__Secure- names).
// - Usernames were not trimmed (spec: 1-64 characters after trimming).
// - /api/auth had no body limit.
// - Unused better-auth endpoints were reachable (a second sign-in path doubles the
//   attempt limit).
// - better-auth trusted any Host header.
// Each test below pins one of these.

const password = 'hardening-123'

async function serve(t: TestContext) {
  const server = createApp({dbPath: ':memory:', authSecret: testAuthSecret})
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise(resolve => server.close(resolve)))
  const port = (server.address() as AddressInfo).port
  const origin = 'http://127.0.0.1:' + port
  return {port, origin, auth: authClient(origin)}
}

/** node:http, because fetch cannot set Host. */
function raw(port: number, path: string, init: {method?: string, host?: string, body?: string | Buffer, chunked?: boolean} = {}) {
  return new Promise<{status: number, body: string}>((resolve, reject) => {
    const headers: Record<string, string | number> = {'Content-Type': 'application/json', Origin: 'http://127.0.0.1:' + port}
    if (init.host) headers.Host = init.host
    if (init.chunked) headers['Transfer-Encoding'] = 'chunked'
    const call = request({host: '127.0.0.1', port, path, method: init.method ?? 'POST', headers}, response => {
      const chunks: Buffer[] = []
      response.on('data', chunk => chunks.push(chunk))
      response.on('end', () => resolve({status: response.statusCode ?? 0, body: Buffer.concat(chunks).toString()}))
    })
    call.on('error', reject)
    call.end(init.body)
  })
}

test('under NODE_ENV=production no session cookie is sent, and the two-factor step still works', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'bittern-production-'))
  const child = spawn(process.execPath, [fileURLToPath(new URL('../server.mts', import.meta.url))], {cwd: dir,
    env: {...process.env, NODE_ENV: 'production', PORT: '0', DB_PATH: join(dir, 'db.sqlite'), BETTER_AUTH_SECRET: testAuthSecret}})
  t.after(() => { child.kill(); rmSync(dir, {recursive: true, force: true}) })
  let output = ''
  const origin = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('server did not start: ' + output)), 10000)
    child.stdout.on('data', chunk => {
      output += chunk
      const match = output.match(/running at (http:\/\/127\.0\.0\.1:\d+)/)
      if (match) { clearTimeout(timer); resolve(match[1]) }
    })
  })
  const auth = authClient(origin)
  const signUp = await auth.call('/sign-up/email', {username: 'prod', name: 'prod', email: 'prod@example.org', password})
  assert.equal(signUp.status, 200, JSON.stringify(signUp.data))
  assert.deepEqual(signUp.headers.getSetCookie().filter(cookie => /better-auth\./.test(cookie)), [],
    'better-auth cookies are dropped whatever their prefix')
  const enabled = await auth.call('/two-factor/enable', {password}, signUp.token)
  await auth.call('/two-factor/verify-totp', {code: totp(enabled.data.totpURI)}, signUp.token)

  const step = await auth.call('/sign-in/username', {username: 'prod', password})
  const cookies = step.headers.getSetCookie()
  assert.ok(!cookies.some(cookie => /session_token|session_data|dont_remember/.test(cookie)), JSON.stringify(cookies))
  const challenge = cookies.find(cookie => /^__Secure-better-auth\.two_factor=/.test(cookie))
  assert.ok(challenge, `the challenge cookie keeps its production name: ${JSON.stringify(cookies)}`)
  const verified = await fetch(origin + '/api/auth/two-factor/verify-totp', {method: 'POST',
    headers: {'Content-Type': 'application/json', Origin: origin, Cookie: challenge.split(';')[0]},
    body: JSON.stringify({code: totp(enabled.data.totpURI)})})
  assert.equal(verified.status, 200, await verified.text())
  assert.ok(verified.headers.get('set-auth-token'))
})

test('usernames are trimmed on sign-up and sign-in, and blank names are refused', async t => {
  const {origin, auth} = await serve(t)
  const token = await auth.signUp({username: '  padded  ', password, email: 'padded@example.org'})
  const user = await fetch(origin + '/api/v2/user', {headers: {Authorization: 'Bearer ' + token}})
  assert.equal((await user.json()).username, 'padded')
  const blank = await auth.call('/sign-up/email', {username: '   ', name: 'blank', email: 'blank@example.org', password})
  assert.equal(blank.status, 400, JSON.stringify(blank.data))
  const twin = await auth.call('/sign-up/email', {username: 'PADDED ', name: 'twin', email: 'twin@example.org', password})
  assert.equal(twin.status, 400, 'the same name with spaces or other case is taken')
  assert.equal(twin.data.code, 'USERNAME_IS_ALREADY_TAKEN')
  await auth.signIn({username: ' padded ', password})
})

test('/api/auth bodies over 64 KiB get 413 before better-auth reads them', async t => {
  const {port} = await serve(t)
  const body = JSON.stringify({username: 'x', password: 'y'.repeat(64 * 1024)})
  for (const chunked of [false, true]) {
    const response = await raw(port, '/api/auth/sign-in/username', {body, chunked})
    assert.equal(response.status, 413, `chunked=${chunked}`)
    assert.deepEqual(JSON.parse(response.body), {message: 'Request body is too large'})
  }
})

test('only the better-auth endpoints Bittern uses are reachable', async t => {
  const {port, auth} = await serve(t)
  const token = await auth.signUp({username: 'scoped', password})
  for (const path of ['/sign-in/email', '/update-user', '/list-accounts', '/is-username-available',
    '/two-factor/generate-backup-codes', '/delete-user', '']) {
    const response = await auth.call(path, {email: 'scoped@example.org', username: 'scoped', password, token}, token)
    assert.equal(response.status, 404, path)
    assert.deepEqual(response.data, {message: 'Route not found'})
  }
  assert.equal((await raw(port, '/api/auth/ok', {method: 'GET'})).status, 404)
})

test('/api/auth answers only to this server\'s loopback host names', async t => {
  const {port} = await serve(t)
  const body = JSON.stringify({username: 'nobody', password})
  const foreign = await raw(port, '/api/auth/sign-in/username', {host: `rebound.example:${port}`, body})
  assert.equal(foreign.status, 403)
  assert.deepEqual(JSON.parse(foreign.body), {message: 'Host not allowed'})
  assert.equal((await raw(port, '/api/auth/sign-in/username', {host: `127.0.0.1:${port + 1}`, body})).status, 403)
  for (const host of [`127.0.0.1:${port}`, `localhost:${port}`]) {
    assert.equal((await raw(port, '/api/auth/sign-in/username', {host, body})).status, 401, host)
  }
})
