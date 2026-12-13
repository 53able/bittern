import { Hono, type Context as HonoContext } from 'hono'
import { projectValue } from './database.js'
import type { Context, Input, Project, Env } from './context.js'
import { z } from 'zod'
import { json, jsonLimit, pagination, readJson, reject, rpcInput, rpcQuery } from './http.js'
import { checked, description, flag, parseDescription, parseFlag, parseTitle, title } from './validation.js'

const parentIdSchema = z.int().nonnegative()
const projectCreate = z.object({
  title, description: description.optional(), is_archived: flag.optional(),
  is_favorite: flag.optional(), parent_project_id: parentIdSchema.optional(),
})
const projectPatch = projectCreate.partial()
export type ProjectPatchInput = z.input<typeof projectPatch>
export type ProjectCreateInput = z.input<typeof projectCreate>

export function updatedProject(input: Input, now: () => string, existing?: Partial<Project>) {
  const value: Partial<Project> = {
    description: '',
    is_archived: false,
    is_favorite: false,
    created: existing?.created ?? now(),
    ...existing,
    updated: now(),
  }
  delete value.id
  delete value.parent_project_id
  if ('title' in input || !existing) value.title = parseTitle(input.title)
  if ('description' in input) value.description = parseDescription(input.description)
  for (const field of ['is_archived', 'is_favorite'] as const) {
    if (field in input) value[field] = parseFlag(input[field], field)
  }
  return value
}

export function createProjectRoutes<Presented extends Project>(
  {query, project, now}: Pick<Context, 'query' | 'project' | 'now'>,
  presentProject: (project: Project) => Presented,
) {
  function projectParent(ownerId: number, requested: unknown, id?: number) {
    const parentId = checked(parentIdSchema, requested ?? 0, 400,
      'parent_project_id must be an integer between 0 and 9007199254740991')
    let ancestorId = parentId
    while (ancestorId) {
      if (ancestorId === id) reject(400, 'Project hierarchy cannot contain a cycle')
      ancestorId = project(ownerId, ancestorId).parent_project_id
    }
    return parentId || null
  }

  const byId = '/projects/:id{[0-9]+}'
  const collection = new Hono<Env>().get('/projects', rpcQuery, c => {
    if (c.req.method !== 'GET') reject(405, 'Method not allowed')
    const rows = query('SELECT * FROM projects WHERE owner_id = ? ORDER BY id').all(c.get('ownerId'))
    const page = pagination(rows.map(projectValue), new URL(c.req.url).searchParams)
    return json(c, 200, {...page, items: page.items.map(presentProject)})
  }).post('/projects', jsonLimit, rpcInput(projectCreate), async c => {
    const input = await readJson(c)
    const ownerId = c.get('ownerId')
    const parent = projectParent(ownerId, input.parent_project_id)
    const result = query('INSERT INTO projects (owner_id, parent_id, value) VALUES (?, ?, ?)')
      .run(ownerId, parent, JSON.stringify(updatedProject(input, now)))
    return json(c, 201, presentProject(project(ownerId, Number(result.lastInsertRowid))))
  })
  collection.all('/projects', () => reject(405, 'Method not allowed'))
  async function update(c: HonoContext<Env, typeof byId>) {
    const input = await readJson(c)
    const id = Number(c.req.param('id'))
    const ownerId = c.get('ownerId')
    const existing = project(ownerId, id)
    const replace = c.req.method === 'PUT'
    const base = replace ? {created: existing.created} : existing
    if (replace) input.title = parseTitle(input.title)
    const parent = projectParent(ownerId, 'parent_project_id' in input ? input.parent_project_id :
      (replace ? 0 : existing.parent_project_id), id)
    query('UPDATE projects SET parent_id = ?, value = ? WHERE id = ?')
      .run(parent, JSON.stringify(updatedProject(input, now, base)), id)
    return json(c, 200, presentProject(project(ownerId, id)))
  }
  const routes = collection.patch(byId, jsonLimit, rpcInput(projectPatch), c => update(c))
    .put(byId, jsonLimit, rpcInput(projectCreate), c => update(c))
    .delete(byId, c => {
      const {id} = project(c.get('ownerId'), Number(c.req.param('id')))
      if (query('SELECT id FROM projects WHERE parent_id = ?').get(id)) {
        reject(409, 'Move or remove subprojects first')
      }
      query('DELETE FROM projects WHERE id = ?').run(id)
      return json(c, 204)
    })
    .get(byId, c => {
      const existing = project(c.get('ownerId'), Number(c.req.param('id')))
      if (c.req.method !== 'GET') reject(405, 'Method not allowed')
      return json(c, 200, presentProject(existing))
    })
  // Resolve access before returning 405 without exposing fallback methods to RPC.
  routes.all(byId, c => {
    project(c.get('ownerId'), Number(c.req.param('id')))
    reject(405, 'Method not allowed')
  })
  return routes
}
