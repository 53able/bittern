import type { IncomingMessage } from 'node:http'
import type { DatabaseSync, StatementSync, SQLOutputValue } from 'node:sqlite'
import type { Task, Project, TaskValue } from '../tasks/model.js'
export type { Task, Project, TaskValue } from '../tasks/model.js'

export type Input = Record<string, unknown>
export type Row = Record<string, SQLOutputValue>
export type Reject = (status: number, message: string) => never
// incoming: the Node request, present when served by createApp (absent for app.request).
export type Env = { Variables: { ownerId: number }, Bindings: { incoming?: IncomingMessage } }
export interface Page<T> {
  items: T[]
  page: number
  per_page: number
  total: number
  total_pages: number
}
export interface Context<Presented extends Task = Task> {
  db: DatabaseSync
  query(sql: string): StatementSync
  project(ownerId: number, id: number): Project
  task(ownerId: number, id: number): Task
  ownerUser(id: number): {id: number, username: string, email: string, created: string}
  reject: Reject
  pagination<T>(rows: T[], query: URLSearchParams): Page<T>
  now(): string
  taskValue(row: Row): Task
  updatedTask(input: Input, existing?: Task, replace?: boolean, source?: 'board' | 'editor'): TaskValue
  presentTask(task: Task): Presented
}
