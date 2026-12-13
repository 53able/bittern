import { existsSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

// The MCP process must never change Bittern data, so the connection itself refuses writes.
// A missing file is reported instead of being created.
export function openReadOnly(path: string) {
  if (path === ':memory:' || !existsSync(path)) throw new Error('Database not found at ' + path + '. Start Bittern once or set DB_PATH.')
  const db = new DatabaseSync(path, { readOnly: true })
  db.exec('PRAGMA busy_timeout = 3000')
  return db
}
