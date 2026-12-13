import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { openDatabase } from '#dist/server/database.js'
import { backUpBeforeMigration } from '#dist/server/migrate-auth.js'

// Why: databases created before specs/018-better-auth hold real accounts, projects and
// tasks. Opening one must back it up, keep every existing id, move the password hashes
// to better-auth's account table, run only once, and leave the file untouched when
// any step fails. Tests use throwaway copies only (plan.md stop condition S4).

type Row = Record<string, unknown>
const LEGACY_HASH = 'aa'.repeat(16) + ':' + 'bb'.repeat(64)

function legacyDatabase(extra = '') {
  const dir = mkdtempSync(join(tmpdir(), 'bittern-migration-'))
  const path = join(dir, 'db.sqlite')
  const db = new DatabaseSync(path)
  // Schema as shipped in v0.2.0 (src/server/database.ts before this change).
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA journal_mode = WAL;
    CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE, password_hash TEXT NOT NULL, created TEXT NOT NULL);
    CREATE TABLE sessions (token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires INTEGER NOT NULL);
    CREATE TABLE projects (id INTEGER PRIMARY KEY AUTOINCREMENT,
      owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      parent_id INTEGER REFERENCES projects(id) ON DELETE RESTRICT, value TEXT NOT NULL);
    CREATE TABLE tasks (id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE, value TEXT NOT NULL);
    INSERT INTO users (id, username, email, password_hash, created)
      VALUES (7, 'Legacy User', 'legacy@example.org', '${LEGACY_HASH}', '2026-01-02T03:04:05.000Z');
    INSERT INTO sessions VALUES ('old-token-hash', 7, 9999999999999);
    INSERT INTO projects (id, owner_id, value) VALUES (11, 7, '{"title":"Inbox"}');
    INSERT INTO tasks (id, project_id, value) VALUES (13, 11, '{"title":"Keep me"}');
    ${extra}
  `)
  db.close()
  return {dir, path, cleanup: () => rmSync(dir, {recursive: true, force: true})}
}

const backups = (dir: string) => readdirSync(dir).filter(name => name.startsWith('db.sqlite.pre-018-'))
const columns = (db: DatabaseSync, table: string) =>
  (db.prepare(`PRAGMA table_info(${table})`).all() as Row[]).map(column => column.name)
const version = (db: DatabaseSync) => (db.prepare('PRAGMA user_version').get() as Row).user_version

test('a legacy database is backed up, then migrated with every id and password hash kept', t => {
  const legacy = legacyDatabase()
  t.after(legacy.cleanup)
  const db = openDatabase(legacy.path)
  try {
    const saved = backups(legacy.dir)
    assert.equal(saved.length, 1, `expected one backup next to the database, found ${JSON.stringify(readdirSync(legacy.dir))}`)
    const backup = new DatabaseSync(join(legacy.dir, saved[0]), {readOnly: true})
    assert.equal(version(backup), 0, 'the backup must be the pre-migration file')
    // It holds every password hash: owner-only even under a umask such as 022.
    assert.equal(statSync(join(legacy.dir, saved[0])).mode & 0o777, 0o600)
    assert.deepEqual(backup.prepare('SELECT id, password_hash FROM users').all().map(row => ({...row})),
      [{id: 7, password_hash: LEGACY_HASH}])
    backup.close()

    assert.equal(version(db), 1)
    assert.deepEqual({...db.prepare(`SELECT id, username, name, display_username, email_verified, created, updated_at,
      two_factor_enabled FROM users`).get()}, {
      id: 7, username: 'Legacy User', name: 'Legacy User', display_username: 'Legacy User', email_verified: 0,
      created: '2026-01-02T03:04:05.000Z', updated_at: '2026-01-02T03:04:05.000Z', two_factor_enabled: 0,
    })
    assert.deepEqual(db.prepare('SELECT accountId, providerId, userId, password, createdAt FROM account').all()
      .map(row => ({...row})), [{accountId: '7', providerId: 'credential', userId: '7', password: LEGACY_HASH,
      createdAt: '2026-01-02T03:04:05.000Z'}])
    assert.deepEqual({...db.prepare('SELECT projects.id p, owner_id, tasks.id t FROM projects JOIN tasks ON tasks.project_id = projects.id').get()},
      {p: 11, owner_id: 7, t: 13}, 'projects and tasks must keep their ids and owner')
    assert.equal((db.prepare('SELECT count(*) n FROM sessions').get() as Row).n, 1,
      'the legacy sessions table stays for rollback; its rows are no longer used')
  } finally {
    db.close()
  }
})

test('a copy taken after another process migrated is not kept as a pre-migration backup', t => {
  // The race: this process saw version 0, another one migrated, then this one copied.
  const legacy = legacyDatabase()
  t.after(legacy.cleanup)
  openDatabase(legacy.path).close()
  for (const name of backups(legacy.dir)) rmSync(join(legacy.dir, name))
  const db = new DatabaseSync(legacy.path)
  try {
    assert.equal(backUpBeforeMigration(db, legacy.path), undefined)
    assert.deepEqual(backups(legacy.dir), [], 'no file named pre-018 holds the migrated schema')
  } finally {
    db.close()
  }
})

test('reopening a migrated database neither backs it up again nor copies accounts twice', t => {
  const legacy = legacyDatabase()
  t.after(legacy.cleanup)
  openDatabase(legacy.path).close()
  const db = openDatabase(legacy.path)
  try {
    assert.equal(backups(legacy.dir).length, 1, `found ${JSON.stringify(readdirSync(legacy.dir))}`)
    assert.equal(version(db), 1)
    assert.equal((db.prepare('SELECT count(*) n FROM account').get() as Row).n, 1)
  } finally {
    db.close()
  }
})

test('a failed migration leaves the database as it was and names the backup', t => {
  // A pre-existing table with the same name makes the migration fail midway,
  // after the user columns would already have been added.
  const legacy = legacyDatabase('CREATE TABLE account (unrelated TEXT); INSERT INTO account VALUES (\'mine\');')
  t.after(legacy.cleanup)
  assert.throws(() => openDatabase(legacy.path), (error: Error) => {
    const [backup] = backups(legacy.dir)
    assert.ok(backup, 'the backup must exist before the migration starts')
    assert.ok(error.message.includes(join(legacy.dir, backup)), `the error should name the backup: ${error.message}`)
    return true
  })
  const db = new DatabaseSync(legacy.path, {readOnly: true})
  try {
    assert.equal(version(db), 0)
    assert.deepEqual(columns(db, 'users'), ['id', 'username', 'email', 'password_hash', 'created'])
    assert.deepEqual(db.prepare('SELECT * FROM account').all().map(row => ({...row})), [{unrelated: 'mine'}])
    assert.deepEqual(db.prepare("SELECT name FROM sqlite_master WHERE name IN ('session', 'verification', 'twoFactor')").all(), [])
  } finally {
    db.close()
  }
})

test('deleting a user removes its better-auth rows through the text userId reference', t => {
  // better-auth stores userId as text while users.id stays an integer (spike.md #1).
  const legacy = legacyDatabase()
  t.after(legacy.cleanup)
  const db = openDatabase(legacy.path)
  try {
    db.prepare(`INSERT INTO session (id, expiresAt, token, createdAt, updatedAt, userId)
      VALUES ('s1', '2027-01-01T00:00:00.000Z', 'tok', '2026-12-13T00:00:00.000Z', '2026-12-13T00:00:00.000Z', '7')`).run()
    db.prepare(`INSERT INTO twoFactor (id, secret, backupCodes, userId) VALUES ('f1', 'x', 'y', '7')`).run()
    db.prepare('DELETE FROM users WHERE id = 7').run()
    for (const table of ['session', 'account', 'twoFactor', 'projects']) {
      assert.equal((db.prepare(`SELECT count(*) n FROM ${table}`).get() as Row).n, 0, `${table} rows should be deleted`)
    }
  } finally {
    db.close()
  }
})

test('a new database is created at the current version without a backup', t => {
  const dir = mkdtempSync(join(tmpdir(), 'bittern-migration-'))
  t.after(() => rmSync(dir, {recursive: true, force: true}))
  const db = openDatabase(join(dir, 'db.sqlite'))
  try {
    assert.deepEqual(backups(dir), [])
    assert.equal(version(db), 1)
    assert.ok(columns(db, 'users').includes('two_factor_enabled'))
  } finally {
    db.close()
  }
  const memory = openDatabase(':memory:')
  assert.equal(version(memory), 1)
  memory.close()
})

test('two processes starting on the same legacy database at once both open it, and it migrates once', async t => {
  const {execFile} = await import('node:child_process')
  const opener = `import {openDatabase} from '#dist/server/database.js'; openDatabase(process.argv[1]).close()`
  const open = (path: string) => new Promise<{code: number | null, stderr: string}>(resolve => {
    const child = execFile(process.execPath, ['--input-type=module', '-e', opener, path], {cwd: process.cwd()},
      (error, _stdout, stderr) => resolve({code: error ? (typeof error.code === 'number' ? error.code : 1) : 0, stderr}))
    child.stdin?.end()
  })
  for (let round = 0; round < 3; round++) {
    const legacy = legacyDatabase()
    t.after(legacy.cleanup)
    const results = await Promise.all([open(legacy.path), open(legacy.path)])
    assert.deepEqual(results.map(result => result.code), [0, 0], results.map(result => result.stderr).join('\n'))
    const db = new DatabaseSync(legacy.path, {readOnly: true})
    assert.equal(version(db), 1)
    assert.equal((db.prepare('SELECT count(*) AS n FROM account').get() as Row).n, 1, 'one credential row, not two')
    db.close()
    const saved = backups(legacy.dir)
    assert.ok(saved.length >= 1)
    for (const name of saved) {
      const copy = new DatabaseSync(join(legacy.dir, name), {readOnly: true})
      assert.equal(version(copy), 0, `${name} must be a pre-migration copy`)
      copy.close()
    }
  }
})
