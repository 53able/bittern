import { Hono, type Context as HonoContext } from 'hono'
import { taskFilter, sortTasks } from '../boards/filter.js'
import type { createViews } from '../boards/views.js'
import { updateTask } from '../tasks/update.js'
import type { Context, Env, Task } from './context.js'
import { json, jsonLimit, pagination, readJson, reject, rpcInput, rpcQuery } from './http.js'
import { taskChanges, taskCreate, taskPatch, taskReplace, projectIdSchema } from './task-input.js'
import { checked } from './validation.js'
import { createTaskStore } from './task-store.js'

export type { TaskCreateInput, TaskPatchInput } from './task-input.js'

export function createTaskRoutes<Presented extends Task>(
  ctx: Context<Presented>,
  views: Pick<ReturnType<typeof createViews>, 'syncTask' | 'validateBucket'>,
) {
  const {query, task, taskValue, project, presentTask, now} = ctx
  const store = createTaskStore(ctx, views.syncTask)
  const projectTasks = '/projects/:projectId{[0-9]+}/tasks'
  const byId = '/tasks/:id{[0-9]+}'

  function list(c: HonoContext<Env>, pid?: string) {
    if (c.req.method !== 'GET') reject(405, 'Method not allowed')
    const ownerId = c.get('ownerId')
    const search = new URL(c.req.url).searchParams
    const rows = pid === undefined
      ? query(`
          SELECT tasks.* FROM tasks JOIN projects ON projects.id = tasks.project_id
          WHERE projects.owner_id = ? ORDER BY tasks.id
        `).all(ownerId)
      : query('SELECT * FROM tasks WHERE project_id = ? ORDER BY id').all(project(ownerId, Number(pid)).id)
    const matches = taskFilter(search.get('filter'), search.get('filter_include_nulls') === 'true', reject)
    const tasks = rows.map(taskValue).filter(matches)
    sortTasks(tasks, c.req.queries('sort_by') ?? [], c.req.queries('order_by') ?? [], reject)
    const page = pagination(tasks, search)
    return json(c, 200, {...page, items: page.items.map(presentTask)})
  }

  const collection = new Hono<Env>()
    .get('/tasks', rpcQuery, c => list(c))
    .get(projectTasks, rpcQuery, c => list(c, c.req.param('projectId')))
    .post(projectTasks, jsonLimit, rpcInput(taskCreate), async c => {
      const input = await readJson(c)
      const ownerId = c.get('ownerId')
      const projectId = project(ownerId, Number(c.req.param('projectId'))).id
      const bucket = views.validateBucket(projectId, input.bucket_id)
      if (bucket?.done) {
        input.done = true
        input.status = 'done'
      } else if (bucket && !input.done && input.status !== 'done') {
        input.status = bucket.status
      }
      const value = ctx.updatedTask(input)
      const result = store.saveWithPlacement(ownerId, {
        previous: null, value, projectId, reopened: false,
        bucketId: value.done && !bucket?.done ? 0 : bucket?.id,
      })
      return json(c, 201, bucket ? {...result, bucket_id: bucket.id} : result)
    })
  collection.all('/tasks', () => reject(405, 'Method not allowed'))
  collection.all(projectTasks, () => reject(405, 'Method not allowed'))
  async function update(c: HonoContext<Env, typeof byId>) {
    const input = await readJson(c)
    const ownerId = c.get('ownerId')
    // Resolve ownership before field validation to preserve error precedence.
    const previous = store.ownedTask(ownerId, Number(c.req.param('id')))
    const projectId = 'project_id' in input ? checked(projectIdSchema, input.project_id, 400,
      'project_id must be an integer between 1 and 9007199254740991') : undefined
    const replace = c.req.method === 'PUT'
    const result = updateTask(store, ownerId, previous, taskChanges(input, replace), projectId, replace, now())
    return result ? json(c, 200, result) : json(c, 304)
  }
  const routes = collection.patch(byId, jsonLimit, rpcInput(taskPatch), c => update(c))
    .put(byId, jsonLimit, rpcInput(taskReplace), c => update(c))
    .delete(byId, c => {
      const {id} = task(c.get('ownerId'), Number(c.req.param('id')))
      query('DELETE FROM tasks WHERE id=?').run(id)
      return json(c, 204)
    })
    .get(byId, c => {
      const existing = task(c.get('ownerId'), Number(c.req.param('id')))
      if (c.req.method !== 'GET') reject(405, 'Method not allowed')
      return json(c, 200, presentTask(existing))
    })
  // Resolve access before returning 405 without exposing fallback methods to RPC.
  routes.all(byId, c => {
    task(c.get('ownerId'), Number(c.req.param('id')))
    reject(405, 'Method not allowed')
  })
  return routes
}
