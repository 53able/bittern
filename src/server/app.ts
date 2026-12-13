import { Hono } from 'hono'
import { createAdaptorServer } from '@hono/node-server'
import { registerAssets } from './assets.js'
import { handleError, security, sessionGuard } from './middleware.js'
import { createViews } from '../boards/views.js'
import { createAttachments } from '../details/attachments.js'
import { createComments } from '../details/comments.js'
import { createLabels } from '../details/labels.js'
import { createNotifications } from '../details/notifications.js'
import { createAccounts, credentials, registration } from './accounts.js'
import type { Env, Task } from './context.js'
import { createLookups, openDatabase } from './database.js'
import { json, jsonLimit, pagination, readJson, reject, rpcInput } from './http.js'
import { createProjectRoutes } from './projects.js'
import { taskEditor } from './task-input.js'
import { createTaskRoutes } from './tasks.js'

export function createHonoApp({ dbPath = process.env.DB_PATH ?? '.data/db.sqlite' } = {}) {
  const db = openDatabase(dbPath)
  const now = () => new Date().toISOString()
  const adapters = {
    ...createLookups(db), now, pagination, reject,
    updatedTask: taskEditor(now),
  }
  const accounts = createAccounts(adapters)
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

  const api = new Hono<Env>()
    .post('/register', jsonLimit, rpcInput(registration),
      async c => json(c, 201, await accounts.register(await readJson(c))))
    .post('/login', jsonLimit, rpcInput(credentials),
      async c => json(c, 200, await accounts.login(await readJson(c))))
    .use('*', sessionGuard(accounts.authenticate))
    .get('/user', c => {
      if (c.req.method !== 'GET') reject(404, 'Route not found')
      return json(c, 200, ctx.ownerUser(c.get('ownerId')))
    })
    .post('/logout', c => {
      accounts.logout(c.get('hash'))
      return json(c, 204)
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

export function createApp(options?: Parameters<typeof createHonoApp>[0]) {
  const {app, close} = createHonoApp(options)
  const server = createAdaptorServer({
    overrideGlobalObjects: false,
    fetch(request) {
      // bodyLimit rebuilds unknown-length bodies with new Request(raw, ...).
      // Node's lazy request wrapper lacks native Request slots when globals are untouched.
      if (['POST', 'PUT', 'PATCH'].includes(request.method) &&
          (!request.headers.has('content-length') || request.headers.has('transfer-encoding'))) {
        const {url, method, headers, body, signal} = request
        const init = {method, headers, body, signal, duplex: 'half' as const}
        request = new Request(url, init)
      }
      return app.fetch(request)
    },
  })
  server.once('close', close)
  return server
}
