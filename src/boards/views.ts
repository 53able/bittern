import { Hono, type Context as HonoContext } from 'hono'
import { createMiddleware } from 'hono/factory'
import { z } from 'zod'
import type { Context, Env, Input, Row, Task } from '../server/context.js'
import { json, jsonLimit, readJson, rpcInput, rpcQuery } from '../server/http.js'
import { bucketIdSchema, checked, parseTitle, title as titleField } from '../server/validation.js'
import { taskFilter, sortTasks } from './filter.js'
import { bucketStatus, defaultBucket, effectiveBucket, targetBucket } from './placement.js'

const viewKinds = ['list', 'gantt', 'table', 'kanban'] as const
const bucketModes = ['none', 'manual', 'filter'] as const
const positionStep = 65536
const zeroDate = '0001-01-01T00:00:00Z'
type ViewKind = typeof viewKinds[number]
type BucketMode = typeof bucketModes[number]

const positionField = z.number()
const nonNegativeInteger = z.int().nonnegative()
const filterInput = z.object({
  s: z.string(),
  sort_by: z.array(z.string()).nullable(),
  order_by: z.array(z.string().refine(value => value === 'asc' || value === 'desc')).nullable(),
  filter: z.string(),
  filter_include_nulls: z.boolean(),
}).partial()
const filterBucketInput = z.object({
  title: titleField,
  filter: filterInput.nullish(),
})
const maxFilterBuckets = 100
const bucketConfigurationEntries = z.array(z.unknown()).max(maxFilterBuckets)
const newViewInput = z.object({
  title: titleField,
  view_kind: z.enum(viewKinds).optional(),
  bucket_configuration_mode: z.enum(bucketModes).optional(),
  filter: filterInput.nullish(),
  position: positionField.optional(),
  bucket_configuration: z.array(filterBucketInput).max(maxFilterBuckets).nullish(),
  default_bucket_id: nonNegativeInteger.optional(),
  done_bucket_id: nonNegativeInteger.optional(),
})
const patchViewInput = newViewInput.partial({ title: true })
const bucketInput = z.object({
  title: titleField,
  limit: nonNegativeInteger.optional(),
  position: positionField.optional(),
})
const moveInput = z.object({ task_id: nonNegativeInteger })

interface FilterConfig {
  s: string
  sort_by: string[] | null
  order_by: string[] | null
  filter: string
  filter_include_nulls: boolean
}

interface ViewSettings {
  title?: string
  view_kind: ViewKind
  filter: FilterConfig | null
  position: number
  bucket_configuration_mode: BucketMode
  bucket_configuration: { title: string, filter: FilterConfig | null }[] | null
  default_bucket_id: number
  done_bucket_id: number
  initial_doing_bucket_id?: number
}

interface View extends ViewSettings {
  id: number
  project_id: number
  title: string
  created: string
  updated: string
}

interface Bucket {
  id: number
  title: string
  project_view_id: number
  position: number
  limit: number
  created_by_id: number
  created: string
  updated: string
}

function isInput(value: unknown): value is Input {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isViewKind(value: unknown): value is ViewKind {
  return viewKinds.some(kind => kind === value)
}

function isBucketMode(value: unknown): value is BucketMode {
  return bucketModes.some(mode => mode === value)
}

function integerColumn(row: Row, key: string): number {
  const value = row[key]
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
    throw new Error('Invalid integer column: ' + key)
  }
  return value
}

function recordValue(row: Row): unknown {
  if (typeof row.value !== 'string') throw new Error('Invalid stored board record')
  return JSON.parse(row.value)
}

function isFilterConfig(value: unknown): value is FilterConfig | null {
  return value === null || (isInput(value) &&
    typeof value.s === 'string' && typeof value.filter === 'string' &&
    typeof value.filter_include_nulls === 'boolean' &&
    (value.sort_by === null || isStringArray(value.sort_by)) &&
    (value.order_by === null || isStringArray(value.order_by)))
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item: unknown) => typeof item === 'string')
}

