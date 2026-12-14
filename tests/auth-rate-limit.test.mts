import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { test, type TestContext } from 'node:test'
import { createApp } from '../server.mts'
import { authClient, testAuthSecret } from './fixtures/session.mts'

// Why: specs/019-better-auth limits sign-in attempts per client: 3 per 10 s on
// /sign-in/username. The client is the socket address; headers a client can set
// (X-Forwarded-For, the internal x-bittern-client-ip) must not reset the count.

const password = 'rate-limit-123'

async function serve(t: TestContext) {
  const server = createApp({dbPath: ':memory:', authSecret: testAuthSecret})
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise(resolve => server.close(resolve)))
  const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  const auth = authClient(origin)
  await auth.signUp({username: 'target', password})
  async function signIn(body: {username: string, password: string}, headers: Record<string, string> = {}) {
    const response = await fetch(origin + '/api/auth/sign-in/username', {method: 'POST',
      headers: {'Content-Type': 'application/json', Origin: origin, ...headers}, body: JSON.stringify(body)})
    return {status: response.status, retryAfter: response.headers.get('x-retry-after'),
      token: response.headers.get('set-auth-token'), body: await response.json()}
  }
  return {signIn}
}

test('the fourth sign-in within 10 s gets 429, even with the right password, and the window resets', async t => {
  // Date is mocked so the window can pass without waiting; the limiter reads Date.now().
  t.mock.timers.enable({apis: ['Date'], now: Date.now()})
  const {signIn} = await serve(t)
  for (let attempt = 0; attempt < 3; attempt++) {
    assert.equal((await signIn({username: 'target', password: 'wrong-password'})).status, 401)
  }
  const blocked = await signIn({username: 'target', password})
  assert.equal(blocked.status, 429, 'the right password does not lift the limit')
  assert.equal(blocked.token, null)
  assert.ok(Number(blocked.retryAfter) > 0 && Number(blocked.retryAfter) <= 10, `X-Retry-After: ${blocked.retryAfter}`)
  // The count is per client and path, not per username.
  assert.equal((await signIn({username: 'someone-else', password})).status, 429)

  t.mock.timers.tick(9_000)
  assert.equal((await signIn({username: 'target', password})).status, 429, 'still inside the window')
  t.mock.timers.tick(1_000)
  const after = await signIn({username: 'target', password})
  assert.equal(after.status, 200, JSON.stringify(after.body))
  assert.ok(after.token)
})

test('client-set forwarding headers cannot reset the count', async t => {
  const {signIn} = await serve(t)
  const spoof = (n: number) => ({'X-Forwarded-For': `203.0.113.${n}`, 'X-Real-IP': `203.0.113.${n}`,
    'x-bittern-client-ip': `198.51.100.${n}`, Forwarded: `for=192.0.2.${n}`})
  for (let attempt = 1; attempt <= 3; attempt++) {
    assert.equal((await signIn({username: 'target', password: 'wrong-password'}, spoof(attempt))).status, 401)
  }
  for (let attempt = 4; attempt <= 6; attempt++) {
    assert.equal((await signIn({username: 'target', password}, spoof(attempt))).status, 429, `attempt ${attempt}`)
  }
})
