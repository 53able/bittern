import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { useStore } from 'zustand'
import { createRoot } from 'react-dom/client'
import { AccountSettings } from './account.js'
import { createApi, session } from './api.js'
import { SignInRestart, signIn, signOut as revokeSession, signUp, verifySecondFactor } from './auth-api.js'
import { errorMessage } from './errors.js'
import { Editor } from './editor.js'
import { FocusPanel, FocusSwitch, Resume } from './focus-view.js'
import { WorkspaceHeader } from './inbox.js'
import type { Bucket, Project, Task, TaskStatus, User } from './models.js'
import { Nav, TaskList, today, type PageKey, type ViewKind } from './task-list.js'
import { useBuckets, useWorkspace } from './workspace.js'

type Notify = (message: string) => void
type Edit =
  | {kind:'projects'|'tasks', item?: Task | Project}
  | {kind:'board'|'bucket'|'rename', bucket: Bucket | undefined}

function Brand() {
  return <div className="brand"><img src="/icon.svg" width="32" height="32" alt=""/>Bittern</div>
}

function Login({onLogin,notify}: {onLogin:(user:User)=>void,notify:Notify}) {
  const [register,setRegister] = useState(false)
  // After the password, an account with two-factor authentication asks for a code.
  const [secondFactor,setSecondFactor] = useState(false)
  const [backup,setBackup] = useState(false)
  const [busy,setBusy] = useState(!!session.token())
  const api = createApi(()=>session.end(),()=>{})
  async function loadUser() {
    try { onLogin(await api.user()) }
    catch (error) { session.end(); notify(errorMessage(error)); setBusy(false) }
  }
  useEffect(()=>{ if (session.token()) void loadUser() },[])
  function restart() { setSecondFactor(false); setBackup(false) }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    const form = new FormData(event.currentTarget)
    const username = String(form.get('username') ?? '')
    const password = String(form.get('password') ?? '')
    try {
      if (secondFactor) await verifySecondFactor(String(form.get('code') ?? '').trim(), backup)
      else if (register) await signUp({username,password,email:String(form.get('email') ?? '')})
      else if (await signIn({username,password}) === 'second-factor') {
        setSecondFactor(true)
        setBusy(false)
        return
      }
      await loadUser()
    } catch (error) {
      if (error instanceof SignInRestart) restart()
      notify(errorMessage(error))
      setBusy(false)
    }
  }
  const label = register ? '新規登録' : 'ログイン'
  return <section id="auth" hidden={busy && !!session.token()}>
    <div className="intro"><Brand/><h1>今日の仕事を、<br/>ひとつずつ。</h1><p>リストで集めて、カンバンで進める。</p></div>
    {secondFactor
      ? <form id="login" key="second-factor" onSubmit={submit}><h2>確認コード</h2>
        <label>{backup ? 'バックアップコード' : '認証アプリの6桁のコード'}
          <input id="code" name="code" required autoFocus autoComplete="one-time-code"
            inputMode={backup ? 'text' : 'numeric'} pattern={backup ? undefined : '[0-9]{6}'}/></label>
        <button className="primary" disabled={busy}>確認</button>
        <button type="button" id="use-backup" disabled={busy} onClick={()=>setBackup(!backup)}>
          {backup ? '認証アプリのコードを使う' : 'バックアップコードを使う'}</button>
        <button type="button" id="restart" disabled={busy} onClick={restart}>ログインに戻る</button>
      </form>
      : <form id="login" key="password" onSubmit={submit}><h2>{label}</h2>
        <label>ユーザー名<input name="username" required autoComplete="username"/></label>
        <label id="mail" hidden={!register}>メールアドレス<input name="email" type="email" disabled={!register} required={register} autoComplete="email"/></label>
        <label>パスワード<input name="password" type="password" required minLength={8} autoComplete={register?'new-password':'current-password'}/></label>
        <button className="primary" disabled={busy}>{label}</button>
        <button type="button" id="switch" disabled={busy} onClick={()=>setRegister(!register)}>{register?'ログインに戻る':'アカウントを作成'}</button>
      </form>}
  </section>
}

