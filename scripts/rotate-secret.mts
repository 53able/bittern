// Replaces BETTER_AUTH_SECRET in .env with a new random value and never prints it.
// Run with Bittern stopped, then start it again: node scripts/rotate-secret.mts
// Everyone is signed out. Accounts with two-factor on cannot sign in until
// scripts/reset-two-factor.mts turns it off, so they are listed here.
// ENV_PATH selects the .env file, DB_PATH the database.
import { randomBytes } from 'node:crypto'
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

const envPath = process.env.ENV_PATH ?? '.env'
const dbPath = process.env.DB_PATH ?? '.data/db.sqlite'

const line = 'BETTER_AUTH_SECRET=' + randomBytes(32).toString('base64url')
const text = existsSync(envPath) ? readFileSync(envPath, 'utf8') : ''
const pattern = /^BETTER_AUTH_SECRET=.*$/m
const next = pattern.test(text) ? text.replace(pattern, line) : text + (text === '' || text.endsWith('\n') ? '' : '\n') + line + '\n'
writeFileSync(envPath, next)
chmodSync(envPath, 0o600)
console.log(`BETTER_AUTH_SECRET in ${envPath} is replaced. Keep a copy outside .data/ and restart Bittern.`)

if (existsSync(dbPath)) {
  const db = new DatabaseSync(dbPath, {readOnly: true})
  try {
    const locked = db.prepare('SELECT username FROM users WHERE two_factor_enabled = 1').all() as {username: string}[]
    for (const {username} of locked) {
      console.log(`Two-factor is on for ${JSON.stringify(username)}: run node scripts/reset-two-factor.mts ${JSON.stringify(username)}`)
    }
  } finally {
    db.close()
  }
}
