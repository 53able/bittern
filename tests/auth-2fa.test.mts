import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { test, type TestContext } from 'node:test'
import { createApp } from '../server.mts'
import { authClient, testAuthSecret, totp } from './fixtures/session.mts'

// Why: specs/018-better-auth adds optional TOTP two-factor sign-in with backup codes.
// After the password, better-auth gives no token; the second step needs the HttpOnly
// better-auth.two_factor cookie and a same-origin Origin header (decided after T1).
// /two-factor/* allows 3 requests per 10 s per path, so each test stays within that.

const password = 'two-factor-123'
const challengeCookie = /^better-auth\.two_factor=([^;]+)/

async function serve(t: TestContext) {
  const server = createApp({dbPath: ':memory:', authSecret: testAuthSecret})
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise(resolve => server.close(resolve)))
  const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  const auth = authClient(origin)
  const userStatus = async (token: string) =>
    (await fetch(origin + '/api/v2/user', {headers: {Authorization: 'Bearer ' + token}})).status

  /** Signs up and turns on TOTP; returns the otpauth URI and the backup codes. */
  async function enrolled(username: string) {
    const token = await auth.signUp({username, password})
    const enabled = await auth.call('/two-factor/enable', {password}, token)
    assert.equal(enabled.status, 200, JSON.stringify(enabled.data))
    const {totpURI, backupCodes} = enabled.data as {totpURI: string, backupCodes: string[]}
    const code = totp(totpURI)
    const confirmed = await auth.call('/two-factor/verify-totp', {code}, token)
    assert.equal(confirmed.status, 200, JSON.stringify(confirmed.data))
    return {totpURI, backupCodes, code}
  }

  /** The password step: returns the challenge cookie, never a token. */
  async function passwordStep(username: string) {
    const result = await auth.call('/sign-in/username', {username, password})
    assert.equal(result.status, 200, JSON.stringify(result.data))
    assert.equal(result.data.twoFactorRedirect, true)
    // better-auth still sends set-auth-token here, for a session it has already
    // deleted. It must not open anything.
    if (result.token) assert.equal(await userStatus(result.token), 401)
    const cookies = result.headers.getSetCookie()
    assert.ok(!cookies.some(cookie => /session_token|session_data/.test(cookie)), JSON.stringify(cookies))
    const value = cookies.map(cookie => cookie.match(challengeCookie)?.[1]).find(Boolean)
    assert.ok(value, 'the challenge comes as the better-auth.two_factor cookie')
    assert.ok(cookies.some(cookie => challengeCookie.test(cookie) && /HttpOnly/i.test(cookie)))
    return 'better-auth.two_factor=' + value
  }

  async function secondStep(path: string, code: string, cookie: string | null, withOrigin = true) {
    const headers: Record<string, string> = {'Content-Type': 'application/json'}
    if (withOrigin) headers.Origin = origin
    if (cookie) headers.Cookie = cookie
    const response = await fetch(origin + '/api/auth/two-factor/' + path, {method: 'POST', headers, body: JSON.stringify({code})})
    const text = await response.text()
    return {status: response.status, data: text ? JSON.parse(text) : null, token: response.headers.get('set-auth-token')}
  }

  return {origin, enrolled, passwordStep, secondStep, userStatus}
}

test('the password alone opens nothing, even through /api/auth', async t => {
  const {origin, enrolled} = await serve(t)
  await enrolled('pending')
  const result = await authClient(origin).call('/sign-in/username', {username: 'pending', password})
  assert.equal(result.data.twoFactorRedirect, true)
  assert.ok(result.token, 'better-auth sends a token header for the deleted pending session')
  const headers = {Authorization: 'Bearer ' + result.token, Origin: origin, 'Content-Type': 'application/json'}
  const session = await fetch(origin + '/api/auth/get-session', {headers})
  assert.equal(await session.text(), 'null')
  for (const [path, body] of [['/two-factor/disable', {password}], ['/change-password', {currentPassword: password, newPassword: 'taken-over-123'}]] as const) {
    const response = await fetch(origin + '/api/auth' + path, {method: 'POST', headers, body: JSON.stringify(body)})
    assert.equal(response.status, 401, path)
  }
  assert.equal((await fetch(origin + '/api/auth/list-sessions', {headers})).status, 401)
})

test('after the password, a TOTP code with the challenge cookie and Origin gives the token', async t => {
  const {enrolled, passwordStep, secondStep, userStatus} = await serve(t)
  const {totpURI} = await enrolled('guarded')
  const cookie = await passwordStep('guarded')
  const verified = await secondStep('verify-totp', totp(totpURI), cookie)
  assert.equal(verified.status, 200, JSON.stringify(verified.data))
  assert.ok(verified.token)
  assert.equal(await userStatus(verified.token), 200)
})

test('the second step without the cookie or without Origin is refused', async t => {
  const {enrolled, passwordStep, secondStep} = await serve(t)
  const {totpURI} = await enrolled('strict')
  const cookie = await passwordStep('strict')
  const noCookie = await secondStep('verify-totp', totp(totpURI), null)
  assert.equal(noCookie.status, 401, JSON.stringify(noCookie.data))
  assert.equal(noCookie.token, null)
  const noOrigin = await secondStep('verify-totp', totp(totpURI), cookie, false)
  assert.equal(noOrigin.status, 403, JSON.stringify(noOrigin.data))
  assert.equal(noOrigin.token, null)
})

test('a backup code works once', async t => {
  const {enrolled, passwordStep, secondStep, userStatus} = await serve(t)
  const {backupCodes} = await enrolled('backup')
  assert.ok(backupCodes.length >= 2)
  const first = await secondStep('verify-backup-code', backupCodes[0], await passwordStep('backup'))
  assert.equal(first.status, 200, JSON.stringify(first.data))
  assert.ok(first.token)
  assert.equal(await userStatus(first.token), 200)
  const cookie = await passwordStep('backup')
  const reused = await secondStep('verify-backup-code', backupCodes[0], cookie)
  assert.equal(reused.status, 401, JSON.stringify(reused.data))
  assert.equal(reused.token, null)
  const next = await secondStep('verify-backup-code', backupCodes[1], cookie)
  assert.equal(next.status, 200, JSON.stringify(next.data))
})

test('failed TOTP attempts beyond the limit get 429, even with the right code', async t => {
  // Frozen clock: the 10 s window and the 30 s code cannot roll over mid-test on a slow
  // machine. The limiter, better-auth and totp() all read Date.
  t.mock.timers.enable({apis: ['Date'], now: Date.now()})
  const {enrolled, passwordStep, secondStep} = await serve(t)
  const {totpURI} = await enrolled('limited')
  const cookie = await passwordStep('limited')
  const wrong = String((Number(totp(totpURI)) + 500_000) % 1_000_000).padStart(6, '0')
  for (let attempt = 0; attempt < 2; attempt++) {
    assert.equal((await secondStep('verify-totp', wrong, cookie)).status, 401)
  }
  // enrolled() used one of the 3 requests per 10 s on this path.
  const blocked = await secondStep('verify-totp', totp(totpURI), cookie)
  assert.equal(blocked.status, 429, JSON.stringify(blocked.data))
  assert.equal(blocked.token, null)
})
