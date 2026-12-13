import type { Task, TaskValue } from './model.js'
import { applySchedule, type ScheduleChanges } from './schedule.js'

type Editable = Pick<TaskValue, 'title' | 'description' | 'priority' | 'is_favorite' |
  'tags' | 'due_date' | 'start_date' | 'end_date' | 'status' | 'done'>

export interface TaskChanges {
  fields: Partial<Editable>
  schedule: ScheduleChanges
}

export class ConflictingStatus extends Error {}

export function reviseTask(changes: TaskChanges, existing: Task | undefined, replace: boolean,
                           timestamp: string, source: 'board' | 'editor' = 'editor'): TaskValue {
  const {fields, schedule} = changes
  const value: TaskValue = {
    title: '', description: '', priority: 0, is_favorite: false, tags: [],
    due_date: null, start_date: null, end_date: null,
    done: false, status: 'todo', done_at: null,
    repeat_after: 0, repeat_mode: 0, reminders: null,
    created: existing?.created ?? timestamp, updated: timestamp,
  }
  if (existing && !replace) {
    const {id, project_id, ...saved} = existing
    Object.assign(value, saved)
  }
  Object.assign(value, fields, {updated: timestamp})
  if (fields.status !== undefined) {
    value.done = fields.status === 'done'
    if (fields.done !== undefined && value.done !== fields.done) {
      throw new ConflictingStatus('done and status disagree')
    }
  }
  if (value.done) value.status = 'done'
  else if (value.status === 'done') value.status = 'todo'
  value.done_at = value.done ? (existing?.done ? existing.done_at : timestamp) : null
  const reopened = applySchedule(value, schedule, existing, replace, timestamp)
  // The board clears the completion stamp when the card returns to its default column.
  if (reopened && source === 'board') value.done_at = null
  return value
}

interface TaskWrite {
  previous: Task | null
  projectId: number
  value: TaskValue
  reopened: boolean
  bucketId?: number
}

export interface TaskStore {
  ownedTask(ownerId: number, taskId: number): Task
  requireProject(ownerId: number, projectId: number): void
  saveWithPlacement(ownerId: number, write: TaskWrite): Task
}

export function updateTask(store: TaskStore, ownerId: number, previous: Task,
                           changes: TaskChanges, projectId: number | undefined,
                           replace: boolean, timestamp: string): Task | null {
  const destination = projectId ?? previous.project_id
  if (projectId !== undefined) store.requireProject(ownerId, destination)
  const value = reviseTask(changes, previous, replace, timestamp)
  const keys = Object.keys(value) as (keyof TaskValue)[]
  if (!replace && destination === previous.project_id && keys.every(key =>
    key === 'updated' || JSON.stringify(value[key]) === JSON.stringify(previous[key]))) return null
  const completing = changes.fields.done === true || changes.fields.status === 'done'
  return store.saveWithPlacement(ownerId, {
    previous, projectId: destination, value, reopened: completing && !previous.done && !value.done,
  })
}
