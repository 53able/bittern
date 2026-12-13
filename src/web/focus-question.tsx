import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { focusStore } from './focus-store.js'
import { ActionButton, FieldSurface } from './glass-controls.js'
import { questionStore, type Question } from './question-store.js'
import type { Task } from './models.js'

const metric = 'bittern-focus-question-sync-ms'
const readError = '問いを読み込めませんでした。もう一度お試しください。'

export function FocusQuestion({userId, task, generation, busy}: {
  userId: number, task: Task, generation: string, busy: boolean
}) {
  const store = useMemo(() => questionStore(userId), [userId])
  const [saved, setSaved] = useState<Question>()
  const [draft, setDraft] = useState<string>()
  const [conflict, setConflict] = useState<{latest?: Question, text: string}>()
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const base = useRef('')
  const active = useRef(false)
  const observed = useRef<string | undefined>(undefined)
  const input = useRef<HTMLInputElement>(null)
  const editing = draft !== undefined
  const disabled = pending || busy

  useLayoutEffect(() => {
    active.current = true
    function refresh(measure = false) {
      try {
        const value = store.read().get(task.id)
        const changed = observed.current !== value?.version
        observed.current = value?.version
        setSaved(value)
        setError(previous => previous === readError ? '' : previous)
        if (measure && changed && value) {
          const duration = Math.max(0, Date.now() - value.savedAt)
          performance.clearMeasures(metric)
          performance.measure(metric, {end: performance.now(), duration})
          if (duration > 1000) console.warn(metric, duration)
        }
      } catch { setError(readError) }
    }
    function receive(event: StorageEvent) {
      if (event.key === store.key || event.key === null) refresh(true)
    }
    function resume() { if (!document.hidden) refresh() }
    refresh()
    window.addEventListener('storage', receive)
    window.addEventListener('pageshow', resume)
    window.addEventListener('online', resume)
    document.addEventListener('visibilitychange', resume)
    return () => {
      active.current = false
      window.removeEventListener('storage', receive)
      window.removeEventListener('pageshow', resume)
      window.removeEventListener('online', resume)
      document.removeEventListener('visibilitychange', resume)
    }
  }, [store, task.id])

  useLayoutEffect(() => {
    if (editing && !conflict) input.current?.focus()
  }, [editing, conflict])

  function edit() {
    base.current = saved?.version ?? ''
    setDraft(saved?.text ?? '')
    setError('')
  }
  function cancel() {
    setDraft(undefined)
    setConflict(undefined)
    setError('')
  }
  async function save(text: string, expected: string) {
    if (disabled) return
    setPending(true)
    try {
      const focus = focusStore(userId)
      await focus.locked(() => {
        if (!active.current) return
        const selected = focus.read()
        if (selected.id !== task.id || selected.version !== generation || task.done) {
          setError('集中するタスクが変わりました。最新の状態を確認してください。')
          return
        }
        const result = store.write(task.id, selected.completedAt, expected, text)
        observed.current = result.latest?.version
        setSaved(result.latest)
        if (result.conflict) {
          setConflict({latest: result.latest, text})
          setError('')
        } else cancel()
      })
    } catch { setError('問いを保存できませんでした。もう一度お試しください。') }
    finally { setPending(false) }
  }
  function submit() {
    if (draft === undefined) return
    const text = draft.trim()
    if (!text || [...text].length > 200 || /[\r\n\u2028\u2029]/.test(draft)) {
      setError('問いは1〜200文字の一行で入力してください。')
      return
    }
    void save(text, base.current)
  }

  return <div className="focus-question">
    {conflict ? <div id="questionConflict" role="group" aria-label="問いの変更を確認">
      <strong>別のタブで問いが変わりました</strong>
      <p>どちらを残しますか？</p>
      <div className="question-choices">
        <button id="questionMine" disabled={disabled} onClick={() => void save(conflict.text, conflict.latest?.version ?? '')}>
          <small>自分の入力</small>{conflict.text || '問いなし'}</button>
        <button id="questionLatest" disabled={disabled} onClick={() => {
          try {
            const current = store.read().get(task.id)
            observed.current = current?.version
            setSaved(current)
            if (current?.version !== conflict.latest?.version) setConflict({...conflict, latest: current})
            else cancel()
          } catch { setError(readError) }
        }}><small>別タブの最新版</small>{conflict.latest?.text || '問いなし'}</button>
      </div>
    </div> : editing ? <form onSubmit={event => { event.preventDefault(); submit() }}>
      <label htmlFor="questionInput">今回、何を明らかにしたいですか？</label>
      <FieldSurface>
        <input ref={input} id="questionInput" value={draft} disabled={disabled}
          onChange={e => { setDraft(e.target.value); setError('') }}
          onPaste={e => {
            if (/[\r\n\u2028\u2029]/.test(e.clipboardData.getData('text'))) {
              e.preventDefault()
              setError('問いは一行で入力してください。')
            }
          }}
          onKeyDown={e => {
            if (e.key === 'Enter' && (e.nativeEvent.isComposing || e.keyCode === 229)) e.preventDefault()
          }}/>
      </FieldSurface>
      <div className="question-actions">
        <small>{[...draft.trim()].length} / 200</small>
        <ActionButton type="button" id="questionCancel" disabled={disabled} onClick={cancel}>キャンセル</ActionButton>
        <ActionButton id="questionSave" className="primary" disabled={disabled}>保存</ActionButton>
      </div>
    </form> : saved?.text ? <div className="question-note">
      <small>今回の問い</small>
      <p id="questionText">{saved.text}</p>
      <div className="question-actions">
        <button id="questionEdit" disabled={disabled} onClick={edit}>編集</button>
        <button id="questionDelete" disabled={disabled} onClick={() => void save('', saved.version)}>消去</button>
      </div>
    </div> : <ActionButton id="questionAdd" disabled={disabled} onClick={edit}>問いを追加</ActionButton>}
    {error && <p role="alert" id="questionError">{error}</p>}
  </div>
}
