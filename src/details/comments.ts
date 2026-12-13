import { Hono, type Context as HonoContext } from 'hono'
import { z } from 'zod'
import type { Context, Env, Task } from '../server/context.js'
import { json, jsonLimit, readJson, rpcInput, rpcQuery } from '../server/http.js'
import { checked } from '../server/validation.js'
import { inverseRelation, isRelationKind, type RelationKind } from './relations.js'

const commentInput = z.object({ comment: z.string().min(1) })
const relationInput = z.object({
  other_task_id: z.int(),
  relation_kind: z.custom<RelationKind>(isRelationKind),
})

type CommentRow = {
  id: number
  author_id: number
  comment: string
  created: string
  updated: string
}
type RelatedTaskRow = Parameters<Context['taskValue']>[0] & { relation_kind: string }
type CommentsContext = Pick<Context, 'db' | 'query' | 'ownerUser' | 'reject' | 'pagination' | 'now' | 'taskValue'>

export function createComments({ db, query, ownerUser, reject, pagination, now, taskValue }: CommentsContext) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS task_comments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      author_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      comment TEXT NOT NULL,
      created TEXT NOT NULL,
      updated TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS task_comments_by_task ON task_comments(task_id);
    CREATE TABLE IF NOT EXISTS task_relations (
      task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      other_task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      relation_kind TEXT NOT NULL,
      PRIMARY KEY (task_id, other_task_id, relation_kind),
      CHECK (task_id != other_task_id)
    );
    CREATE INDEX IF NOT EXISTS task_relations_by_other_task ON task_relations(other_task_id);
  `)

  function assertTaskAccess(ownerId: number, taskId: number) {
    const row = query(`
      SELECT projects.owner_id FROM tasks JOIN projects ON projects.id = tasks.project_id WHERE tasks.id = ?
    `).get(taskId)
    if (!row) return reject(404, 'This task does not exist.')
    if (row.owner_id !== ownerId) reject(403, 'Forbidden')
  }

  const author = (id: number) => {
    const { username, created } = ownerUser(id)
    return { id, name: '', username, created, updated: created }
  }

  const commentValue = (row: CommentRow) => ({
    id: row.id,
    comment: row.comment,
    author: author(row.author_id),
    reactions: null,
    created: row.created,
    updated: row.updated,
  })

  const findComment = (taskId: number, id: number | bigint) => {
    const row = query('SELECT * FROM task_comments WHERE task_id = ? AND id = ?').get(taskId, id) as CommentRow | undefined
    if (!row) return reject(404, 'The task comment does not exist.')
    return row
  }

  function commentText(value: unknown) {
    return checked(commentInput.shape.comment, value, 422, 'A comment is required.')
  }

  const decorateTask = <T extends Task>(value: T) => {
    const rows = query(`
      SELECT targets.*, rel.relation_kind
      FROM task_relations rel
      JOIN tasks targets ON targets.id = rel.other_task_id
      JOIN projects target_project ON target_project.id = targets.project_id
      JOIN tasks source ON source.id = rel.task_id
      JOIN projects source_project ON source_project.id = source.project_id
      WHERE rel.task_id = ? AND source_project.owner_id = target_project.owner_id
      ORDER BY targets.id
    `).all(value.id) as RelatedTaskRow[]
    const related: Record<string, Task[]> = {}
    for (const row of rows) (related[row.relation_kind] ??= []).push(taskValue(row))
    return { ...value, related_tasks: related }
  }

  const route = new Hono<Env>()
  const comments = '/tasks/:taskId{[0-9]+}/comments'
  const comment = '/tasks/:taskId{[0-9]+}/comments/:commentId{[0-9]+}'
  const relations = '/tasks/:taskId{[0-9]+}/relations'
  const relation = '/tasks/:taskId{[0-9]+}/relations/:kind{[a-z]+}/:otherTaskId{[0-9]+}'
  const methodNotAllowed = () => reject(405, 'Method not allowed')

  function ownedComment(ownerId: number, taskId: number, commentId: number) {
    assertTaskAccess(ownerId, taskId)
    const row = findComment(taskId, commentId)
    if (row.author_id !== ownerId) reject(403, 'Only the author can change this comment.')
    return row
  }

  async function updateComment(c: HonoContext<Env, typeof comment>) {
    const input = await readJson(c)
    const taskId = Number(c.req.param('taskId'))
    const commentId = Number(c.req.param('commentId'))
    const row = ownedComment(c.get('ownerId'), taskId, commentId)
    const patch = c.req.method === 'PATCH'
    const value = patch && !Object.hasOwn(input, 'comment') ? row.comment : commentText(input.comment)
    if (patch && value === row.comment) return json(c, 304)
    query('UPDATE task_comments SET comment = ?, updated = ? WHERE id = ?').run(value, now(), commentId)
    return json(c, 200, commentValue(findComment(taskId, commentId)))
  }

  const api = route
    .get(comments, rpcQuery, c => {
      if (c.req.method !== 'GET') return methodNotAllowed()
      const taskId = Number(c.req.param('taskId'))
      assertTaskAccess(c.get('ownerId'), taskId)
      const rows = query('SELECT * FROM task_comments WHERE task_id = ? ORDER BY id').all(taskId) as CommentRow[]
      const parameters = new URL(c.req.url).searchParams
      const term = parameters.get('q')?.toLowerCase()
      parameters.delete('q')
      const filtered = term ? rows.filter(row => row.comment.toLowerCase().includes(term)) : rows
      return json(c, 200, pagination(filtered.map(commentValue), parameters))
    })
    .post(comments, jsonLimit, rpcInput(commentInput), async c => {
      const input = await readJson(c)
      const taskId = Number(c.req.param('taskId'))
      const ownerId = c.get('ownerId')
      assertTaskAccess(ownerId, taskId)
      const timestamp = now()
      const result = query(`
        INSERT INTO task_comments (task_id, author_id, comment, created, updated)
        VALUES (?, ?, ?, ?, ?)
      `).run(taskId, ownerId, commentText(input.comment), timestamp, timestamp)
      return json(c, 201, commentValue(findComment(taskId, result.lastInsertRowid)))
    })
    .get(comment, c => {
      if (c.req.method !== 'GET') return methodNotAllowed()
      const taskId = Number(c.req.param('taskId'))
      assertTaskAccess(c.get('ownerId'), taskId)
      const row = findComment(taskId, Number(c.req.param('commentId')))
      return json(c, 200, { ...commentValue(row), max_permission: 2 })
    })
    .delete(comment, c => {
      const commentId = Number(c.req.param('commentId'))
      ownedComment(c.get('ownerId'), Number(c.req.param('taskId')), commentId)
      query('DELETE FROM task_comments WHERE id = ?').run(commentId)
      return json(c, 204)
    })
    .patch(comment, jsonLimit, rpcInput(commentInput.partial()), c => updateComment(c))
    .put(comment, jsonLimit, rpcInput(commentInput), c => updateComment(c))
    .post(relations, jsonLimit, rpcInput(relationInput), async c => {
      const input = await readJson(c)
      const base = Number(c.req.param('taskId'))
      const ownerId = c.get('ownerId')
      assertTaskAccess(ownerId, base)
      const { other_task_id: other, relation_kind: relationKind } =
        checked(relationInput, input, 422, 'A valid other_task_id and relation_kind are required.')
      if (base === other) reject(400, 'You cannot relate a task with itself.')
      assertTaskAccess(ownerId, other)
      if (query(`
        SELECT 1 FROM task_relations WHERE task_id = ? AND other_task_id = ? AND relation_kind = ?
      `).get(base, other, relationKind)) {
        reject(409, 'The task relation already exists.')
      }
      query(`
        INSERT INTO task_relations (task_id, other_task_id, relation_kind) VALUES (?, ?, ?), (?, ?, ?)
      `).run(base, other, relationKind, other, base, inverseRelation(relationKind))
      return json(c, 201, {
        task_id: base,
        other_task_id: other,
        relation_kind: relationKind,
        created_by: author(ownerId),
        created: now(),
      })
    })
    .delete(relation, c => {
      const base = Number(c.req.param('taskId'))
      assertTaskAccess(c.get('ownerId'), base)
      const kind = c.req.param('kind')
      if (!isRelationKind(kind)) return reject(422, 'Invalid relation_kind.')
      const otherTask = Number(c.req.param('otherTaskId'))
      const deleted = query(`
        DELETE FROM task_relations WHERE
          (task_id = ? AND other_task_id = ? AND relation_kind = ?) OR
          (task_id = ? AND other_task_id = ? AND relation_kind = ?)
      `).run(base, otherTask, kind, otherTask, base, inverseRelation(kind))
      if (!deleted.changes) reject(404, 'The task relation does not exist.')
      return json(c, 204)
    })
  for (const path of [comments, comment, relations, relation]) route.all(path, methodNotAllowed)

  return { route: api, decorateTask }
}
