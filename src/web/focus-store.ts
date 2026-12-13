// Only an opaque generation, IDs and timestamps cross the browser storage boundary.
export interface Selection {
  id: number | null
  version: string
  savedAt: number
  completedAt: string | null
}

const empty: Selection = {id: null, version: '', savedAt: 0, completedAt: null}

export function focusStore(userId: number) {
  const key = 'bittern-focus:' + userId
  function read(): Selection {
    const raw = localStorage.getItem(key)
    if (!raw) return empty
    const item = JSON.parse(raw)
    if (!item || !(item.id === null || Number.isSafeInteger(item.id)) ||
        typeof item.version !== 'string' || !Number.isFinite(item.savedAt) ||
        !(item.completedAt === null || typeof item.completedAt === 'string')) {
      throw Error('集中するタスクの記録を読み取れません')
    }
    return item
  }
  function write(id: number | null, completedAt: string | null = null): Selection {
    const selection = {id, version: crypto.randomUUID(), savedAt: Date.now(), completedAt}
    localStorage.setItem(key, JSON.stringify(selection))
    return selection
  }
  return {key, read, write, locked: <T>(action: () => T) => navigator.locks.request(key, action)}
}
