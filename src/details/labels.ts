import { Hono, type Context as HonoContext } from 'hono'
import { z } from 'zod'
import type { Context, Env, Input, Task } from '../server/context.js'
import { json, jsonLimit, readJson, rpcInput, rpcQuery } from '../server/http.js'
import { checked } from '../server/validation.js'

const labelInput = z.object({
  title: z.string().min(1).refine(value => [...value].length <= 250),
  description: z.string().optional(),
  hex_color: z.string()
    .refine(value => value === '' || /^#?(?:[\da-f]{3}|[\da-f]{6})$/i.test(value))
    .transform(value => value.replace(/^#/, ''))
    .optional(),
})

const numericLabelId = z.int()
const assignLabelInput = z.object({ label_id: numericLabelId })
const bulkEntryText = z.string().catch('').optional()
const bulkEntry = z.object({
  id: numericLabelId,
  title: bulkEntryText,
  description: bulkEntryText,
  hex_color: bulkEntryText,
})
const bulkLabelInput = z.object({ labels: z.array(bulkEntry).nullish() })
const bulkEntries = z.array(z.unknown())

type LabelFields = Required<z.output<typeof labelInput>>

type LabelRow = LabelFields & {
  id: number
  owner_id: number
  created: string
  updated: string
}

type LabelContext = Pick<Context, 'db' | 'query' | 'ownerUser' | 'reject' | 'pagination' | 'now'>

const zeroDate = '0001-01-01T00:00:00Z'

export function createLabels({ db, query, ownerUser, reject, pagination, now }: LabelContext) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS labels (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      hex_color TEXT NOT NULL,
      created TEXT NOT NULL,
      updated TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS labels_by_owner ON labels(owner_id);
    CREATE TABLE IF NOT EXISTS task_labels (
      task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      label_id INTEGER NOT NULL REFERENCES labels(id) ON DELETE CASCADE,
      created TEXT NOT NULL,
      PRIMARY KEY (task_id, label_id)
    );
    CREATE INDEX IF NOT EXISTS task_labels_by_label ON task_labels(label_id);
  `)

  function labelValue(row: LabelRow, creating = false) {
    const user = ownerUser(row.owner_id)
    const timestamp = creating ? zeroDate : user.created
    return {
      id: row.id,
      title: row.title,
      description: row.description,
      hex_color: row.hex_color,
      created_by: { id: user.id, name: '', username: user.username, created: timestamp, updated: timestamp },
      created: row.created,
      updated: row.updated,
    }
  }

  function label(ownerId: number, id: number | bigint) {
    const row = query('SELECT * FROM labels WHERE id = ?').get(id) as LabelRow | undefined
    if (!row) return reject(404, 'This label does not exist.')
    if (row.owner_id !== ownerId) reject(403, 'Forbidden')
    return row
  }

  function labelFields(input: Input, existing: Partial<LabelFields> = {}): LabelFields {
    const title = checked(labelInput.shape.title, Object.hasOwn(input, 'title') ? input.title : existing.title,
      422, 'Title must be between 1 and 250 characters.')
    const description = checked(labelInput.shape.description.unwrap(),
      Object.hasOwn(input, 'description') ? input.description : existing.description ?? '',
      422, 'Description must be a string.')
    const hex_color = checked(labelInput.shape.hex_color.unwrap(),
      Object.hasOwn(input, 'hex_color') ? input.hex_color : existing.hex_color ?? '',
      422, 'Color must be in hexadecimal format.')
    return { title, description, hex_color }
  }

  function taskLabels(taskId: number) {
    return (query(`
      SELECT labels.* FROM task_labels
      JOIN labels ON labels.id = task_labels.label_id
      JOIN tasks ON tasks.id = task_labels.task_id
      JOIN projects ON projects.id = tasks.project_id
      WHERE task_id = ? AND labels.owner_id = projects.owner_id
      ORDER BY labels.id
    `).all(taskId) as LabelRow[]).map(row => labelValue(row))
  }

  const decorateTask = <T extends Task>(value: T) => {
    const labels = taskLabels(value.id)
    return { ...value, labels: labels.length ? labels : null }
  }

  function replaceTaskLabels(taskId: number, ids: number[]) {
    const retained = new Set(ids)
    const existing = query('SELECT label_id FROM task_labels WHERE task_id = ?').all(taskId) as { label_id: number }[]
    const remove = query('DELETE FROM task_labels WHERE task_id = ? AND label_id = ?')
    const add = query('INSERT OR IGNORE INTO task_labels (task_id, label_id, created) VALUES (?, ?, ?)')
    const timestamp = now()
    db.exec('BEGIN IMMEDIATE')
    try {
      for (const { label_id } of existing) if (!retained.has(label_id)) remove.run(taskId, label_id)
      for (const id of retained) add.run(taskId, id, timestamp)
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }

  function assertTaskLabelAccess(ownerId: number, taskId: number, isList = false) {
    const owner = query(`
      SELECT projects.owner_id FROM tasks JOIN projects ON projects.id = tasks.project_id WHERE tasks.id = ?
    `).get(taskId)
    if (!owner && isList) reject(404, 'This task does not exist.')
    if (owner?.owner_id !== ownerId) reject(403, 'Forbidden')
  }

  const route = new Hono<Env>()
  const labelPath = '/labels/:labelId{[0-9]+}'
  const taskLabelsPath = '/tasks/:taskId{[0-9]+}/labels'
  const bulkPath = '/tasks/:taskId{[0-9]+}/labels/bulk'
  const assignmentPath = '/tasks/:taskId{[0-9]+}/labels/:labelId{[0-9]+}'
  const methodNotAllowed = () => reject(405, 'Method not allowed')

  async function updateLabel(c: HonoContext<Env, typeof labelPath>) {
    const input = await readJson(c)
    const ownerId = c.get('ownerId')
    const existing = label(ownerId, Number(c.req.param('labelId')))
    const patch = c.req.method === 'PATCH'
    const fields = labelFields(input, patch ? existing : undefined)
    if (patch && fields.title === existing.title && fields.description === existing.description && fields.hex_color === existing.hex_color) {
      return json(c, 304)
    }
    query('UPDATE labels SET title = ?, description = ?, hex_color = ?, updated = ? WHERE id = ?')
      .run(fields.title, fields.description, fields.hex_color, now(), existing.id)
    return json(c, 200, labelValue(label(ownerId, existing.id)))
  }

  const api = route
    .get('/labels', rpcQuery, c => {
      if (c.req.method !== 'GET') return methodNotAllowed()
      const rows = query('SELECT * FROM labels WHERE owner_id = ? ORDER BY id').all(c.get('ownerId')) as LabelRow[]
      return json(c, 200, pagination(rows.map(row => labelValue(row)), new URL(c.req.url).searchParams))
    })
    .post('/labels', jsonLimit, rpcInput(labelInput), async c => {
      const fields = labelFields(await readJson(c))
      const ownerId = c.get('ownerId')
      const timestamp = now()
      const result = query(`
        INSERT INTO labels (owner_id, title, description, hex_color, created, updated)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(ownerId, fields.title, fields.description, fields.hex_color, timestamp, timestamp)
      return json(c, 201, labelValue(label(ownerId, result.lastInsertRowid), true))
    })
    .get(labelPath, c => {
      const existing = label(c.get('ownerId'), Number(c.req.param('labelId')))
      if (c.req.method !== 'GET') return methodNotAllowed()
      return json(c, 200, { ...labelValue(existing), max_permission: 2 })
    })
    .delete(labelPath, c => {
      const id = label(c.get('ownerId'), Number(c.req.param('labelId'))).id
      query('DELETE FROM labels WHERE id = ?').run(id)
      return json(c, 204)
    })
    .patch(labelPath, jsonLimit, rpcInput(labelInput.partial()), c => updateLabel(c))
    .put(labelPath, jsonLimit, rpcInput(labelInput), c => updateLabel(c))
    .get(taskLabelsPath, rpcQuery, c => {
      if (c.req.method !== 'GET') return methodNotAllowed()
      const taskId = Number(c.req.param('taskId'))
      assertTaskLabelAccess(c.get('ownerId'), taskId, true)
      return json(c, 200, pagination(taskLabels(taskId), new URL(c.req.url).searchParams))
    })
    .post(taskLabelsPath, jsonLimit, rpcInput(assignLabelInput), async c => {
      const input = await readJson(c)
      const ownerId = c.get('ownerId')
      const taskId = Number(c.req.param('taskId'))
      assertTaskLabelAccess(ownerId, taskId)
      const { label_id } = checked(assignLabelInput, input, 422, 'A numeric label ID is required.')
      const { id } = label(ownerId, label_id)
      const created = now()
      const result = query('INSERT OR IGNORE INTO task_labels (task_id, label_id, created) VALUES (?, ?, ?)')
        .run(taskId, id, created)
      if (!result.changes) reject(400, 'This label already exists on the task.')
      return json(c, 201, { label_id: id, created })
    })
    .put(bulkPath, jsonLimit, rpcInput(bulkLabelInput), async c => {
      const input = await readJson(c)
      const ownerId = c.get('ownerId')
      const taskId = Number(c.req.param('taskId'))
      assertTaskLabelAccess(ownerId, taskId)
      const values = checked(bulkEntries, input.labels ?? [], 422, 'Labels must be an array.')
      // Check ownership for each entry before moving to the next one.
      const labels = values.map(entry => {
        const value = checked(bulkEntry, entry, 422, 'A numeric label ID is required.')
        return {
          id: label(ownerId, value.id).id,
          title: value.title ?? '',
          description: value.description ?? '',
          hex_color: value.hex_color ?? '',
          created_by: null,
          created: zeroDate,
          updated: zeroDate,
        }
      })
      replaceTaskLabels(taskId, labels.map(label => label.id))
      return json(c, 200, { labels: input.labels == null ? null : labels })
    })
    .delete(assignmentPath, c => {
      const taskId = Number(c.req.param('taskId'))
      assertTaskLabelAccess(c.get('ownerId'), taskId)
      const result = query('DELETE FROM task_labels WHERE task_id = ? AND label_id = ?')
        .run(taskId, Number(c.req.param('labelId')))
      if (!result.changes) reject(403, 'Forbidden')
      return json(c, 204)
    })
  route.all(labelPath, c => {
    label(c.get('ownerId'), Number(c.req.param('labelId')))
    return methodNotAllowed()
  })

  for (const path of ['/labels', taskLabelsPath, bulkPath, assignmentPath]) route.all(path, methodNotAllowed)

  return { route: api, decorateTask }
}
