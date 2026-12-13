import { createTabSync } from './tab-sync.js'

export function subscribeToChanges(userId: number, refresh: () => Promise<void>) {
  if (!window.BroadcastChannel) return
  try {
    if (localStorage.getItem('bittern-tab-sync') === 'off') return
  } catch { /* Storage restrictions should not disable ordinary task management. */ }
  // Receive a save timestamp, then fetch through this tab's own authorized session.
  const channel = new BroadcastChannel('bittern:changes:' + userId)
  const sync = createTabSync({
    refresh,
    now: Date.now,
    schedule(retry, delay) {
      const timer = window.setTimeout(retry, delay)
      return () => window.clearTimeout(timer)
    },
    measure(elapsed) {
      performance.clearMeasures('bittern-tab-sync-ms')
      performance.measure('bittern-tab-sync-ms', { end: performance.now(), duration: elapsed })
      if (elapsed > 1000) console.warn('bittern-tab-sync-ms', elapsed)
    },
  })
  channel.onmessage = event => { void sync.receive(event.data) }
  const online = () => { void sync.resume() }
  const visible = () => { if (!document.hidden) online() }
  const restored = (event: PageTransitionEvent) => { if (event.persisted) visible() }
  window.addEventListener('online', online)
  window.addEventListener('pageshow', restored)
  document.addEventListener('visibilitychange', visible)

  return {
    announceSave() { channel.postMessage(Date.now()) },
    unsubscribe() {
      sync.stop()
      window.removeEventListener('online', online)
      window.removeEventListener('pageshow', restored)
      document.removeEventListener('visibilitychange', visible)
      channel.close()
    },
  }
}
