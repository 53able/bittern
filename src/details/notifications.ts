import { Hono } from 'hono'
import { z } from 'zod'
import type { Context, Env } from '../server/context.js'
import { json, jsonLimit, readJson, rpcInput, rpcQuery } from '../server/http.js'
import { checked } from '../server/validation.js'

const notificationInput = z.object({ read: z.boolean() })

type NotificationRow = {
  id: number
  scheduled: string
  read_at: string | null
  task_id: number
  project_id: number
  title: string
}

type NotificationContext = Pick<Context, 'db' | 'query' | 'now' | 'reject' | 'pagination'>

// Deliver locally when the inbox is queried. A task and scheduled instant
// identify one occurrence, including after dismissal and across restarts.
export function createNotifications({ db, query, now, reject, pagination }: NotificationContext) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS reminder_notifications(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      scheduled TEXT NOT NULL,
      read_at TEXT,
      dismissed INTEGER NOT NULL DEFAULT 0,
      UNIQUE(owner_id,task_id,scheduled)
    );
    CREATE INDEX IF NOT EXISTS notifications_by_task ON reminder_notifications(task_id);
  `)
  const deliver = query(`INSERT INTO reminder_notifications(owner_id,task_id,scheduled)
    SELECT p.owner_id,t.id,r.value->>'reminder'
    FROM projects p JOIN tasks t ON t.project_id=p.id
    JOIN json_each(t.value,'$.reminders') r
    WHERE p.owner_id=? AND NOT (p.value->>'is_archived') AND NOT (t.value->>'done')
      AND r.type='object' AND julianday(r.value->>'reminder') <= julianday(?)
      AND julianday(r.value->>'reminder') > julianday('0001-01-01')
    ON CONFLICT(owner_id,task_id,scheduled) DO NOTHING`)
  const visible = `SELECT n.*, t.project_id,t.value->>'title' AS title
    FROM reminder_notifications n JOIN tasks t ON t.id=n.task_id
    JOIN projects p ON p.id=t.project_id AND p.owner_id=n.owner_id
    WHERE n.owner_id=? AND n.dismissed=0`
  function present(notification: NotificationRow) {
    return {
      id: notification.id,
      name: 'task.reminder',
      created: notification.scheduled,
      read_at: notification.read_at ?? '0001-01-01T00:00:00Z',
      notification: {
        task: { id: notification.task_id, project_id: notification.project_id, title: notification.title },
        reminder: notification.scheduled,
      },
    }
  }

  function deliverDue(ownerId: number) {
    const timestamp = now()
    deliver.run(ownerId, timestamp)
    return timestamp
  }

  const route = new Hono<Env>()
  const notifications = '/notifications'
  const notificationPath = '/notifications/:id{[0-9]+}'

  const api = route
    .get(notifications, rpcQuery, c => {
      const ownerId = c.get('ownerId')
      deliverDue(ownerId)
      if (c.req.method !== 'GET') return reject(405, 'Method not allowed')
      const rows = query(visible + ' ORDER BY n.scheduled DESC,n.id DESC').all(ownerId) as NotificationRow[]
      const page = pagination(rows, new URL(c.req.url).searchParams)
      return json(c, 200, { ...page, items: page.items.map(present) })
    })
    .post(notifications, c => {
      const ownerId = c.get('ownerId')
      const timestamp = deliverDue(ownerId)
      query('UPDATE reminder_notifications SET read_at=? WHERE owner_id=? AND dismissed=0 AND read_at IS NULL')
        .run(timestamp, ownerId)
      return json(c, 200, { message: 'success' })
    })
    .delete(notifications, c => {
      const ownerId = c.get('ownerId')
      deliverDue(ownerId)
      query('UPDATE reminder_notifications SET dismissed=1 WHERE owner_id=?').run(ownerId)
      return json(c, 204)
    })
    .put(notificationPath, jsonLimit, rpcInput(notificationInput), async c => {
      const input = await readJson(c)
      const ownerId = c.get('ownerId')
      const timestamp = deliverDue(ownerId)
      const { read } = checked(notificationInput, input, 422, 'Expected read boolean')
      const notification = query(visible + ' AND n.id=?').get(ownerId, Number(c.req.param('id'))) as NotificationRow | undefined
      if (!notification) return reject(403, 'Forbidden')
      notification.read_at = read ? (notification.read_at || timestamp) : null
      query('UPDATE reminder_notifications SET read_at=? WHERE id=?').run(notification.read_at, notification.id)
      return json(c, 200, { ...present(notification), read })
    })
  route.put(notifications, jsonLimit, async c => {
    await readJson(c)
    deliverDue(c.get('ownerId'))
    return reject(405, 'Method not allowed')
  })
  for (const path of [notifications, notificationPath]) {
    route.all(path, c => {
      deliverDue(c.get('ownerId'))
      return reject(405, 'Method not allowed')
    })
  }
  return api
}
