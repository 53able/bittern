import { randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { betterAuth, type BetterAuthOptions } from 'better-auth'
import { bearer } from 'better-auth/plugins/bearer'
import { twoFactor } from 'better-auth/plugins/two-factor'
import { username } from 'better-auth/plugins/username'
import { checkedAuthSecret } from './auth-secret.js'
import { updatedProject } from './projects.js'

// Same scrypt parameters and salt:hex format as before better-auth, so hashes copied
// from users.password_hash keep working. Only the format is shared: new and changed
// passwords live in account.password alone, so rolling back means restoring the backup.
function derive(password: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, 64, (error, key) => error ? reject(error) : resolve(key))
  })
}
export async function hashPassword(password: string) {
  const salt = randomBytes(16).toString('hex')
  return `${salt}:${(await derive(password, salt)).toString('hex')}`
}
export async function verifyPassword({hash, password}: {hash: string, password: string}) {
  const [salt = '', hex = ''] = hash.split(':')
  const expected = Buffer.from(hex, 'hex')
  const candidate = await derive(password, salt)
  return expected.length === candidate.length && timingSafeEqual(candidate, expected)
}

// better-auth's built-in memory store is one Map per process, shared by every app
// instance. Keep the counters with each app so that separate instances (tests, or
// several apps in one process) do not lock each other out. Same rolling rule as the
// built-in store: the window restarts after `window` seconds without an allowed request.
// Keys are client IP × path, and only the allow-listed paths reach better-auth
// (src/server/app.ts), so the map stays small; expired entries are dropped once a minute
// instead of scanning on every request.
const PRUNE_EVERY_MS = 60_000
function memoryRateLimit() {
  const entries = new Map<string, {count: number, last: number, windowMs: number}>()
  let pruned = 0
  return {
    async consume(key: string, rule: {window: number, max: number}) {
      const now = Date.now()
      const windowMs = rule.window * 1000
      if (now - pruned >= PRUNE_EVERY_MS) {
        for (const [k, e] of entries) if (now - e.last >= e.windowMs) entries.delete(k)
        pruned = now
      }
      const entry = entries.get(key)
      if (!entry || now - entry.last >= windowMs) {
        entries.set(key, {count: 1, last: now, windowMs})
        return {allowed: true, retryAfter: null}
      }
      if (entry.count >= rule.max) {
        return {allowed: false, retryAfter: Math.max(1, Math.ceil((entry.last + windowMs - now) / 1000))}
      }
      entries.set(key, {count: entry.count + 1, last: now, windowMs})
      return {allowed: true, retryAfter: null}
    },
  }
}

/** Set by createApp from the socket address only (src/server/app.ts). */
export const clientIpHeader = 'x-bittern-client-ip'

/**
 * The better-auth endpoints Bittern uses, as "METHOD /path" under /api/auth. Every other
 * endpoint better-auth would serve (sign-in by email, update-user, list-accounts, ...)
 * answers 404, so it cannot be used to get around the sign-in limit or change accounts.
 */
export const authRoutes = new Set([
  'POST /sign-up/email', 'POST /sign-in/username', 'POST /sign-out',
  'GET /get-session', 'GET /list-sessions', 'POST /revoke-session', 'POST /revoke-other-sessions', 'POST /change-password',
  'POST /two-factor/enable', 'POST /two-factor/disable', 'POST /two-factor/verify-totp',
  'POST /two-factor/verify-backup-code',
])

/** Spec rule kept from v0.2.0: 1-64 characters after trimming. */
const trimmed = (value: string) => value.trim()

/** Options shared by the running app and the schema check in tests. */

