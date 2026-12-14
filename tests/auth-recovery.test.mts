import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { test, type TestContext } from 'node:test'
import { createApp } from '../server.mts'
import { authClient, totp } from './fixtures/session.mts'

// Why: better-auth encrypts TOTP secrets and backup codes with BETTER_AUTH_SECRET. If
// that value changes or is lost, an account with two-factor on cannot finish signing in
// and there is no e-mail recovery. scripts/reset-two-factor.mts is the documented way
// back (README).

const run = promisify(execFile)
const password = 'recovery-123'

async function serve(t: TestContext, dbPath: string, authSecret: string) {
  const server = createApp({dbPath, authSecret})
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const close = () => new Promise(resolve => server.close(resolve))
  t.after(close)
  const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  return {origin, auth: authClient(origin), close}
}

test('after the secret changes, resetting two-factor lets the account sign in with its password', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'bittern-recovery-'))
  t.after(() => rmSync(dir, {recursive: true, force: true}))
  const dbPath = join(dir, 'db.sqlite')

  const before = await serve(t, dbPath, randomBytes(32).toString('base64url'))
  const token = await before.auth.signUp({username: 'locked', password})
  const enabled = await before.auth.call('/two-factor/enable', {password}, token)
  const {totpURI, backupCodes} = enabled.data as {totpURI: string, backupCodes: string[]}
  assert.equal((await before.auth.call('/two-factor/verify-totp', {code: totp(totpURI)}, token)).status, 200)
  await before.close()

  const after = await serve(t, dbPath, randomBytes(32).toString('base64url'))
  const step = await after.auth.call('/sign-in/username', {username: 'locked', password})
  assert.equal(step.data.twoFactorRedirect, true)
  const cookie = step.headers.getSetCookie().find(value => value.startsWith('better-auth.two_factor='))?.split(';')[0]
  assert.ok(cookie)
  for (const [path, code] of [['verify-totp', totp(totpURI)], ['verify-backup-code', backupCodes[0]]]) {
    const second: Response = await fetch(after.origin + '/api/auth/two-factor/' + path, {method: 'POST',
      headers: {'Content-Type': 'application/json', Origin: after.origin, Cookie: cookie}, body: JSON.stringify({code})})
    assert.ok(second.status >= 400, `${path} cannot succeed once the secret has changed (got ${second.status})`)
    assert.equal(second.headers.get('set-auth-token'), null)
  }
  await after.close()

  const reset = await run(process.execPath, ['scripts/reset-two-factor.mts', 'locked'], {env: {...process.env, DB_PATH: dbPath}})
  assert.match(reset.stdout, /Two-factor sign-in is off for "locked"/)
  const again = await serve(t, dbPath, randomBytes(32).toString('base64url'))
  const signedIn = await again.auth.call('/sign-in/username', {username: 'locked', password})
  assert.equal(signedIn.status, 200, JSON.stringify(signedIn.data))
  assert.notEqual(signedIn.data.twoFactorRedirect, true)
  assert.ok(signedIn.token, 'the password alone signs in again')
})

test('the reset script refuses an unknown account and leaves the database alone', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'bittern-recovery-'))
  t.after(() => rmSync(dir, {recursive: true, force: true}))
  const dbPath = join(dir, 'db.sqlite')
  const app = await serve(t, dbPath, randomBytes(32).toString('base64url'))
  await app.auth.signUp({username: 'present', password})
  await app.close()
  await assert.rejects(run(process.execPath, ['scripts/reset-two-factor.mts', 'absent'], {env: {...process.env, DB_PATH: dbPath}}),
    (error: {code: number, stderr: string}) => error.code === 1 && /No account named "absent"/.test(error.stderr))
  await assert.rejects(run(process.execPath, ['scripts/reset-two-factor.mts'], {env: {...process.env, DB_PATH: dbPath}}),
    (error: {code: number}) => error.code === 2)
})

test('the rotate script replaces only the secret line, never prints it, and lists two-factor accounts', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'bittern-rotate-'))
  t.after(() => rmSync(dir, {recursive: true, force: true}))
  const dbPath = join(dir, 'db.sqlite')
  const envPath = join(dir, '.env')
  const app = await serve(t, dbPath, randomBytes(32).toString('base64url'))
  const token = await app.auth.signUp({username: 'guarded', password})
  const {totpURI} = (await app.auth.call('/two-factor/enable', {password}, token)).data as {totpURI: string}
  assert.equal((await app.auth.call('/two-factor/verify-totp', {code: totp(totpURI)}, token)).status, 200)
  await app.auth.signUp({username: 'plain', password})
  await app.close()

  const old = 'BETTER_AUTH_SECRET=' + 'x'.repeat(40)
  writeFileSync(envPath, `PORT=5000\n${old}\nDB_PATH=elsewhere\n`)
  const {stdout} = await run(process.execPath, ['scripts/rotate-secret.mts'], {env: {...process.env, ENV_PATH: envPath, DB_PATH: dbPath}})
  const lines = readFileSync(envPath, 'utf8').split('\n')
  assert.equal(lines[0], 'PORT=5000')
  assert.equal(lines[2], 'DB_PATH=elsewhere')
  const secret = lines[1].replace('BETTER_AUTH_SECRET=', '')
  assert.ok(lines[1].startsWith('BETTER_AUTH_SECRET=') && lines[1] !== old && secret.length >= 32)
  assert.ok(!stdout.includes(secret), 'the new value is not printed')
  assert.match(stdout, /reset-two-factor\.mts "guarded"/)
  assert.doesNotMatch(stdout, /"plain"/)
  assert.equal(statSync(envPath).mode & 0o777, 0o600)

  rmSync(envPath)
  await run(process.execPath, ['scripts/rotate-secret.mts'], {env: {...process.env, ENV_PATH: envPath, DB_PATH: join(dir, 'missing.sqlite')}})
  assert.match(readFileSync(envPath, 'utf8'), /^BETTER_AUTH_SECRET=[\w-]{43}\n$/)
})
