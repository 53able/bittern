import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createApi, session, type ApiClient } from './api.js'
import { subscribeToChanges } from './browser-sync.js'
import { errorMessage } from './errors.js'
import { startFocus, type FocusState } from './focus.js'
import type { Comparison } from './focus-view.js'
import type { Bucket, Task, User, WorkspaceData } from './models.js'
import { date, repeatText } from './task-list.js'
import { createWorkspaceStore } from './workspace-store.js'

export function useWorkspace(user: User, signOut: () => void, notify: (message: string) => void) {
  const [store] = useState(createWorkspaceStore)
  const latestRead = useRef<Promise<void>>(undefined)
  const inboxRevision = useRef(0)
  const sync = useRef<ReturnType<typeof subscribeToChanges>>(undefined)
  const focus = useRef<ReturnType<typeof startFocus>>(undefined)
  const [state, setState] = useState<FocusState>({open:false,busy:false})
  const [comparison, setComparison] = useState<Comparison>()
  const pending = useRef<Comparison>(undefined)
  const api = useMemo(()=>createApi(signOut,()=>sync.current?.announceSave()),[signOut])
  const decide = useCallback((answer: boolean)=>{
    pending.current?.resolve(answer)
    pending.current = undefined
    setComparison(undefined)
  },[])
  const showNext = useCallback((task?: Task | null)=>{
    if (task && !task.done && repeatText(task)) {
      notify(task.due_date ? '次の期限は '+date(task.due_date)+' です' : '次回の予定に更新しました')
    }
  },[notify])
  const refreshInbox = useCallback(async()=>{
    const id = ++inboxRevision.current
    const items = await api.notifications()
    if (id === inboxRevision.current) store.getState().replaceNotices(items)
  },[api,store])
  const load = useCallback(async(isCurrent: () => boolean)=>{
    const version = focus.current?.version()
    const [projects,tasks] = await Promise.all([
      api.projects(),api.tasks(),
    ])
    if (!isCurrent()) return
    const candidate = {projects,tasks}
    // Recheck the generation inside the focus lock, before changing a selection.
    if (version !== undefined) {
      await focus.current?.reconcile(version,()=>isCurrent() ? candidate : undefined)
    }
    if (!isCurrent()) return
    store.getState().publish(candidate)
    await refreshInbox()
  },[api,refreshInbox,store])
  const refresh = useCallback(()=>{
    // Each load checks its identity only after awaiting the server.
    const request = load(()=>latestRead.current===request)
    latestRead.current = request
    return request
  },[load])
  async function refreshTask(id: number) {
    // A superseded read finishes without publishing. Follow its successor
    // before opening an editor, including when the newer response arrived first.
    let request: Promise<void> | undefined = refresh()
    while (request) {
      try { await request }
      catch (error) { if (request===latestRead.current) throw error }
      if (request===latestRead.current) return store.getState().data.tasks.find(task=>task.id===id)
      request = latestRead.current
    }
  }
  useEffect(()=>{
    sync.current = subscribeToChanges(user.id, refresh)
    focus.current = startFocus(user.id,{
      data:()=>store.getState().data, refresh, notify,
      render:setState, dismissSwitch:()=>decide(false),
      confirmSwitch:(current,candidate)=>new Promise(resolve=>{
        pending.current = {current:current.title,candidate:candidate.title,resolve}
        setComparison(pending.current)
      }),
      async complete(id) {
        showNext(await api.updateTask(id,{done:true}))
      },
    })
    let active = true
    // A 401 already signed out (createApi). Other failures keep the session: reloading tries again.
    void refresh().catch(error=>{
      if (!active) return
      notify(session.token() ? '読み込めませんでした。再読み込みしてください（' + errorMessage(error) + '）' : errorMessage(error))
    })
    return ()=>{
      active = false
      latestRead.current = undefined
      inboxRevision.current++
      sync.current?.unsubscribe()
      focus.current?.stop()
    }
  },[user.id,api,refresh,notify,showNext,decide,signOut,store])
  return {store,api,refresh,refreshTask,refreshInbox,focus:focus.current,state,comparison,decide,showNext}
}

export function useBuckets(api: ApiClient, projectId: number | undefined, viewId: number | undefined, data: WorkspaceData, notify: (message:string)=>void) {
  const [result,setResult] = useState<{projectId:number,viewId:number,rows:Bucket[]}>()
  useEffect(()=>{
    if (!projectId || !viewId) { setResult(undefined); return }
    let active = true
    async function load(projectId:number,viewId:number) {
      const {items:rows} = await api.board.buckets(projectId,viewId,1)
      const pages = Math.ceil(Math.max(0,...rows.map(row=>row.count))/50)
      for (let page=2; active && page<=pages; page++) {
        const next = await api.board.buckets(projectId,viewId,page)
        for (const row of next.items) {
          const first = rows.find(r=>r.id===row.id)
          if (first && row.tasks) first.tasks = [...(first.tasks||[]),...row.tasks]
        }
      }
      if (active) setResult({projectId,viewId,rows})
    }
    void load(projectId,viewId).catch(error=>{ if (active) notify(errorMessage(error)) })
    return ()=>{ active = false }
  },[api,projectId,viewId,data,notify])
  return result && result.projectId===projectId && result.viewId===viewId ? result.rows : []
}
