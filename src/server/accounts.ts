import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import type { Context, Input } from './context.js'
import { z } from 'zod'
import { checked } from './validation.js'
import { reject } from './http.js'
import { updatedProject } from './projects.js'

export const registration = z.object({
  username: z.string().trim().min(1).max(64),
  email: z.string().trim().min(1).max(254),
  password: z.string().min(8).max(128),
})
export const credentials = z.object({
  username: z.string().max(64).trim(),
  password: z.string().max(128),
})

function derivePassword(password: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, 64, (error, key) => error ? reject(error) : resolve(key))
  })
}
const SESSION_LIFETIME = 24 * 60 * 60 * 1000
const tokenDigest = (token: string) => createHash('sha256').update(token).digest('hex')

export function createAccounts({db, query, ownerUser, now}: Pick<Context, 'db' | 'query' | 'ownerUser' | 'now'>) {
  async function register(input: Input) {
    const username = checked(registration.shape.username, input.username, 400, 'username must be between 1 and 64 characters')
    const email = checked(registration.shape.email, input.email, 400, 'email must be between 1 and 254 characters')
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) reject(400, 'Email address is invalid')
    const password = checked(registration.shape.password, input.password, 400, 'Password must be between 8 and 128 characters')
    const salt = randomBytes(16).toString('hex')
    const hash = await derivePassword(password, salt)
    db.exec('BEGIN IMMEDIATE')
    let id
    try {
      if (query('SELECT id FROM users WHERE username = ? OR email = ?').get(username, email)) {
        reject(409, 'Username or email already in use')
      }
      id = query('INSERT INTO users (username, email, password_hash, created) VALUES (?, ?, ?, ?)')
        .run(username, email, `${salt}:${hash.toString('hex')}`, now()).lastInsertRowid
      query('INSERT INTO projects (owner_id, value) VALUES (?, ?)')
        .run(id, JSON.stringify(updatedProject({ title: 'Inbox' }, now)))
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
    return ownerUser(Number(id))
  }

  async function login(input: Input) {
    const { username, password } = checked(credentials, input, 401, 'Invalid username or password')
    const row = query('SELECT id, password_hash FROM users WHERE username = ?').get(username) as {id: number, password_hash: string} | undefined
    const [salt, hash] = row?.password_hash.split(':') ?? ['0'.repeat(32), '0'.repeat(128)]
    const candidate = await derivePassword(password, salt)
    const matches = timingSafeEqual(candidate, Buffer.from(hash, 'hex'))
    if (!matches || !row) reject(401, 'Invalid username or password')
    const token = randomBytes(32).toString('base64url')
    query('DELETE FROM sessions WHERE expires <= ?').run(Date.now())
    query('INSERT INTO sessions (token_hash, user_id, expires) VALUES (?, ?, ?)')
      .run(tokenDigest(token), row.id, Date.now() + SESSION_LIFETIME)
    return { token }
  }

  function authenticate(authorization?: string) {
    const token = authorization?.match(/^Bearer ([\w-]{43})$/i)?.[1]
    if (!token) reject(401, 'Authentication required')
    const hash = tokenDigest(token)
    const session = query('SELECT user_id FROM sessions WHERE token_hash = ? AND expires > ?')
      .get(hash, Date.now())
    if (!session) reject(401, 'Authentication required')
    return {ownerId: Number(session.user_id), hash}
  }

  function logout(hash: string) {
    query('DELETE FROM sessions WHERE token_hash = ?').run(hash)
  }

  return {register, login, authenticate, logout}
}
