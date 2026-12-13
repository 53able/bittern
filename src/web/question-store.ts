import type { Task } from './models.js'

export interface Question {
  text: string
  version: string
  savedAt: number
  completedAt: string | null
}

export function questionStore(userId: number) {
  const key = 'bittern-question:' + userId
  function read() {
    const raw = localStorage.getItem(key)
    const entries = new Map<number, Question>()
    if (raw === null) return entries
    const data: unknown = JSON.parse(raw)
    if (!Array.isArray(data)) throw Error('Invalid question storage')
    for (const pair of data) {
      if (!Array.isArray(pair)) throw Error('Invalid question entry')
      const [id, item] = pair
      if (!Number.isSafeInteger(id) || !item || typeof item.text !== 'string' ||
          typeof item.version !== 'string' || !Number.isFinite(item.savedAt) ||
          !(item.completedAt === null || typeof item.completedAt === 'string')) {
        throw Error('Invalid question entry')
      }
      entries.set(id, item)
    }
    return entries
  }
  // All writes share the account's focus lock, including completion and cleanup.
  function persist(entries: Map<number, Question>) {
    if (entries.size) localStorage.setItem(key, JSON.stringify([...entries]))
    else localStorage.removeItem(key)
  }
  function write(id: number, completedAt: string | null, expected: string, text: string) {
    const entries = read()
    const latest = entries.get(id)
    if ((latest?.version ?? '') !== expected) return {conflict: true, latest} as const
    const saved = {text, completedAt, version: crypto.randomUUID(), savedAt: Date.now()}
    entries.set(id, saved)
    persist(entries)
    return {conflict: false, latest: saved} as const
  }
  function remove(id: number) {
    const entries = read()
    if (entries.delete(id)) persist(entries)
  }
  function snapshot() {
    return new Map([...read()].map(([id, item]) => [id, item.version]))
  }
  function reconcile(before: Map<number, string>, tasks: Task[]) {
    if (!before.size) return
    const byId = new Map(tasks.map(task => [task.id, task]))
    const entries = read()
    let changed = false
    for (const [id, item] of entries) {
      if (before.get(id) !== item.version) continue
      const task = byId.get(id)
      if (!task || task.done || (task.done_at ?? null) !== item.completedAt) {
        entries.delete(id)
        changed = true
      }
    }
    if (changed) persist(entries)
  }
  return {key, read, write, remove, snapshot, reconcile}
}