function isStoredView(value: unknown): value is Omit<View, 'id' | 'project_id'> {
  return isInput(value) && typeof value.title === 'string' && isViewKind(value.view_kind) &&
    isBucketMode(value.bucket_configuration_mode) && isFilterConfig(value.filter) &&
    typeof value.position === 'number' && typeof value.default_bucket_id === 'number' &&
    typeof value.done_bucket_id === 'number' &&
    (value.initial_doing_bucket_id === undefined || typeof value.initial_doing_bucket_id === 'number') &&
    (value.bucket_configuration === null || (Array.isArray(value.bucket_configuration) &&
      value.bucket_configuration.every((bucket: unknown) =>
        isInput(bucket) && typeof bucket.title === 'string' && isFilterConfig(bucket.filter)))) &&
    typeof value.created === 'string' && typeof value.updated === 'string'
}

function isStoredBucket(value: unknown): value is Omit<Bucket, 'id' | 'project_view_id'> {
  return isInput(value) && typeof value.title === 'string' && typeof value.position === 'number' &&
    typeof value.limit === 'number' && typeof value.created_by_id === 'number' &&
    typeof value.created === 'string' && typeof value.updated === 'string'
}

export function createViews(ctx: Context) {
  const { db, query, project, task, ownerUser, pagination, now, taskValue } = ctx
  const reject: Context['reject'] = ctx.reject
  db.exec(`
    CREATE TABLE IF NOT EXISTS projects_with_views (
      project_id INTEGER PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS project_views (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS view_buckets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      view_id INTEGER NOT NULL REFERENCES project_views(id) ON DELETE CASCADE,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS view_task_buckets (
      view_id INTEGER NOT NULL REFERENCES project_views(id) ON DELETE CASCADE,
      task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      bucket_id INTEGER NOT NULL REFERENCES view_buckets(id) ON DELETE CASCADE,
      PRIMARY KEY (view_id, task_id)
    );
    CREATE INDEX IF NOT EXISTS views_by_project ON project_views(project_id);
    CREATE INDEX IF NOT EXISTS buckets_by_view ON view_buckets(view_id);
    CREATE INDEX IF NOT EXISTS view_task_buckets_by_task ON view_task_buckets(task_id);
  `)
  function atomic<T>(update: () => T): T {
    db.exec('SAVEPOINT edit_project_views')
    try {
      const result = update()
      db.exec('RELEASE edit_project_views')
      return result
    } catch (error) {
      db.exec('ROLLBACK TO edit_project_views')
      db.exec('RELEASE edit_project_views')
      throw error
    }
  }
  function decodeView(row: Row): View {
    const value = recordValue(row)
    if (!isStoredView(value)) throw new Error('Invalid stored view')
    return { ...value, id: integerColumn(row, 'id'), project_id: integerColumn(row, 'project_id') }
  }
  function decodeBucket(row: Row): Bucket {
    const value = recordValue(row)
    if (!isStoredBucket(value)) throw new Error('Invalid stored bucket')
    return { ...value, id: integerColumn(row, 'id'), project_view_id: integerColumn(row, 'view_id') }
  }
  const byPosition = (a: { position: number, id: number }, b: { position: number, id: number }) =>
    a.position - b.position || a.id - b.id
  const viewsFor = (projectId: number) => query('SELECT * FROM project_views WHERE project_id = ?').all(projectId)
    .map(decodeView).sort(byPosition)
  const bucketsFor = (viewId: number) => query('SELECT * FROM view_buckets WHERE view_id = ?').all(viewId)
    .map(decodeBucket).sort(byPosition)
  function writeView(view: View) {
    const { id, project_id, ...value } = view
    query('UPDATE project_views SET value = ? WHERE id = ?').run(JSON.stringify(value), id)
  }
  function writeBucket(bucket: Bucket) {
    const { id, project_view_id, ...value } = bucket
    query('UPDATE view_buckets SET value = ? WHERE id = ?').run(JSON.stringify(value), id)
  }
  function addBucket(viewId: number, title: string, ownerId: number, limit = 0, position = 0): Bucket {
    const id = Number(query('INSERT INTO view_buckets (view_id, value) VALUES (?, ?)').run(viewId, '{}').lastInsertRowid)
    const bucket = {
      id, title, project_view_id: viewId, position: position || id * positionStep,
      limit, created_by_id: ownerId, created: now(), updated: now(),
    }
    writeBucket(bucket)
    return bucket
  }
  function addDefaultBuckets(view: ViewSettings & { id: number }, ownerId: number) {
    const buckets = ['To-Do', 'Doing', 'Done'].map((title, index) => addBucket(view.id, title, ownerId, 0, (index + 1) * 100))
    view.default_bucket_id = buckets[0].id
    view.done_bucket_id = buckets[2].id
    view.initial_doing_bucket_id = buckets[1].id
  }
  function addView(projectId: number, value: ViewSettings & { title: string }, ownerId: number): View {
    const id = Number(query('INSERT INTO project_views (project_id, value) VALUES (?, ?)').run(projectId, '{}').lastInsertRowid)
    const view = { ...value, id, project_id: projectId, position: value.position || id * positionStep, created: now(), updated: now() }
    if (view.bucket_configuration_mode === 'manual') addDefaultBuckets(view, ownerId)
    writeView(view)
    return view
  }
  function publicView(view: View) {
    const { initial_doing_bucket_id, ...fields } = view
    return fields
  }
  function baseView(): ViewSettings {
    return {
      view_kind: 'list', filter: null, position: 0, bucket_configuration_mode: 'none',
      bucket_configuration: null, default_bucket_id: 0, done_bucket_id: 0,
    }
  }
  function filterConfig(input: unknown): FilterConfig | null {
    if (input == null) return null
    if (!isInput(input)) reject(422, 'filter must be an object')
    const { filter = '', s = '', sort_by = null, order_by = null, filter_include_nulls = false } =
      checked(filterInput, input, 422, 'Invalid view filter')
    taskFilter(filter, filter_include_nulls, reject)
    return { s, sort_by, order_by, filter, filter_include_nulls }
  }
  function bucketFields(input: Input) {
    return {
      title: parseTitle(input.title),
      limit: checked(bucketInput.shape.limit.unwrap(), input.limit ?? 0, 422, 'limit is invalid'),
      position: checked(bucketInput.shape.position.unwrap(), input.position ?? 0, 422, 'position is invalid'),
    }
  }
  function viewValue<T extends ViewSettings>(input: Input, base: T): T & { title: string } {
    const fields = newViewInput.shape
    const title = ('title' in input || !base.title) ? parseTitle(input.title) : base.title
    const result = { ...base, title }
    if ('view_kind' in input) {
      result.view_kind = checked(fields.view_kind.unwrap(), input.view_kind, 422, 'Unknown view kind')
    }
    if ('bucket_configuration_mode' in input) {
      result.bucket_configuration_mode = checked(fields.bucket_configuration_mode.unwrap(),
        input.bucket_configuration_mode, 422, 'Unknown bucket configuration mode')
    }
    if (result.view_kind === 'kanban' && result.bucket_configuration_mode === 'none') result.bucket_configuration_mode = 'manual'
    if ('filter' in input) result.filter = filterConfig(input.filter)
    if ('position' in input) result.position = checked(fields.position.unwrap(), input.position, 422, 'position is invalid')
    if ('bucket_configuration' in input) {
      // Each entry keeps its own title and filter error order.
      const config = input.bucket_configuration === null ? null
        : checked(bucketConfigurationEntries, input.bucket_configuration, 422, 'Invalid bucket configuration')
      result.bucket_configuration = config?.map(item => ({
        title: checked(filterBucketInput.shape.title, isInput(item) ? item.title : undefined, 422,
          'bucket title must be between 1 and 250 characters'),
        filter: filterConfig(isInput(item) ? item.filter : undefined),
      })) ?? null
    }
    for (const key of ['default_bucket_id', 'done_bucket_id'] as const) {
      if (key in input) result[key] = checked(fields[key].unwrap(), input[key], 422, key + ' is invalid')
    }
    return result
  }
  function forProject(projectId: number) {
    if (!query('SELECT 1 FROM projects_with_views WHERE project_id = ?').get(projectId)) {
      atomic(() => {
        const row = query('SELECT owner_id FROM projects WHERE id = ?').get(projectId)
        if (!row) return
        const ownerId = integerColumn(row, 'owner_id')
        query('INSERT OR IGNORE INTO projects_with_views (project_id) VALUES (?)').run(projectId)
        for (const [index, kind] of viewKinds.entries()) {
          const title = kind[0].toUpperCase() + kind.slice(1)
          const filter = kind === 'list' ? filterConfig({ filter: 'done = false' }) : null
          addView(projectId, { ...baseView(), title, view_kind: kind, position: (index + 1) * 100, filter,
            bucket_configuration_mode: kind === 'kanban' ? 'manual' : 'none' }, ownerId)
        }
      })
    }
    return viewsFor(projectId).map(publicView)
  }

  function publicBucket(bucket: Bucket, count = 0) {
    const { created_by_id, ...fields } = bucket
    const user = created_by_id ? ownerUser(created_by_id) : null
    const creator = user && { id: user.id, username: user.username, name: '',
      created: user.created ?? zeroDate, updated: user.created ?? zeroDate }
    return { ...fields, count, created_by: creator }
  }
  function assignBucket(viewId: number, taskId: number, bucketId: number) {
    query(`INSERT INTO view_task_buckets (view_id, task_id, bucket_id) VALUES (?, ?, ?)
      ON CONFLICT (view_id, task_id) DO UPDATE SET bucket_id = excluded.bucket_id`).run(viewId, taskId, bucketId)
  }
  function syncTask(taskObject: Task, oldTask?: Task | null, explicitBucketId = 0, reopened = false) {
    if (oldTask && oldTask.project_id !== taskObject.project_id) {
      query('DELETE FROM view_task_buckets WHERE task_id = ?').run(taskObject.id)
    }
    forProject(taskObject.project_id)
    for (const view of viewsFor(taskObject.project_id)) {
      if (view.bucket_configuration_mode !== 'manual') continue
      const buckets = bucketsFor(view.id)
      const existing = query('SELECT bucket_id FROM view_task_buckets WHERE view_id = ? AND task_id = ?').get(view.id, taskObject.id)
      const target = targetBucket(view, buckets, taskObject, oldTask, Boolean(existing), explicitBucketId, reopened)
      if (target !== undefined) assignBucket(view.id, taskObject.id, target)
    }
  }

  const presentTask = ctx.presentTask

  function chosenTasks(view: View, search: URLSearchParams, config = view.filter) {
    const testSaved = taskFilter(config?.filter, config?.filter_include_nulls ?? false, reject)
    const testQuery = taskFilter(search.get('filter'), search.get('filter_include_nulls') === 'true', reject)
    const term = (search.get('q') ?? search.get('s') ?? config?.s ?? '').toLowerCase()
    const sort = search.has('sort_by') ? search.getAll('sort_by') : config?.sort_by ?? []
    const order = search.has('order_by') ? search.getAll('order_by') : config?.order_by ?? []
    const tasks = query('SELECT * FROM tasks WHERE project_id = ? ORDER BY id DESC').all(view.project_id)
      .map(taskValue)
      .filter(task => testSaved(task) && testQuery(task) && task.title.toLowerCase().includes(term))
    return sortTasks(tasks, sort, order, reject)
  }

  function paginationSearch(search: URLSearchParams) {
    const params = new URLSearchParams(search)
    const perPage = Number(params.get('per_page') ?? 50)
    if (Number.isSafeInteger(perPage) && perPage > 50) params.set('per_page', '50')
    return params
  }

  function manualBuckets(view: View, selected: Task[], buckets = bucketsFor(view.id), decorate = presentTask) {
    const assign = new Map(query('SELECT task_id, bucket_id FROM view_task_buckets WHERE view_id = ?')
      .all(view.id).map(row => [integerColumn(row, 'task_id'), integerColumn(row, 'bucket_id')]))
    const grouped = new Map<number, (Task & { bucket_id: number })[]>(buckets.map(bucket => [bucket.id, []]))
    for (const taskObject of selected) {
      const id = effectiveBucket(view, buckets, taskObject, assign.get(taskObject.id))
      grouped.get(id)?.push({ ...decorate(taskObject), bucket_id: id })
    }
    return buckets.map(bucket => {
      const tasks = grouped.get(bucket.id) ?? []
      return { ...publicBucket(bucket, tasks.length), tasks: tasks.length ? tasks : null }
    })
  }
  function readBucketsWithTasks(view: View, search: URLSearchParams) {
    if (view.bucket_configuration_mode === 'none') reject(400, 'This view has no buckets')
    const selected = chosenTasks(view, search)
    const params = paginationSearch(search)
    params.delete('q')
    const buckets = view.bucket_configuration_mode === 'manual'
      ? manualBuckets(view, selected)
      : filterBuckets(view, selected)
    return buckets.map(bucket => {
      const { items } = pagination(bucket.tasks ?? [], params)
      return { ...bucket, tasks: items.length ? items : null }
    })
  }
  function filterBuckets(view: View, selected: Task[]) {
    return (view.bucket_configuration ?? []).map(({ title, filter }, index) => {
      const test = taskFilter(filter?.filter, filter?.filter_include_nulls ?? false, reject)
      const term = filter?.s.toLowerCase() ?? ''
      const tasks = selected.filter(task => test(task) && task.title.toLowerCase().includes(term))
        .map(task => ({ ...presentTask(task), bucket_id: index }))
      return { id: index, title, project_view_id: view.id, position: 0, limit: 0, count: tasks.length,
        created_by: null, created: zeroDate, updated: zeroDate, tasks: tasks.length ? tasks : null }
    })
  }
  function validateBucket(projectId: number, requested: unknown) {
    if (requested == null || requested === 0) return null
    const bucketId = checked(bucketIdSchema, requested, 422, 'bucket_id is invalid')
    const row = query(`SELECT view_buckets.* FROM view_buckets
      JOIN project_views ON project_views.id = view_buckets.view_id
      WHERE view_buckets.id = ? AND project_views.project_id = ?`).get(bucketId, projectId)
    if (!row) reject(404, 'Bucket not found')
    const viewRow = query('SELECT * FROM project_views WHERE id = ?').get(row.view_id)
    if (!viewRow) reject(404, 'View not found')
    const view = decodeView(viewRow)
    const bucket = decodeBucket(row)
    if (bucket.limit) {
      const selected = chosenTasks(view, new URLSearchParams(), null)
      const count = manualBuckets(view, selected, bucketsFor(view.id), task => task)
        .find(item => item.id === bucket.id)?.count ?? 0
      if (count >= bucket.limit) reject(412, 'This bucket has reached its task limit')
    }
    return { id: bucketId, ...bucketStatus(view, bucketId) }
  }
  function moveTask(ownerId: number, view: View, bucket: Bucket, input: Input) {
    const id = checked(moveInput.shape.task_id, input.task_id, 422, 'task_id is invalid')
    const existing = task(ownerId, id)
    if (existing.project_id !== view.project_id) reject(404, 'Task not found in project')
    if (view.bucket_configuration_mode !== 'manual') reject(400, 'This view does not allow manual placement')
    const response = { bucket_id: bucket.id, project_view_id: view.id, task_id: id }
    const allBuckets = bucketsFor(view.id)
    const assignment = query('SELECT bucket_id FROM view_task_buckets WHERE view_id = ? AND task_id = ?').get(view.id, id)
    const previousBucket = effectiveBucket(view, allBuckets, existing, assignment ? integerColumn(assignment, 'bucket_id') : undefined)
    if (previousBucket === bucket.id) return { ...response, bucket: null, task: null }
    const selected = chosenTasks(view, new URLSearchParams(), null)
    const count = manualBuckets(view, selected, allBuckets, task => task).find(item => item.id === bucket.id)?.count ?? 0
    if (bucket.limit && count >= bucket.limit) reject(412, 'This bucket has reached its task limit')
    const { done, status } = bucketStatus(view, bucket.id, existing.done && previousBucket !== view.done_bucket_id)
    const { id: taskId, project_id, ...value } = existing
    const updated = done === existing.done && status === existing.status
      ? value
      : ctx.updatedTask({ done, status }, existing, false, 'board')
    const reopened = done && !updated.done
    atomic(() => {
      if (updated !== value) {
        query('UPDATE tasks SET value = ? WHERE id = ?').run(JSON.stringify(updated), taskId)
        if (done !== existing.done) syncTask({ ...updated, id: taskId, project_id }, existing, 0, reopened)
      }
      if (!reopened) assignBucket(view.id, id, bucket.id)
    })
    const destination = reopened ? defaultBucket(view, allBuckets) : bucket.id
    return { ...response, bucket_id: destination,
      bucket: publicBucket(bucket, count + (reopened ? 0 : 1)),
      task: presentTask(task(ownerId, id)) }
  }
  function saveView(ownerId: number, view: View, input: Input, replace: boolean) {
    const base = replace
      ? { ...baseView(), id: view.id, project_id: view.project_id, created: view.created,
        initial_doing_bucket_id: view.initial_doing_bucket_id }
      : view
    const updated = viewValue(input, base)
    const buckets = bucketsFor(view.id)
    for (const key of ['default_bucket_id', 'done_bucket_id'] as const) {
      if (!buckets.some(bucket => bucket.id === updated[key])) updated[key] = 0
    }
    if (!replace && JSON.stringify(publicView({ ...updated, updated: view.updated })) === JSON.stringify(publicView(view))) return null
    return atomic(() => {
      if (updated.bucket_configuration_mode === 'manual' && !buckets.length) addDefaultBuckets(updated, ownerId)
      const saved = { ...updated, updated: now() }
      writeView(saved)
      return publicView(saved)
    })
  }
  function removeBucket(bucket: Bucket, view: View) {
    const remaining = bucketsFor(view.id).filter(item => item.id !== bucket.id)
    if (!remaining.length) reject(412, 'You cannot remove the last bucket on this project view')
    atomic(() => {
      if (view.default_bucket_id === bucket.id) view.default_bucket_id = 0
      if (view.done_bucket_id === bucket.id) view.done_bucket_id = 0
      if (view.initial_doing_bucket_id === bucket.id) delete view.initial_doing_bucket_id
      query('UPDATE view_task_buckets SET bucket_id = ? WHERE bucket_id = ?').run(defaultBucket(view, remaining), bucket.id)
      writeView(view)
      query('DELETE FROM view_buckets WHERE id = ?').run(bucket.id)
    })
  }

  type BoardEnv = {
    Variables: Env['Variables'] & {
      boardInput: Input
      boardProjectId: number
      boardViews: ReturnType<typeof forProject>
      boardView: View
      boardBucket: Bucket
    }
  }

  const route = new Hono<BoardEnv>()
  const viewList = '/projects/:projectId{[0-9]+}/views'
  const viewPath = `${viewList}/:viewId{[0-9]+}` as const
  const viewTasks = `${viewPath}/tasks` as const
  const bucketList = `${viewPath}/buckets` as const
  const bucketTasks = `${bucketList}/tasks` as const
  const bucketPath = `${bucketList}/:bucketId{[0-9]+}` as const
  const movePath = `${bucketPath}/tasks` as const
  const paths = [
    viewList, viewPath, viewTasks, bucketList, bucketTasks, bucketPath, movePath,
    // Recognized but unsupported paths still check the project and view before returning 405.
    viewTasks + '/:ref{tasks|[0-9]+}', viewTasks + '/:ref{tasks|[0-9]+}/tasks',
    bucketTasks + '/tasks',
  ]

  route.on(['POST', 'PUT', 'PATCH'], paths, jsonLimit, async (c, next) => {
    c.set('boardInput', await readJson(c))
    await next()
  })

  // Resolve resources after async body parsing so checks and writes share a synchronous turn.
  route.on('ALL', paths, async (c, next) => {
    const { id: projectId } = project(c.get('ownerId'), Number(c.req.param('projectId')))
    const viewId = c.req.param('viewId')
    const bucketId = c.req.param('bucketId')
    c.set('boardProjectId', projectId)
    c.set('boardViews', forProject(projectId))
    if (viewId !== undefined) {
      const row = query('SELECT * FROM project_views WHERE id = ? AND project_id = ?').get(Number(viewId), projectId)
      if (!row) reject(404, 'View not found')
      const view = decodeView(row)
      c.set('boardView', view)
      if (bucketId !== undefined) {
        const row = query('SELECT * FROM view_buckets WHERE id = ? AND view_id = ?').get(Number(bucketId), view.id)
        if (!row) reject(404, 'Bucket not found')
        c.set('boardBucket', decodeBucket(row))
      }
    }
    await next()
  })

  const methodNotAllowed = () => reject(405, 'Method not allowed')
  const getOnly = createMiddleware<BoardEnv>(async (c, next) => {
    // Hono matches HEAD against GET routes. Preserve the API's existing 405 response.
    if (c.req.method !== 'GET') methodNotAllowed()
    await next()
  })

  function updateView(c: HonoContext<BoardEnv, typeof viewPath>) {
    const result = saveView(c.get('ownerId'), c.get('boardView'), c.get('boardInput'), c.req.method === 'PUT')
    return result ? json(c, 200, result) : json(c, 304)
  }

  // Schema inference tracks the calls below. The shared runtime middleware and
  // fallback registrations stay outside this chain.
  const typedRoute = route
    .get(viewList, getOnly, rpcQuery, c =>
      json(c, 200, pagination(c.get('boardViews'), paginationSearch(new URL(c.req.url).searchParams))))
    .post(viewList, rpcInput(newViewInput), c => {
      const value = viewValue(c.get('boardInput'), baseView())
      value.default_bucket_id = 0
      value.done_bucket_id = 0
      const created = atomic(() => addView(c.get('boardProjectId'), value, c.get('ownerId')))
      return json(c, 201, publicView(created))
    })
    .get(viewPath, getOnly, c =>
      json(c, 200, { ...publicView(c.get('boardView')), max_permission: 2 }))
    .patch(viewPath, rpcInput(patchViewInput), updateView)
    .put(viewPath, rpcInput(newViewInput), updateView)
    .delete(viewPath, c => {
      query('DELETE FROM project_views WHERE id = ?').run(c.get('boardView').id)
      return json(c, 204)
    })
    .get(viewTasks, getOnly, rpcQuery, c => {
      const search = new URL(c.req.url).searchParams
      const tasks = chosenTasks(c.get('boardView'), search).map(presentTask)
      return json(c, 200, pagination(tasks, paginationSearch(search)))
    })
    .get(bucketList, getOnly, rpcQuery, c => {
      const buckets = bucketsFor(c.get('boardView').id).map(bucket => publicBucket(bucket))
      return json(c, 200, pagination(buckets, paginationSearch(new URL(c.req.url).searchParams)))
    })
    .post(bucketList, rpcInput(bucketInput), c => {
      const { title, limit, position } = bucketFields(c.get('boardInput'))
      const bucket = atomic(() => addBucket(c.get('boardView').id, title, c.get('ownerId'), limit, position))
      return json(c, 201, publicBucket(bucket))
    })
    .get(bucketTasks, getOnly, rpcQuery, c => {
      const items = readBucketsWithTasks(c.get('boardView'), new URL(c.req.url).searchParams)
      return json(c, 200, { items, total: items.length })
    })
    .put(bucketPath, rpcInput(bucketInput), c => {
      const bucket = c.get('boardBucket')
      const updated = { ...bucket, ...bucketFields(c.get('boardInput')), updated: now() }
      writeBucket(updated)
      return json(c, 200, { ...publicBucket(updated), created: zeroDate, created_by: null })
    })
    .delete(bucketPath, c => {
      removeBucket(c.get('boardBucket'), c.get('boardView'))
      return json(c, 204)
    })
    .put(movePath, rpcInput(moveInput), c =>
      json(c, 200, moveTask(c.get('ownerId'), c.get('boardView'), c.get('boardBucket'), c.get('boardInput'))))

  route.on('ALL', paths, methodNotAllowed)
  return { route: typedRoute, forProject, syncTask, validateBucket }
}
