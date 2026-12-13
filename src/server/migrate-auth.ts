import type { DatabaseSync } from 'node:sqlite'

// Version 1 moves authentication to better-auth (specs/018-better-auth).
// better-auth's user model is mapped onto the existing users table so that users.id,
// and every projects.owner_id pointing at it, stays the same integer. Its own tables keep
// better-auth's default names and the shape its getMigrations() expects; userId is text
// there because better-auth handles ids as strings.
export const AUTH_SCHEMA_VERSION = 1

const MIGRATION = `
  ALTER TABLE users ADD COLUMN name TEXT NOT NULL DEFAULT '';
  ALTER TABLE users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE users ADD COLUMN image TEXT;
  ALTER TABLE users ADD COLUMN updated_at TEXT;
  ALTER TABLE users ADD COLUMN display_username TEXT;
  ALTER TABLE users ADD COLUMN two_factor_enabled INTEGER NOT NULL DEFAULT 0;
  UPDATE users SET name = username, display_username = username, updated_at = created;
  CREATE TABLE session (
    id TEXT NOT NULL PRIMARY KEY, expiresAt DATE NOT NULL, token TEXT NOT NULL UNIQUE,
    createdAt DATE NOT NULL, updatedAt DATE NOT NULL, ipAddress TEXT, userAgent TEXT,
    userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE
  );
  CREATE TABLE account (
    id TEXT NOT NULL PRIMARY KEY, accountId TEXT NOT NULL, providerId TEXT NOT NULL,
    userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    accessToken TEXT, refreshToken TEXT, idToken TEXT, accessTokenExpiresAt DATE, refreshTokenExpiresAt DATE,
    scope TEXT, password TEXT, createdAt DATE NOT NULL, updatedAt DATE NOT NULL
  );
  CREATE TABLE verification (
    id TEXT NOT NULL PRIMARY KEY, identifier TEXT NOT NULL, value TEXT NOT NULL,
    expiresAt DATE NOT NULL, createdAt DATE NOT NULL, updatedAt DATE NOT NULL
  );
  CREATE TABLE twoFactor (
    id TEXT NOT NULL PRIMARY KEY, secret TEXT NOT NULL, backupCodes TEXT NOT NULL,
    userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    verified INTEGER, failedVerificationCount INTEGER, lockedUntil DATE
  );
  CREATE INDEX session_by_user ON session(userId);
  CREATE INDEX account_by_user ON account(userId);
  CREATE INDEX two_factor_by_user ON twoFactor(userId);
  -- Existing password hashes keep their scrypt salt:hex format; better-auth verifies
  -- them with the same function (src/server/auth.ts).
  INSERT INTO account (id, accountId, providerId, userId, password, createdAt, updatedAt)
    SELECT lower(hex(randomblob(16))), CAST(id AS TEXT), 'credential', CAST(id AS TEXT), password_hash, created, created
    FROM users;
  PRAGMA user_version = ${AUTH_SCHEMA_VERSION};
`

/**
 * Brings the schema to AUTH_SCHEMA_VERSION in one transaction. When `existingFile` is
 * given, a consistent copy is written next to it first (VACUUM INTO includes WAL pages).
 */
const migrated = (db: DatabaseSync) =>
  (db.prepare('PRAGMA user_version').get() as {user_version: number}).user_version >= AUTH_SCHEMA_VERSION

export function migrateAuth(db: DatabaseSync, existingFile?: string) {
  if (migrated(db)) return
  let backup: string | undefined
  if (existingFile) {
    // The process id keeps two processes starting in the same millisecond apart.
    backup = `${existingFile}.pre-018-${new Date().toISOString().replace(/[:.]/g, '-')}-${process.pid}`
    db.prepare('VACUUM INTO ?').run(backup)
  }
  db.exec('BEGIN IMMEDIATE')
  try {
    // Another process may have migrated while this one waited for the write lock.
    if (migrated(db)) {
      db.exec('COMMIT')
      return
    }
    db.exec(MIGRATION)
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    const copy = backup ? ` A copy taken before the migration is at ${backup}.` : ''
    throw new Error(`The authentication schema migration failed and the database was left unchanged.${copy}`,
      {cause: error})
  }
}
