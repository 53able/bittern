import type { Project, Task, WorkspaceData } from './models.js'
import { questionStore } from './question-store.js'
import { focusStore, type Selection } from './focus-store.js'
import { createTabSync } from './tab-sync.js'
import { errorMessage } from './errors.js'

export interface FocusState {
  task?: Task
  project?: Project
  open: boolean
  busy: boolean
  generation?: string
}

interface Workspace {
  render: (state: FocusState) => void
  confirmSwitch: (current: Task, candidate: Task) => Promise<boolean>
  dismissSwitch: () => void
  data: () => WorkspaceData
  refresh: () => Promise<void>
  complete: (id: number) => Promise<void>
  notify: (message: string) => void
}

export function startFocus(userId: number, workspace: Workspace) {
  const store = focusStore(userId)
  const questions = questionStore(userId)
  function cleanQuestions(action: () => void) {
    try { action() }
    catch { workspace.notify('問いの保存領域を確認できませんでした') }
  }
  function version() {
    let revisions = new Map<number, string>()
    cleanQuestions(() => { revisions = questions.snapshot() })
    return {selection: selected.version, revisions}
  }
  let selected: Selection
  let localSyncOnly: boolean
  try {
    if (localStorage.getItem('bittern-focus') === 'off' || !navigator.locks) return
    selected = store.read()
    localSyncOnly = !window.BroadcastChannel || localStorage.getItem('bittern-tab-sync') === 'off'
  } catch {
    workspace.notify('集中モードの保存領域が利用できません')
    return
  }
  let open = false
  let stopped = false
  let saving = false
  let verifying = false
  let choosing = false

  function eligible(id: number | null, data = workspace.data()) {
    const task = data.tasks.find(t => t.id === id && !t.done)
    if (task && data.projects.some(p => p.id === task.project_id && !p.is_archived)) return task
  }

  function paint(data = workspace.data()) {
    if (stopped) return
    const task = eligible(selected.id, data)
    const project = task && data.projects.find(p => p.id === task.project_id)
    workspace.render({task, project, generation: selected.version, open: open && !!task, busy: saving || verifying})
  }

  function adopt(latest: Selection, data = workspace.data()) {
    if (latest.version !== selected.version && open) {
      open = false
      workspace.notify(latest.id ? '別のタブで集中するタスクが変わりました' : '集中が解除されました')
    }
    selected = latest
    paint(data)
  }

  function failed() {
    workspace.notify('集中の選択を保存できませんでした。もう一度お試しください')
    paint()
  }

  // Only a complete, successfully refreshed workspace can invalidate a selection.
  // A selection arriving while the request was in flight needs a newer snapshot.
  async function reconcile(before: ReturnType<typeof version>, readCandidate: () => WorkspaceData | undefined) {
    if (stopped) return
    try {
      await store.locked(() => {
        if (stopped) return
        const data = readCandidate()
        if (!data) return
        cleanQuestions(() => questions.reconcile(before.revisions, data.tasks))
        const latest = store.read()
        if (before.selection !== latest.version) {
          adopt(latest, data)
          void sync.resume()
          return
        }
        const task = eligible(latest.id, data)
        if (latest.id !== null && (!task || (task.done_at ?? null) !== latest.completedAt)) {
          open = false
          selected = store.write(null)
          workspace.notify('このタスクの集中を終了しました')
        } else {
          verifying = false
          adopt(latest, data)
          return
        }
        verifying = false
        paint(data)
      })
    } catch { failed() }
  }

  async function choose(id: number) {
    if (choosing || saving || verifying) return
    choosing = true
    try {
      while (!stopped) {
        const expected = selected
        const candidate = eligible(id)
        if (!candidate) return
        if (expected.id !== null && expected.id !== id) {
          const current = eligible(expected.id)
          if (!current) { await sync.resume(); return }
          if (!await workspace.confirmSwitch(current, candidate)) return
        }
        const success = await store.locked(() => {
          if (stopped) return true
          const latest = store.read()
          if (latest.version !== expected.version) {
            adopt(latest)
            return false
          }
          const task = eligible(id)
          if (!task) return true
          if (latest.id !== id) selected = store.write(id, task.done_at ?? null)
          open = true
          paint()
          return true
        })
        if (success) return
        workspace.notify('選択が変わりました。もう一度確認してください')
        if (selected.id === null || selected.id === id) return
      }
    } catch { failed() }
    finally { choosing = false }
  }

  // A board completion may reopen a repeating card with the same ID and no done_at.
  async function completed(id: number) {
    if (stopped) return
    const expected = selected.version
    try {
      await store.locked(() => {
        if (stopped) return
        cleanQuestions(() => questions.remove(id))
        if (selected.id !== id || store.read().version !== expected) return
        selected = store.write(null)
        open = false
        paint()
      })
    } catch { failed() }
  }

  async function end(complete: boolean) {
    if (!open || saving || verifying || selected.id === null) return
    const expected = selected
    saving = true
    paint()
    try {
      await store.locked(async () => {
        if (stopped) return
        const latest = store.read()
        if (latest.version !== expected.version) return adopt(latest)
        if (complete && latest.id !== null) {
          verifying = true
          const id = latest.id
          await workspace.complete(id)
          cleanQuestions(() => questions.remove(id))
        }
        if (stopped) return
        selected = store.write(null)
        open = false
      })
    } catch (error) {
      if (!stopped) workspace.notify(verifying ? errorMessage(error) + '。最新の状態を確認します' :
        '集中の選択を保存できませんでした')
    } finally {
      saving = false
      paint()
      // Re-read even when the response was lost. Never automatically replay a completion.
      if (verifying && !stopped) await sync.resume()
    }
  }

  const sync = createTabSync({
    refresh: workspace.refresh, now: Date.now,
    schedule(retry, delay) {
      const timer = setTimeout(retry, delay)
      return () => clearTimeout(timer)
    },
    measure(ms) {
      performance.clearMeasures('bittern-focus-sync-ms')
      performance.measure('bittern-focus-sync-ms', {end: performance.now(), duration: ms})
      if (ms > 1000) console.warn('bittern-focus-sync-ms', ms)
    },
  })
  function receive(event: StorageEvent) {
    if (event.key !== store.key && event.key !== null) return
    try {
      const latest = store.read()
      adopt(latest)
      void sync.receive(latest.savedAt || Date.now())
    } catch { failed() }
  }
  function resume() {
    if (!document.hidden && (verifying || (localSyncOnly && selected.id !== null))) void sync.resume()
  }
  window.addEventListener('storage', receive)
  window.addEventListener('online', resume)
  document.addEventListener('visibilitychange', resume)
  return {
    version, reconcile, choose, completed,
    back() { open = false; paint() },
    resume() { if (selected.id !== null) void choose(selected.id) },
    end,
    stop() {
      stopped = true
      sync.stop()
      window.removeEventListener('storage', receive)
      window.removeEventListener('online', resume)
      document.removeEventListener('visibilitychange', resume)
      workspace.dismissSwitch()
    },
  }
}
