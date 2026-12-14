import assert from 'node:assert/strict'
import { createHmac, randomBytes } from 'node:crypto'

// Shared sign-up and sign-in for tests (specs/019-better-auth).
// /api/auth keeps its production rate limits (3 sign-ups and 3 sign-ins per 10 s from
// one client), so a test signs in with the token that sign-up already returns and
// creates at most three accounts per server.

// One secret per test process: a token stays valid when a test reopens the same DB.
export const testAuthSecret = randomBytes(32).toString('base64url')

export interface Credentials { username: string, password: string, email?: string }
export interface AuthResult { status: number, data: any, token: string | null, headers: Headers }
type Send = (path: string, init: RequestInit) => Response | Promise<Response>

// origin: the server's own origin. better-auth rejects /api/auth requests without a
// same-origin Origin header, as the browser page sends. send defaults to fetch; pass
// app.request to call a Hono app without a socket.
export function authClient(origin: string, send: Send = (path, init) => fetch(origin + path, init)) {
  async function call(path: string, body: unknown, token?: string | null): Promise<AuthResult> {
    const headers: Record<string, string> = {'Content-Type': 'application/json', Origin: origin}
    if (token) headers.Authorization = 'Bearer ' + token
    const response = await send('/api/auth' + path, {method: 'POST', headers, body: JSON.stringify(body)})
    const text = await response.text()
    return {status: response.status, data: text ? JSON.parse(text) : null,
      token: response.headers.get('set-auth-token'), headers: response.headers}
  }
  // Creates the account and returns its Bearer token; no separate sign-in is needed.
  async function signUp({username, password, email = username + '@example.org'}: Credentials) {
    const result = await call('/sign-up/email', {username, name: username, email, password})
    assert.equal(result.status, 200, `sign-up ${username} → ${JSON.stringify(result.data)}`)
    assert.ok(result.token, 'sign-up returns the Bearer token in set-auth-token')
    return result.token
  }
  async function signIn({username, password}: Credentials) {
    const result = await call('/sign-in/username', {username, password})
    assert.equal(result.status, 200, `sign-in ${username} → ${JSON.stringify(result.data)}`)
    assert.ok(result.token, 'sign-in returns the Bearer token in set-auth-token')
    return result.token
  }
  async function signOut(token: string) {
    const result = await call('/sign-out', {}, token)
    assert.equal(result.status, 200, `sign-out → ${JSON.stringify(result.data)}`)
  }
  return {call, signUp, signIn, signOut}
}

// Paces sign-ins that a test cannot route through signUp, such as logging in from the
// page. better-auth's counter resets only once 10 s pass after the last allowed
// sign-in, so the fourth sign-in in a burst waits for that. Call it right before
// each sign-in.
export function signInPacer(max = 3, windowMs = 10_000, marginMs = 500) {
  let count = 0
  let last = 0
  return async () => {
    const elapsed = Date.now() - last
    if (elapsed >= windowMs) count = 0
    else if (count >= max) {
      await new Promise(resolve => setTimeout(resolve, windowMs - elapsed + marginMs))
      count = 0
    }
    count++
    last = Date.now()
  }
}

// RFC 6238 code (SHA-1, 6 digits, 30 s) for the secret in an otpauth:// URI, as an
// authenticator app computes it.
export function totp(uri: string, now = Date.now()) {
  const secret = new URL(uri).searchParams.get('secret') ?? ''
  const bits = [...secret.replace(/=+$/, '')]
    .map(c => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c.toUpperCase()).toString(2).padStart(5, '0')).join('')
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map(b => parseInt(b, 2)))
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(Math.floor(now / 30000)))
  const h = createHmac('sha1', key).update(counter).digest()
  const o = h[h.length - 1] & 15
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0')
}
