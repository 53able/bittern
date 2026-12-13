import { createMiddleware } from 'hono/factory'
import { secureHeaders } from 'hono/secure-headers'
import type { ErrorHandler } from 'hono'
import type { Auth } from './auth.js'
import type { Env } from './context.js'
import { ConflictingStatus } from '../tasks/update.js'
import { ScheduleError } from '../tasks/schedule.js'
import { json, reject, RequestError } from './http.js'

export const security = secureHeaders({
  xFrameOptions: 'DENY', referrerPolicy: 'no-referrer', xContentTypeOptions: true,
  crossOriginResourcePolicy: false, crossOriginOpenerPolicy: false, originAgentCluster: false,
  strictTransportSecurity: false, xDnsPrefetchControl: false, xDownloadOptions: false,
  xPermittedCrossDomainPolicies: false, xXssProtection: false,
})

// /api/v2 accepts signed Bearer tokens only. Session cookies are never issued
// (src/server/auth.ts), so a stray cookie cannot authenticate here either.
export function sessionGuard(auth: Auth) {
  return createMiddleware<Env>(async (c, next) => {
    // Same strict form as before 018: one space and nothing around the token.
    // better-auth alone would also accept extra whitespace.
    const token = c.req.header('Authorization')?.match(/^Bearer (\S+)$/i)?.[1]
    if (!token) reject(401, 'Authentication required')
    const session = await auth.api.getSession({headers: new Headers({authorization: 'Bearer ' + token})})
    if (!session) reject(401, 'Authentication required')
    c.set('ownerId', Number(session.user.id))
    await next()
  })
}

export const handleError: ErrorHandler<Env> = (error, c) => {
  if (error instanceof RequestError) return json(c, error.status, {message: error.message})
  if (error instanceof ConflictingStatus) return json(c, 400, {message: error.message})
  if (error instanceof ScheduleError) {
    return json(c, error.reason === 'missing-anchor' ? 400 : 422, {message: error.message})
  }
  console.error(error)
  return json(c, 500, {message: 'Internal server error'})
}
