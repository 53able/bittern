import { Hono, type Context as HonoContext } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { createMiddleware } from 'hono/factory'
import type { Context, Env, Reject, Task } from '../server/context.js'
import { json, rpcFiles, rpcQuery } from '../server/http.js'

const maxBytes = 20 * 1024 * 1024

type AttachmentRow = {
  id: number
  task_id: number
  author: number
  name: string
  mime: string
  size: number
  created: string
}

async function readFiles(c: HonoContext<Env>, reject: Reject) {
  let form: FormData
  try {
    form = await c.req.formData()
  } catch {
    reject(400, 'Malformed upload')
  }

  const files = form.getAll('files')
  const isNamedFile = (file: (typeof files)[number]): file is File => file instanceof File && !!file.name
  const namedFiles = files.filter(isNamedFile)
  if (!files.length || namedFiles.length !== files.length) reject(422, 'Select files to upload')
  return Promise.all(namedFiles.map(async file => ({
    name: file.name,
    mime: file.type || 'application/octet-stream',
    bytes: Buffer.from(await file.arrayBuffer()),
  })))
}

type AttachmentContext = Pick<Context, 'db' | 'query' | 'task' | 'ownerUser' | 'reject' | 'pagination' | 'now'>

export function createAttachments({ db, query, task, ownerUser, reject, pagination, now }: AttachmentContext) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS attachments(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      author INTEGER NOT NULL REFERENCES users(id),
      name TEXT NOT NULL, mime TEXT NOT NULL, created TEXT NOT NULL, data BLOB NOT NULL
    );
    CREATE INDEX IF NOT EXISTS attachments_by_task ON attachments(task_id);
  `)
  const meta = 'SELECT id, task_id, author, name, mime, created, length(data) AS size FROM attachments'

  function describe({ id, task_id, author, name, mime, size, created }: AttachmentRow) {
    const { username } = ownerUser(author)
    return { id, task_id, created_by: { id: author, username }, file: { id, name, mime, size, created }, created }
  }

  function findAttachment(taskId: number, id: number | bigint) {
    const row = query(meta + ' WHERE id=? AND task_id=?').get(id, taskId) as AttachmentRow | undefined
    if (!row) return reject(404, 'This task attachment does not exist.')
    return row
  }

  const list = (id: number) => (query(meta + ' WHERE task_id=? ORDER BY id').all(id) as AttachmentRow[]).map(describe)

  const decorateTask = <T extends Task>(value: T) => {
    const attachments = list(value.id)
    return { ...value, attachments: attachments.length ? attachments : null }
  }

  const route = new Hono<Env>()
  const collection = '/tasks/:taskId{[0-9]+}/attachments'
  const detail = '/tasks/:taskId{[0-9]+}/attachments/:fileId{[0-9]+}'

  const checkUpload = createMiddleware<Env>(async (c, next) => {
    task(c.get('ownerId'), Number(c.req.param('taskId')))
    if (!/^multipart\/form-data;/i.test(c.req.header('Content-Type') ?? '')) {
      reject(400, 'Expected multipart form data')
    }
    await next()
  })
  const limitUpload = bodyLimit({
    maxSize: maxBytes,
    onError: c => json(c, 413, { message: 'Upload exceeds 20 MiB' }),
  })

  const api = route
    .get(collection, rpcQuery, c => {
      const id = Number(c.req.param('taskId'))
      task(c.get('ownerId'), id)
      // Hono also matches GET routes for HEAD. The attachment API returns 405 for HEAD.
      if (c.req.method !== 'GET') reject(405, 'Method not allowed')
      return json(c, 200, pagination(list(id), new URL(c.req.url).searchParams))
    })
    .post(collection, checkUpload, limitUpload, rpcFiles, async c => {
      const id = Number(c.req.param('taskId'))
      const ownerId = c.get('ownerId')
      const files = await readFiles(c, reject)
      // The task may have been deleted or moved while reading the upload.
      task(ownerId, id)
      db.exec('BEGIN IMMEDIATE')
      const success: ReturnType<typeof describe>[] = []
      try {
        const insert = query('INSERT INTO attachments(task_id,author,name,mime,created,data) VALUES(?,?,?,?,?,?)')
        for (const file of files) {
          const inserted = insert.run(id, ownerId, file.name, file.mime, now(), file.bytes)
          success.push(describe(findAttachment(id, inserted.lastInsertRowid)))
        }
        db.exec('COMMIT')
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
      return json(c, 201, { success, errors: null })
    })
    .get(detail, c => {
      const id = Number(c.req.param('taskId'))
      const fileId = Number(c.req.param('fileId'))
      task(c.get('ownerId'), id)
      const row = findAttachment(id, fileId)
      if (c.req.method !== 'GET') reject(405, 'Method not allowed')

      const contents = query('SELECT data FROM attachments WHERE id=?').get(fileId) as { data: Uint8Array } | undefined
      if (!contents) return reject(404, 'This task attachment does not exist.')
      const filename = encodeURIComponent(row.name).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16))
      return c.body(new Uint8Array(contents.data), 200, {
        'Cache-Control': 'private, no-store',
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': "attachment; filename*=UTF-8''" + filename,
      })
    })
    .delete(detail, c => {
      const id = Number(c.req.param('taskId'))
      const fileId = Number(c.req.param('fileId'))
      task(c.get('ownerId'), id)
      findAttachment(id, fileId)
      query('DELETE FROM attachments WHERE id=? AND task_id=?').run(fileId, id)
      return json(c, 204)
    })

  route.all(collection, c => {
    task(c.get('ownerId'), Number(c.req.param('taskId')))
    return reject(405, 'Method not allowed')
  })

  route.all(detail, c => {
    const id = Number(c.req.param('taskId'))
    task(c.get('ownerId'), id)
    findAttachment(id, Number(c.req.param('fileId')))
    return reject(405, 'Method not allowed')
  })

  return { route: api, decorateTask }
}