export function authOptions(db: DatabaseSync, secret: string) {
  const now = () => new Date().toISOString()
  return {
    database: db,
    secret: checkedAuthSecret(secret),
    basePath: '/api/auth',
    telemetry: {enabled: false},
    // better-auth's defaults, stated so the spec's 7 days is visible here: a session ends
    // 7 days after its last refresh, and use moves that end forward at most once a day.
    session: {expiresIn: 7 * 24 * 60 * 60, updateAge: 24 * 60 * 60},
    emailAndPassword: {enabled: true, minPasswordLength: 8, maxPasswordLength: 128,
      password: {hash: hashPassword, verify: verifyPassword}},
    // better-auth's user is the existing users table (src/server/migrate-auth.ts).
    user: {
      modelName: 'users',
      fields: {emailVerified: 'email_verified', createdAt: 'created', updatedAt: 'updated_at'},
      additionalFields: {
        // Still NOT NULL from v0.2.0; the real hash lives in account.password.
        password_hash: {type: 'string', required: false, defaultValue: '', input: false, returned: false},
      },
    },
    databaseHooks: {
      // better-auth runs this hook after it has written the user, account and session
      // rows, outside their transaction. If the Inbox cannot be created, the user row is
      // deleted (account, session and twoFactor follow by ON DELETE CASCADE) so no account
      // is left without its Inbox and the same sign-up can be tried again.
      user: {create: {after: async (user: {id: string}) => {
        try {
          db.prepare('INSERT INTO projects (owner_id, value) VALUES (?, ?)')
            .run(Number(user.id), JSON.stringify(updatedProject({title: 'Inbox'}, now)))
        } catch (error) {
          try {
            db.prepare('DELETE FROM users WHERE id = ?').run(Number(user.id))
          } catch (cleanup) {
            // Left behind: an account without its Inbox. It still signs in and can create
            // projects; README says how to remove it.
            console.error(`Sign-up of user ${user.id} failed and the account could not be removed:`, cleanup)
          }
          throw error
        }
      }}},
    },
    advanced: {
      ipAddress: {ipAddressHeaders: [clientIpHeader]},
      // users.id stays an autoincrement integer; better-auth's own tables use UUIDs.
      database: {generateId: ({model}: {model: string}) => model === 'user' ? false as const : randomUUID()},
    },
    rateLimit: {enabled: true, customStorage: memoryRateLimit(),
      customRules: {'/sign-in/username': {window: 10, max: 3}}},
    plugins: [
      // Keep the v0.2.0 rule: trimmed, then 1-64 characters of any kind, on sign-up and
      // sign-in alike; case-insensitive through COLLATE NOCASE. Case is kept as typed.
      username({minUsernameLength: 1, maxUsernameLength: 64, usernameValidator: () => true,
        usernameNormalization: trimmed, displayUsernameNormalization: trimmed,
        validationOrder: {username: 'post-normalization', displayUsername: 'post-normalization'},
        schema: {user: {fields: {displayUsername: 'display_username'}}}}),
      bearer({requireSignature: true}),
      twoFactor({issuer: 'Bittern', schema: {user: {fields: {twoFactorEnabled: 'two_factor_enabled'}}}}),
    ],
  } satisfies BetterAuthOptions
}

export function createAuth(db: DatabaseSync, secret: string) {
  return betterAuth(authOptions(db, secret))
}

export type Auth = ReturnType<typeof createAuth>

// Only the short-lived two-factor challenge may travel as a cookie; sessions are Bearer
// only. better-auth prefixes its cookie names with __Secure- when NODE_ENV=production,
// so every better-auth cookie except two_factor is dropped, whatever the prefix.
const AUTH_COOKIE = /^(?:__Secure-|__Host-)?better-auth\.([^=]+)=/
const dropped = (cookie: string) => {
  const name = cookie.match(AUTH_COOKIE)?.[1]
  return name !== undefined && name !== 'two_factor'
}

export async function authResponse(auth: Pick<Auth, 'handler'>, request: Request) {
  const response = await auth.handler(request)
  const cookies = response.headers.getSetCookie()
  if (!cookies.some(dropped)) return response
  const headers = new Headers(response.headers)
  headers.delete('set-cookie')
  for (const cookie of cookies) if (!dropped(cookie)) headers.append('set-cookie', cookie)
  return new Response(response.body, {status: response.status, statusText: response.statusText, headers})
}
