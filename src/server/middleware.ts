import { createMiddleware } from 'hono/factory'
import { secureHeaders } from 'hono/secure-headers'
import type { ErrorHandler } from 'hono'
import type { Env } from './context.js'
import { ConflictingStatus } from '../tasks/update.js'
import { ScheduleError } from '../tasks/schedule.js'
import { json, RequestError } from './http.js'

export const security = secureHeaders({
  xFrameOptions: 'DENY', referrerPolicy: 'no-referrer', xContentTypeOptions: true,
  crossOriginResourcePolicy: false, crossOriginOpenerPolicy: false, originAgentCluster: false,
  strictTransportSecurity: false, xDnsPrefetchControl: false, xDownloadOptions: false,
  xPermittedCrossDomainPolicies: false, xXssProtection: false,
})

export function sessionGuard(authenticate: (header?: string) => Env['Variables']) {
  return createMiddleware<Env>(async (c, next) => {
    const session = authenticate(c.req.header('Authorization'))
    c.set('ownerId', session.ownerId)
    c.set('hash', session.hash)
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
