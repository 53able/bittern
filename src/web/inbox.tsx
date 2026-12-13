import { useEffect, useState, type ReactNode } from 'react'
import { useStore } from 'zustand'
import type { WorkspaceStore } from './workspace-store.js'
import type { ApiClient } from './api.js'
import { errorMessage } from './errors.js'
import { ActionButton } from './glass-controls.js'
import type { Notification } from './models.js'

const unread = (n: Notification)=>!n.read_at || n.read_at.startsWith('0001-')

export function WorkspaceHeader({api, store, refreshInbox, notify, openTask, children}: {
  api: ApiClient
  store: WorkspaceStore
  children: ReactNode
  refreshInbox: () => Promise<void>
  notify: (message:string)=>void
  openTask: (id:number)=>Promise<void>
}) {
  const notices = useStore(store, snapshot=>snapshot.notices)
  const [open,setOpen] = useState(false)
  const count = notices.filter(unread).length
  useEffect(()=>{
    function dismiss(event: MouseEvent) {
      if (!(event.target instanceof Element && event.target.closest('#inbox,#bell'))) setOpen(false)
    }
    function escape(event: KeyboardEvent) { if (event.key==='Escape') setOpen(false) }
    function poll() {
      if (!document.hidden && !open) void refreshInbox().catch(error=>notify(errorMessage(error)))
    }
    const timer = setInterval(poll,30000)
    document.addEventListener('visibilitychange',poll)
    document.addEventListener('click',dismiss)
    document.addEventListener('keydown',escape)
    return ()=>{
      clearInterval(timer)
      document.removeEventListener('visibilitychange',poll)
      document.removeEventListener('click',dismiss)
      document.removeEventListener('keydown',escape)
    }
  },[open,notify,refreshInbox])
  const run = (action:()=>Promise<void>)=>void action().catch(error=>notify(errorMessage(error)))
  async function update(n: Notification, show: boolean) {
    if (!show || unread(n)) await api.client.notifications[':id{[0-9]+}'].$put({
      param:{id:String(n.id)},json:{read:show||unread(n)},
    })
    if (show) {
      setOpen(false)
      await openTask(n.notification.task.id)
    } else await refreshInbox()
  }
  const bell = <ActionButton id="bell" aria-controls="inbox" aria-expanded={open} aria-live="polite"
    className={count?'has-unread':''} onClick={()=>{setOpen(!open); if (!open) run(refreshInbox)}}>
    {count?'通知 '+count:'通知'}
  </ActionButton>
  const inbox = <section id="inbox" hidden={!open} aria-label="リマインダー通知">
    <div className="heading"><h2>通知</h2>
      <ActionButton id="readAll" disabled={!count} onClick={()=>run(async()=>{
        await api.client.notifications.$post()
        await refreshInbox()
      })}>すべて既読</ActionButton>
      <ActionButton aria-label="通知を閉じる" id="dismissInbox" onClick={()=>setOpen(false)}>×</ActionButton>
    </div>
    <div id="alerts">{notices.length ? notices.map(n=>
      <div key={n.id} className={unread(n)?'alert-row unread':'alert-row'}>
        <button data-alert={n.id} onClick={()=>run(()=>update(n,true))}>{n.notification.task.title}
          <small>{new Date(n.created).toLocaleString('ja-JP')}</small>
        </button>
        <button data-read={n.id} onClick={()=>run(()=>update(n,false))}>{unread(n)?'既読にする':'未読に戻す'}</button>
      </div>) : <p>通知はまだありません</p>}</div>
  </section>
  return <><header>{children}{bell}</header>{inbox}</>
}
