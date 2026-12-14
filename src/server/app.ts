import { Hono } from 'hono'
import { createAdaptorServer } from '@hono/node-server'
import { registerAssets } from './assets.js'
import { handleError, security, sessionGuard } from './middleware.js'
import { createViews } from '../boards/views.js'
import { createAttachments } from '../details/attachments.js'
import { createComments } from '../details/comments.js'
import { createLabels } from '../details/labels.js'
import { createNotifications } from '../details/notifications.js'
import { authResponse, authRoutes, clientIpHeader, createAuth } from './auth.js'
import { checkedAuthSecret } from './auth-secret.js'
import type { Env, Task } from './context.js'
import { createLookups, openDatabase } from './database.js'
import { json, jsonLimit, pagination, reject } from './http.js'
import { createProjectRoutes } from './projects.js'
import { taskEditor } from './task-input.js'
import { createTaskRoutes } from './tasks.js'

const untrustedIpHeaders = [clientIpHeader, 'x-forwarded-for', 'x-real-ip', 'forwarded']
const loopbackHosts = ['127.0.0.1', 'localhost', '[::1]']

export interface AppOptions {
  dbPath?: string
  /** Signs Bearer tokens; at least 32 characters (src/server/auth-secret.ts). */
  authSecret: string
}

export function createHonoApp({ dbPath = process.env.DB_PATH ?? '.data/db.sqlite', authSecret }: AppOptions) {
  // Checked before the database is opened, so a bad secret never creates or migrates it.
  checkedAuthSecret(authSecret)
  const db = openDatabase(dbPath)
  let auth
  try {
    auth = createAuth(db, authSecret)
  } catch (error) {
    db.close()
    throw error
  }
  const now = () => new Date().toISOString()
  const adapters = {
    ...createLookups(db), now, pagination, reject,
    updatedTask: taskEditor(now),
  }
  const inbox = createNotifications(adapters)
  const labels = createLabels(adapters)
  const comments = createComments(adapters)
  const attachments = createAttachments(adapters)
  const ctx = {
    ...adapters,
    presentTask(task: Task) {
      const base = { ...task, bucket_id: 0 }
      return attachments.decorateTask(comments.decorateTask(labels.decorateTask(base)))
    },
  }
  const views = createViews(ctx)
  const projects = createProjectRoutes(ctx, project => ({ ...project, views: views.forProject(project.id) }))
  const tasks = createTaskRoutes(ctx, views)
  const app = new Hono<Env>({getPath: request => new URL(request.url).pathname})
  app.use(security)
  app.onError(handleError)
  app.notFound(c => json(c, 404, {message: 'Route not found'}))
  registerAssets(app)
  // better-auth owns sign-up, sign-in, sessions and two-factor under /api/auth. Only the
  // endpoints Bittern uses are reachable, with the same 64 KiB body limit as /api/v2.
  app.on(['GET', 'POST'], '/api/auth/*', jsonLimit, c => {
    if (!authRoutes.has(c.req.method + ' ' + c.req.path.slice('/api/auth'.length))) return c.notFound()
    const socket = c.env?.incoming?.socket
    // better-auth takes its own origin from the Host header (no fixed baseURL: the port is
    // chosen at start). Accept only this server's loopback names, so a page on another
    // domain that resolves to 127.0.0.1 (DNS rebinding) cannot pass the Origin check.
    if (socket && !loopbackHosts.some(name => c.req.header('host') === name + ':' + socket.localPort)) {
      return json(c, 403, {message: 'Host not allowed'})
    }
    // Rate limits count per client IP. Only the socket address is trusted: headers a client
    // sends (X-Forwarded-For and the one better-auth reads) are dropped, so changing them on
    // every request cannot reset the count.
    const {url, method, headers: received, body, signal} = c.req.raw
    const headers = new Headers(received)
    for (const name of untrustedIpHeaders) headers.delete(name)
    if (socket?.remoteAddress) headers.set(clientIpHeader, socket.remoteAddress)
    const init = {method, headers, body, signal, duplex: 'half' as const}
    return authResponse(auth, new Request(url, init))
  })

  const api = new Hono<Env>()
    .use('*', sessionGuard(auth))
    .get('/user', c => {
      if (c.req.method !== 'GET') reject(404, 'Route not found')
      return json(c, 200, ctx.ownerUser(c.get('ownerId')))
    })
    .route('/', inbox)
    .route('/', views.route)
    .route('/', labels.route)
    .route('/', comments.route)
    .route('/', attachments.route)
    .route('/', projects)
    .route('/', tasks)
  // The original API prefix includes the trailing slash.
  app.all('/api/v2', c => c.notFound())
  app.route('/api/v2', api)
  return {app, api, close: () => db.close()}
}

export type ApiType = ReturnType<typeof createHonoApp>['api']

export function createApp(options: AppOptions) {
  const {app, close} = createHonoApp(options)
  const server = createAdaptorServer({
    overrideGlobalObjects: false,
    fetch(request, env) {
      // bodyLimit rebuilds unknown-length bodies with new Request(raw, ...).
      // Node's lazy request wrapper lacks native Request slots when globals are untouched.
      if (['POST', 'PUT', 'PATCH'].includes(request.method) &&
          (!request.headers.has('content-length') || request.headers.has('transfer-encoding'))) {
        const {url, method, headers, body, signal} = request
        const init = {method, headers, body, signal, duplex: 'half' as const}
        request = new Request(url, init)
      }
      return app.fetch(request, env)
    },
  })
  server.once('close', close)
  return server
}
