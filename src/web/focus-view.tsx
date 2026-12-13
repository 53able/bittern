import { useLayoutEffect, useRef } from 'react'
import type { FocusState } from './focus.js'
import type { ApiClient } from './api.js'
import { FocusClues } from './focus-clues.js'
import { FocusQuestion } from './focus-question.js'
import { date } from './task-list.js'

export function FocusPanel({state, back, end, userId, api}: {
  userId: number
  api: ApiClient
  state: FocusState
  back: () => void
  end: (complete: boolean) => void
}) {
  const {open, busy, task, project} = state
  const panel = useRef<HTMLElement>(null)
  const title = useRef<HTMLHeadingElement>(null)
  const wasOpen = useRef(false)
  useLayoutEffect(() => {
    const previous = wasOpen.current
    wasOpen.current = open
    if (document.querySelector('dialog[open]')) return
    if (open && !previous) title.current?.focus()
    if (!open && previous && (panel.current?.contains(document.activeElement) || document.activeElement === document.body)) {
      document.getElementById(task && !busy ? 'focusResume' : 'title')?.focus()
    }
  }, [open, busy, task])
  const deadline = open ? date(task?.due_date) : ''
  return <section id="focusPanel" ref={panel} className="focus-panel" aria-labelledby="focusTitle" hidden={!open}>
    <div className="focus-top">
      <button type="button" id="focusBack" onClick={back}><span aria-hidden="true">← </span>一覧に戻る</button>
      <button type="button" id="focusClear" disabled={busy} onClick={()=>end(false)}>集中を解除</button>
    </div>
    <div className="focus-card">
      <div className="focus-landscape" aria-hidden="true">
        <span className="focus-ridge"/><span className="focus-meadow"/>
        <span className="focus-stem focus-stem-left"/><span className="focus-stem focus-stem-right"/>
      </div>
      <div className="focus-task">
        <p className="focus-context"><span>集中モード</span> <span id="focusProject" hidden={!open || !project}>{open && project?.title}</span></p>
        <h1 ref={title} id="focusTitle" tabIndex={-1}>{open && task?.title}</h1>
        {open && task && state.generation && new URLSearchParams(location.search).get('questions') !== 'off' &&
          <FocusQuestion key={userId + ':' + state.generation} userId={userId} task={task}
            generation={state.generation} busy={busy}/>}
        {open && task && state.generation && new URLSearchParams(location.search).get('clues') !== 'off' &&
          <FocusClues key={'clues:' + userId + ':' + state.generation} api={api} task={task}/>}
        <p id="focusDue" className="focus-due" hidden={!deadline}>期限 <time dateTime={deadline}>{deadline}</time></p>
        <button type="button" id="focusDone" className="primary" disabled={busy} onClick={()=>end(true)}>{busy?'確認中…':'完了する'}</button>
      </div>
    </div>
  </section>
}

export function Resume({state, resume}: {state: FocusState, resume: () => void}) {
  return <div id="focusResumeStrip" className="focus-resume" hidden={state.open || !state.task}>
    <div><small>集中しているタスク</small><p id="focusResumeTitle">{state.task?.title}</p></div>
    <button type="button" id="focusResume" disabled={state.busy} onClick={resume}>集中に戻る <span aria-hidden="true">→</span></button>
  </div>
}

export interface Comparison {
  current: string
  candidate: string
  resolve: (confirmed: boolean) => void
}

export function FocusSwitch({comparison, onDecision}: {comparison: Comparison, onDecision: (confirmed: boolean) => void}) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const dialog = ref.current!
    dialog.returnValue = ''
    dialog.showModal()
    dialog.querySelector('button')?.focus()
  }, [comparison])
  return <dialog ref={ref} id="focusSwitch" aria-labelledby="focusSwitchTitle"
    onClose={event=>onDecision(event.currentTarget.returnValue==='switch')}>
    <form method="dialog">
      <h2 id="focusSwitchTitle">集中するタスクを切り替えますか？</h2>
      <dl className="focus-comparison">
        <div><dt>今の一件</dt><dd id="focusCurrentTitle">{comparison.current}</dd></div>
        <div><dt>次の候補</dt><dd id="focusCandidateTitle">{comparison.candidate}</dd></div>
      </dl>
      <p>今の一件は未完了のまま一覧に残ります。</p>
      <div className="focus-switch-actions">
        <button id="focusSwitchCancel" value="cancel">キャンセル</button>
        <button id="focusSwitchConfirm" className="primary" value="switch">切り替える</button>
      </div>
    </form>
  </dialog>
}
