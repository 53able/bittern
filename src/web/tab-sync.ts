interface SyncDependencies {
  refresh: () => Promise<void>
  schedule: (retry: () => void, delay: number) => () => void
  now: () => number
  measure: (elapsed: number) => void
}

export function createTabSync({ refresh, schedule, now, measure }: SyncDependencies) {
  let stopped = false
  let running = false
  let pending = false
  let cancelRetry: (() => void) | undefined
  let delay = 1000
  let savedAt: number | undefined

  async function synchronize() {
    if (stopped) return
    cancelRetry?.()
    cancelRetry = undefined
    pending = true
    if (running) return
    running = true
    try {
      while (pending && !stopped) {
        pending = false
        const startedAt = savedAt
        await refresh()
        if (savedAt === startedAt) savedAt = undefined
        delay = 1000
        if (startedAt !== undefined && !stopped) measure(Math.max(0, now() - startedAt))
      }
    } catch {
      if (!stopped) {
        cancelRetry = schedule(() => { void synchronize() }, delay)
        delay = Math.min(delay * 2, 30000)
      }
    } finally {
      running = false
    }
  }

  return {
    receive(timestamp: unknown) {
      if (typeof timestamp !== 'number' || !Number.isFinite(timestamp)) return
      savedAt = timestamp
      return synchronize()
    },
    resume: synchronize,
    stop() {
      stopped = true
      cancelRetry?.()
      cancelRetry = undefined
    },
  }
}
