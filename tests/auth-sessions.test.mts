import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { test, type TestContext } from 'node:test'
import { createApp } from '../server.mts'
import { authClient, testAuthSecret } from './fixtures/session.mts'

// Why: specs/018-better-auth strengthens session management. A user lists their
// sessions and revokes the others; sessions end 7 days after last use; a password
// change needs the current password and can sign out every other session.
// Sign-ins and password changes are limited to 3 per 10 s, so each test stays within.

const day = 24 * 60 * 60 * 1000
const password = 'sessions-123'

async function serve(t: TestContext) {
  const server = createApp({dbPath: ':memory:', authSecret: testAuthSecret})
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise(resolve => server.close(resolve)))
  const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  const auth = authClient(origin)
  async function get(path: string, token: string) {
    const response = await fetch(origin + path, {headers: {Authorization: 'Bearer ' + token, Origin: origin}})
    return {status: response.status, body: await response.json()}
  }
  const userStatus = async (token: string) => (await get('/api/v2/user', token)).status
  return {auth, get, userStatus}
}

test('a user lists their sessions and revoking the others leaves only their own token working', async t => {
  const {auth, get, userStatus} = await serve(t)
  const current = await auth.signUp({username: 'owner', password})
  const others = [await auth.signIn({username: 'owner', password}), await auth.signIn({username: 'owner', password})]
  const stranger = await auth.signUp({username: 'stranger', password})

  const listed = await get('/api/auth/list-sessions', current)
  assert.equal(listed.status, 200)
  assert.equal(listed.body.length, 3, 'only the owner\'s three sessions, not the stranger\'s')
  assert.ok(listed.body.every((session: {expiresAt: string}) => Date.parse(session.expiresAt) > Date.now()))

  const revoked = await auth.call('/revoke-other-sessions', {}, current)
  assert.equal(revoked.status, 200, JSON.stringify(revoked.data))
  for (const token of others) assert.equal(await userStatus(token), 401)
  assert.equal(await userStatus(current), 200)
  assert.equal(await userStatus(stranger), 200, 'other users keep their sessions')
  assert.equal((await get('/api/auth/list-sessions', current)).body.length, 1)
})

test('a user signs out one other session without touching the rest, and cannot sign out another user\'s', async t => {
  const {auth, get, userStatus} = await serve(t)
  const current = await auth.signUp({username: 'picker', password})
  const [target, kept] = [await auth.signIn({username: 'picker', password}), await auth.signIn({username: 'picker', password})]
  const stranger = await auth.signUp({username: 'bystander', password})
  // list-sessions returns raw tokens; a signed token is "<raw>.<signature>".
  const raw = (token: string) => token.split('.')[0]

  const foreign = (await get('/api/auth/list-sessions', stranger)).body[0].token
  // better-auth answers 200 {status: true} here but deletes nothing: it only removes the caller's own sessions.
  await auth.call('/revoke-session', {token: foreign}, current)
  assert.equal(await userStatus(stranger), 200, 'another user\'s session stays')

  const listed = (await get('/api/auth/list-sessions', current)).body as {token: string}[]
  assert.ok(listed.some(session => session.token === raw(target)))
  const revoked = await auth.call('/revoke-session', {token: raw(target)}, current)
  assert.equal(revoked.status, 200, JSON.stringify(revoked.data))
  assert.equal(await userStatus(target), 401)
  assert.equal(await userStatus(kept), 200)
  assert.equal(await userStatus(current), 200)
  assert.equal((await get('/api/auth/list-sessions', current)).body.length, 2)
})

test('a session ends 7 days after its last use, and use within that time extends it', async t => {
  // better-auth compares with new Date(), so Date itself is mocked.
  t.mock.timers.enable({apis: ['Date'], now: Date.now()})
  const {auth, userStatus} = await serve(t)
  const used = await auth.signUp({username: 'regular', password})
  const idle = await auth.signUp({username: 'idle', password})

  t.mock.timers.tick(6 * day)
  assert.equal(await userStatus(used), 200, 'day 6: the end moves to day 13')
  t.mock.timers.tick(6 * day)
  assert.equal(await userStatus(idle), 401, 'day 12: unused for more than 7 days')
  assert.equal(await userStatus(used), 200, 'day 12: still inside the extended 7 days')
  t.mock.timers.tick(7 * day + 1)
  assert.equal(await userStatus(used), 401, 'day 19: 7 days after the last use')
})

test('a password change needs the current password and can revoke the other sessions', async t => {
  const {auth, userStatus} = await serve(t)
  const current = await auth.signUp({username: 'changer', password})
  const other = await auth.signIn({username: 'changer', password})
  const newPassword = 'sessions-456'

  const wrong = await auth.call('/change-password',
    {currentPassword: 'not-the-password', newPassword, revokeOtherSessions: true}, current)
  assert.equal(wrong.status, 400, JSON.stringify(wrong.data))
  assert.equal(wrong.data.code, 'INVALID_PASSWORD')
  assert.equal(await userStatus(other), 200, 'a rejected change revokes nothing')

  // Succeeding with the original password also shows the rejected change left it in place.
  const changed = await auth.call('/change-password', {currentPassword: password, newPassword, revokeOtherSessions: true}, current)
  assert.equal(changed.status, 200, JSON.stringify(changed.data))
  assert.ok(changed.token, 'the caller gets a fresh token')
  assert.equal(await userStatus(changed.token), 200)
  assert.equal(await userStatus(other), 401)
  // The caller's old token ends too; the page has to switch to the new one (T8).
  assert.equal(await userStatus(current), 401)

  assert.equal((await auth.call('/sign-in/username', {username: 'changer', password})).status, 401)
  await auth.signIn({username: 'changer', password: newPassword})
})
