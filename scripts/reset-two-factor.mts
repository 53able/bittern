// Turns two-factor sign-in off for one account. The TOTP secret and backup codes are
// encrypted with BETTER_AUTH_SECRET, so after that value changes or is lost, the second
// step fails for every account that had two-factor on and nobody can sign in to it.
// Run with Bittern stopped: node scripts/reset-two-factor.mts <username>
// The account then signs in with its password alone and can turn two-factor on again.
import { existsSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

const username = process.argv[2]?.trim()
const path = process.env.DB_PATH ?? '.data/db.sqlite'
if (!username) {
  console.error('Usage: node scripts/reset-two-factor.mts <username>  (DB_PATH selects the database)')
  process.exit(2)
}
if (!existsSync(path)) {
  console.error(`No database at ${path}`)
  process.exit(1)
}

const db = new DatabaseSync(path)
try {
  db.exec('PRAGMA busy_timeout = 3000')
  const {user_version: version} = db.prepare('PRAGMA user_version').get() as {user_version: number}
  if (version < 1) throw new Error(`${path} has not been migrated to better-auth yet; start Bittern once first`)
  db.exec('BEGIN IMMEDIATE')
  const user = db.prepare('SELECT id FROM users WHERE username = ?').get(username) as {id: number} | undefined
  if (!user) {
    db.exec('ROLLBACK')
    console.error(`No account named ${JSON.stringify(username)}`)
    process.exitCode = 1
  } else {
    db.prepare('DELETE FROM twoFactor WHERE userId = ?').run(String(user.id))
    db.prepare('UPDATE users SET two_factor_enabled = 0 WHERE id = ?').run(user.id)
    // Tokens signed with the old secret no longer work anyway; drop them as well.
    db.prepare('DELETE FROM session WHERE userId = ?').run(String(user.id))
    db.exec('COMMIT')
    console.log(`Two-factor sign-in is off for ${JSON.stringify(username)}; sign in with the password.`)
  }
} finally {
  db.close()
}
