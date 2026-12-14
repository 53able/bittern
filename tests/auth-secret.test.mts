import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

// Why: session tokens are stored in plain text and only the HMAC signature keeps a
// leaked database (or a copied .data/ backup) from being usable. The signing secret
// must therefore come from the environment, never from a file next to the data,
// and the server must refuse to start without a strong one (specs/019-better-auth).

const server = fileURLToPath(new URL('../server.mts', import.meta.url))
const strong = 'x'.repeat(32)

function start(secret: string | undefined, dir: string) {
  const env: NodeJS.ProcessEnv = {...process.env, PORT: '0', DB_PATH: join(dir, 'db.sqlite')}
  delete env.BETTER_AUTH_SECRET
  delete env.AUTH_SECRET
  if (secret !== undefined) env.BETTER_AUTH_SECRET = secret
  // cwd is the temp dir so a developer's .env never answers for the test.
  const child = spawn(process.execPath, [server], {cwd: dir, env})
  let stdout = '', stderr = ''
  child.stdout.on('data', chunk => { stdout += chunk })
  child.stderr.on('data', chunk => { stderr += chunk })
  const exited = new Promise<number | null>(resolve => child.once('exit', code => resolve(code)))
  return {child, exited, output: () => ({stdout, stderr})}
}

async function refused(secret: string | undefined, label: string) {
  const dir = mkdtempSync(join(tmpdir(), 'bittern-secret-'))
  try {
    const run = start(secret, dir)
    const timer = setTimeout(() => run.child.kill(), 10000)
    const code = await run.exited
    clearTimeout(timer)
    const {stdout, stderr} = run.output()
    assert.equal(code, 1, `${label}: expected exit code 1, got ${code}\nstdout: ${stdout}\nstderr: ${stderr}`)
    assert.doesNotMatch(stdout, /running at/, `${label}: server must not listen`)
    assert.match(stderr, /BETTER_AUTH_SECRET/, `${label}: stderr should explain how to set the secret: ${stderr}`)
    assert.ok(!existsSync(join(dir, 'db.sqlite')), `${label}: the database must not be opened before the check`)
  } finally {
    rmSync(dir, {recursive: true, force: true})
  }
}

test('createApp checks the secret before it creates or migrates the database', async () => {
  const {createApp} = await import('../server.mts')
  const dir = mkdtempSync(join(tmpdir(), 'bittern-secret-'))
  try {
    assert.throws(() => createApp({dbPath: join(dir, 'db.sqlite'), authSecret: 'x'.repeat(31)}), /BETTER_AUTH_SECRET/)
    assert.ok(!existsSync(join(dir, 'db.sqlite')), 'the database must not be created')
  } finally {
    rmSync(dir, {recursive: true, force: true})
  }
})

test('the server refuses to start without BETTER_AUTH_SECRET', () => refused(undefined, 'unset'))

test('the server refuses to start with a secret shorter than 32 characters', () => refused('x'.repeat(31), 'short'))

test('the server starts with a secret of at least 32 characters', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bittern-secret-'))
  const run = start(strong, dir)
  try {
    const listening = await new Promise<boolean>(resolve => {
      const timer = setTimeout(() => resolve(false), 10000)
      run.child.stdout.on('data', () => { if (/running at/.test(run.output().stdout)) { clearTimeout(timer); resolve(true) } })
      void run.exited.then(() => { clearTimeout(timer); resolve(false) })
    })
    const {stdout, stderr} = run.output()
    assert.ok(listening, `expected the server to listen\nstdout: ${stdout}\nstderr: ${stderr}`)
  } finally {
    run.child.kill()
    await run.exited
    rmSync(dir, {recursive: true, force: true})
  }
})

test('the server reads BETTER_AUTH_SECRET from .env in the working directory', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bittern-secret-'))
  try {
    writeFileSync(join(dir, '.env'), `BETTER_AUTH_SECRET=${strong}\n`)
    const run = start(undefined, dir)
    const started = await new Promise<boolean>(resolve => {
      const timer = setTimeout(() => resolve(false), 10000)
      run.child.stdout.on('data', () => { if (/running at/.test(run.output().stdout)) { clearTimeout(timer); resolve(true) } })
      run.exited.then(() => { clearTimeout(timer); resolve(false) })
    })
    run.child.kill()
    await run.exited
    assert.ok(started, `server should start with the secret from .env\n${JSON.stringify(run.output())}`)
  } finally {
    rmSync(dir, {recursive: true, force: true})
  }
})