function Workspace({user,signOut,notify,notice}: {
  user:User,signOut:()=>void,notify:Notify,notice:string
}) {
  const {store,api,refresh,refreshTask,refreshInbox,focus,state,comparison,decide,showNext} =
    useWorkspace(user,signOut,notify)
  const data = useStore(store, snapshot=>snapshot.data)
  const {projects,tasks} = data
  const [page,setPage] = useState<PageKey>('all')
  const [view,setView] = useState<ViewKind>('list')
  const [search,setSearch] = useState('')
  const [completed,setCompleted] = useState(false)
  const [menu,setMenu] = useState(false)
  const [selectedBoard,setBoard] = useState<number>()
  const [edit,setEdit] = useState<Edit>()
  const [settings,setSettings] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const project = projects.find(p=>p.id===page)
  const current = typeof page==='number' && !project ? 'all' : page
  const destination = project || projects.find(p=>!p.is_archived && p.title==='Inbox') || projects.find(p=>!p.is_archived)
  const boards = project?.views.filter(v=>v.view_kind==='kanban') || []
  const board = boards.find(b=>b.id===selectedBoard) || boards[0]
  const buckets = useBuckets(api,project?.id,view==='board'?board?.id:undefined,data,notify)
  async function openTask(id: number) {
    const item = await refreshTask(id)
    if (item) setEdit({kind:'tasks',item})
  }
  useLayoutEffect(()=>{
    if (!edit) return
    const modal = dialog.current!
    modal.showModal()
    modal.querySelector<HTMLInputElement>('input[name=title]')?.focus()
  },[edit])
  function close() {
    dialog.current?.close()
    setEdit(undefined)
  }
  function navigate(key: PageKey) {
    setPage(key)
    setSearch('')
    setCompleted(false)
    setMenu(false)
  }
  async function quickAdd(title: string) {
    if (!destination) throw Error('プロジェクトが見つかりません')
    await api.createTask(destination.id,{
      title,is_favorite:current==='starred',due_date:current==='today'?today()+'T00:00:00.000Z':null,
    })
    setSearch('')
    await refresh()
  }
  async function change(id:number,fields:{done?:boolean,status?:TaskStatus,is_favorite?:boolean}) {
    const result = await api.updateTask(id,fields)
    const done = fields.done || fields.status==='done'
    if (done) await focus?.completed(id)
    await refresh()
    if (done) showNext(result)
  }
  async function move(id:number,key:string) {
    if (!board) {
      if (key==='todo'||key==='doing'||key==='done') await change(id,{status:key})
      return
    }
    if (!project) return
    const result = await api.board.move(project.id,board.id,Number(key),id)
    if (Number(key)===board.done_bucket_id && result.task) await focus?.completed(id)
    await refresh()
    if (Number(key)===board.done_bucket_id) showNext(result.task)
  }
  async function saveBoard(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!edit || !('bucket' in edit)) return
    const title = String(new FormData(event.currentTarget).get('title') || '').trim()
    try {
      if (!title) throw Error('名前を入力してください')
      if (!project) throw Error('プロジェクトが見つかりません')
      if (edit.kind==='board') {
        const result = await api.board.createView(project.id,title)
        setBoard(result.id)
      } else if (!board) throw Error('ボードが見つかりません')
      else if (edit.kind==='rename') {
        const bucket = edit.bucket
        if (!bucket) throw Error('列が見つかりません')
        await api.board.renameBucket(project.id,board.id,bucket,title)
      } else await api.board.createBucket(project.id,board.id,title)
      close()
      await refresh()
    } catch (error) { notify(errorMessage(error)) }
  }
  async function logout() {
    try { await revokeSession() }
    catch (error) { notify(errorMessage(error)) }
    finally { signOut() }
  }
  const alert = <div id="notice" role="alert" hidden={!notice}>{notice}</div>
  return <>
    <div id="workspace" className={[menu?'open':'',state.open?'is-focusing':''].join(' ')}>
      <aside><Brand/>
        <Nav projects={projects} current={current} onNavigate={navigate} onNewProject={()=>setEdit({kind:'projects'})}/>
        <footer><span id="account">{user.username}</span>
          <button id="account-settings" onClick={()=>{ setMenu(false); setSettings(true) }}>アカウント設定</button>
          <button id="logout" onClick={logout}>ログアウト</button></footer>
      </aside>
      <main>
        <WorkspaceHeader {...{api,store,refreshInbox,notify,openTask}}>
          <button id="menu" aria-label="メニュー" onClick={()=>setMenu(!menu)}>☰</button>
          <small id="crumb">{project ? projects.find(p=>p.id===project.parent_project_id)?.title||'プロジェクト' : 'マイワークスペース'}</small>
          <input id="search" type="search" placeholder="タスクを検索" aria-label="タスクを検索" value={search} onInput={e=>setSearch(e.currentTarget.value)}/>
        </WorkspaceHeader>
        <FocusPanel userId={user.id} state={state} back={()=>focus?.back()} end={complete=>void focus?.end(complete)}/>
        <TaskList {...{projects,tasks,current,view,project,board,buckets,destination,search,completed,notify}}
          focusEnabled={!!focus} hidden={state.open} focusResume={<Resume state={state} resume={()=>focus?.resume()}/>}
          onView={setView} onCompleted={setCompleted} onQuickAdd={quickAdd}
          onSettings={()=>setEdit({kind:'projects',item:project})} onCreate={()=>setEdit({kind:'tasks'})}
          onTask={item=>setEdit({kind:'tasks',item})} onCheck={(task,done)=>change(task.id,{done})}
          onStar={task=>change(task.id,{is_favorite:!task.is_favorite})} onFocus={id=>focus?.choose(id)}
          onBoard={setBoard} onBoardEdit={(kind,bucket)=>setEdit({kind,bucket})} onMove={move}/>
      </main>
    </div>
    <dialog ref={dialog} onCancel={close}>
      {edit && ('bucket' in edit ?
        <form id="editor" onSubmit={saveBoard}>
          <h2>{edit.kind==='board'?'ボードを追加':edit.kind==='rename'?'列名を編集':'列を追加'}</h2>
          <label>{edit.kind==='board'?'ボード名':'列名'}<input name="title" required maxLength={250} defaultValue={edit.bucket?.title}/></label>
          <div className="actions"><button type="button" data-close="" onClick={close}>キャンセル</button><button className="primary">保存</button></div>
        </form> :
        <Editor {...edit} {...{projects,destination,tasks,api,refresh,notify,close}} projectCreated={navigate}/>)}
      {edit && alert}
    </dialog>
    <AccountSettings open={settings} onClose={()=>setSettings(false)} onExpired={signOut} notify={notify}>{settings && alert}</AccountSettings>
    {comparison && <FocusSwitch comparison={comparison} onDecision={decide}/>}
    {!edit && !settings && alert}
  </>
}

function App() {
  const [user,setUser] = useState<User>()
  const [notice,setNotice] = useState('')
  const timer = useRef<number>(undefined)
  const notify = useCallback((message:string)=>{
    setNotice(message)
    clearTimeout(timer.current)
    timer.current = window.setTimeout(()=>setNotice(''),4000)
  },[])
  const signOut = useCallback(()=>{
    session.end()
    setUser(undefined)
    setNotice('')
  },[])
  return user ? <Workspace key={user.id} {...{user,signOut,notify,notice}}/> :
    <><Login onLogin={setUser} notify={notify}/><div id="notice" role="alert" hidden={!notice}>{notice}</div></>
}

createRoot(document.getElementById('root')!).render(<App/>)
