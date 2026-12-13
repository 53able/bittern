import { existsSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { Context, Project, Row, Task, TaskValue } from './context.js'
import { reject } from './http.js'
import { migrateAuth } from './migrate-auth.js'

export function openDatabase(path: string) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  // Only a file that already held data needs a backup before migrating.
  const existing = path !== ':memory:' && existsSync(path) ? path : undefined
  const db = new DatabaseSync(path)
  db.exec(`
    PRAGMA busy_timeout = 3000;
    PRAGMA foreign_keys = ON;
    PRAGMA journal_mode = WAL;
  `)
  // Under the write lock, so a second process starting at the same moment waits and then
  // sees the tables (and the migration) the first one made.
  db.exec('BEGIN IMMEDIATE')
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      password_hash TEXT NOT NULL,
      created TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS projects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      parent_id INTEGER REFERENCES projects(id) ON DELETE RESTRICT,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      value TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS projects_by_owner ON projects(owner_id);
    CREATE INDEX IF NOT EXISTS projects_by_parent ON projects(parent_id);
    CREATE INDEX IF NOT EXISTS tasks_by_project ON tasks(project_id);
  `)
  db.exec('COMMIT')
  try {
    migrateAuth(db, existing)
  } catch (error) {
    db.close()
    throw error
  }
  return db
}

function decodeValue(row: Row): unknown {
  if (typeof row.value !== 'string') throw new Error('Missing stored value')
  return JSON.parse(row.value)
}

export function projectValue(row: Row): Project {
  return { ...decodeValue(row) as Omit<Project, 'id' | 'parent_project_id'>,
    id: Number(row.id), parent_project_id: Number(row.parent_id ?? 0) }
}

function taskValue(row: Row): Task {
  // Tasks stored before schedules were introduced have no repeat fields.
  const saved = decodeValue(row) as Partial<Pick<TaskValue, 'repeat_after' | 'repeat_mode' | 'reminders'>> &
    Omit<TaskValue, 'repeat_after' | 'repeat_mode' | 'reminders'>
  return { repeat_after: 0, repeat_mode: 0, reminders: null, ...saved,
    id: Number(row.id), project_id: Number(row.project_id) }
}

export function createLookups(db: DatabaseSync) {
  const query = (sql: string) => db.prepare(sql)
  function ownerUser(id: number) {
    const row = query('SELECT id, username, email, created FROM users WHERE id = ?').get(id)
    if (!row) reject(404, 'User not found')
    return row as ReturnType<Context['ownerUser']>
  }

  function project(ownerId: number, id: number) {
    const row = query('SELECT * FROM projects WHERE owner_id = ? AND id = ?').get(ownerId, id)
    if (!row) reject(404, 'Project not found')
    return projectValue(row)
  }

  function task(ownerId: number, id: number) {
    const row = query(`
      SELECT tasks.* FROM tasks JOIN projects ON projects.id = tasks.project_id
      WHERE projects.owner_id = ? AND tasks.id = ?
    `).get(ownerId, id)
    if (!row) reject(404, 'Task not found')
    return taskValue(row)
  }

  return {db, query, ownerUser, project, task, taskValue}
}
