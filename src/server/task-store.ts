import type { TaskStore } from '../tasks/update.js'
import type { Context, Task } from './context.js'

type Placement = (task: Task, previous: Task | null, bucketId: number, reopened: boolean) => void

export function createTaskStore(
  { db, query, task, project, presentTask }: Pick<Context, 'db' | 'query' | 'task' | 'project' | 'presentTask'>,
  place: Placement,
): TaskStore {
  return {
    ownedTask: task,
    requireProject: project,
    saveWithPlacement(ownerId, {previous, projectId, value, bucketId, reopened}) {
      db.exec('BEGIN IMMEDIATE')
      try {
        const data = JSON.stringify(value)
        let id: number
        if (previous) {
          id = previous.id
          query('UPDATE tasks SET project_id = ?, value = ? WHERE id = ?').run(projectId, data, id)
        } else {
          id = Number(query('INSERT INTO tasks (project_id, value) VALUES (?, ?)').run(projectId, data).lastInsertRowid)
        }
        const updated = task(ownerId, id)
        place(updated, previous, bucketId ?? 0, reopened)
        const result = presentTask(updated)
        db.exec('COMMIT')
        return result
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    },
  }
}
