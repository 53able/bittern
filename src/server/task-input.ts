import { z } from 'zod'
import { reviseTask, type TaskChanges } from '../tasks/update.js'
import type { Context, Input } from './context.js'
import { reject } from './http.js'
import { bucketIdSchema, checked, description, flag, parseDescription, parseFlag, parseTitle, title } from './validation.js'

const date = z.string().nullable().transform(value =>
  value === '' || value === '0001-01-01T00:00:00Z' ? null : value
).refine(value => value === null || (
  /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))?$/.test(value) &&
  Number.isFinite(Date.parse(value))
))
const tag = z.string().trim().min(1).max(40)
const tags = z.array(tag).max(30)
const priority = z.int().min(0).max(5)
const status = z.enum(['todo', 'doing', 'done'])
export const projectIdSchema = z.int().positive()
const reminder = z.object({
  reminder: z.string().nullish(), relative_period: z.int().nullish(), relative_to: z.string().nullish(),
})
export const taskPatch = z.object({
  title, description, priority, status, is_favorite: flag, done: flag, tags,
  due_date: date, start_date: date, end_date: date, project_id: projectIdSchema,
  repeat_after: z.int().nonnegative(), repeat_mode: z.int(), reminders: z.array(reminder).nullable(),
}).partial()
export const taskReplace = taskPatch.extend({ title })
export const taskCreate = taskReplace.extend({ bucket_id: bucketIdSchema.optional() })
export type TaskPatchInput = z.input<typeof taskPatch>
export type TaskCreateInput = z.input<typeof taskCreate>

function dateField(value: unknown, field: string) {
  const parsed = checked(date, value, 400, `${field} must be an ISO date or null`)
  if (parsed === null) return null
  const day = parsed.slice(0, 10)
  if (new Date(day).toISOString().slice(0, 10) !== day) reject(400, `${field} is invalid`)
  return new Date(parsed).toISOString()
}

export function taskChanges(input: Input, requireTitle: boolean): TaskChanges {
  const fields: TaskChanges['fields'] = {}
  if (requireTitle || 'title' in input) fields.title = parseTitle(input.title)
  if ('description' in input) fields.description = parseDescription(input.description)
  if ('priority' in input) fields.priority = checked(priority, input.priority, 400, 'priority must be an integer between 0 and 5')
  if ('is_favorite' in input) fields.is_favorite = parseFlag(input.is_favorite, 'is_favorite')
  if ('tags' in input) {
    // Reject oversized arrays before allocating an issue for each invalid item.
    if (!Array.isArray(input.tags) || input.tags.length > 30) reject(400, 'tags must be an array of up to 30 labels')
    fields.tags = [...new Set(checked(tags, input.tags, 400, 'tag must be between 1 and 40 characters'))]
  }
  for (const field of ['due_date', 'start_date', 'end_date'] as const) {
    if (field in input) fields[field] = dateField(input[field], field)
  }
  if ('status' in input) fields.status = checked(status, input.status, 400, 'status must be todo, doing or done')
  if ('done' in input) fields.done = parseFlag(input.done, 'done')
  // The schedule policy evaluates offsets and anchors against the merged task.
  const schedule: TaskChanges['schedule'] = {}
  for (const field of ['repeat_after', 'repeat_mode', 'reminders'] as const) {
    if (Object.hasOwn(input, field)) schedule[field] = input[field]
  }
  return {fields, schedule}
}

export function taskEditor(now: () => string): Context['updatedTask'] {
  return (input, existing, replace = false, source = 'editor') =>
    reviseTask(taskChanges(input, !existing || replace), existing, replace, now(), source)
}
