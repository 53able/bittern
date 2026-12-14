import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { useStore } from 'zustand'
import { createRoot } from 'react-dom/client'
import { AccountSettings } from './account.js'
import { createApi, session } from './api.js'
import { SignInRestart, signIn, signOut as revokeSession, signUp, verifySecondFactor } from './auth-api.js'
import { errorMessage } from './errors.js'
import { Editor } from './editor.js'
import { FocusPanel, FocusSwitch, Resume } from './focus-view.js'
import { WorkspaceHeader } from './inbox.js'
import { ActionButton, FieldSurface, GlassReady, useGlassAfterPaint } from './glass-controls.js'
import { GlassTabs } from './liquid-glass/glass-tabs.js'
import type { Bucket, Project, Task, TaskStatus, User } from './models.js'
import { Nav, TaskList, today, views, type PageKey, type ViewKind } from './task-list.js'
import { useBuckets, useWorkspace } from './workspace.js'

type Notify = (message: string) => void
type Edit =
  | {kind:'projects'|'tasks', item?: Task | Project}
  | {kind:'board'|'bucket'|'rename', bucket: Bucket | undefined}

const viewOptions = (Object.keys(views) as ViewKind[]).map(value => ({value,label:views[value]}))

function Brand() {
  return <div className="brand"><img src="/icon.svg" width="32" height="32" alt=""/>Bittern</div>
}

function Login({onLogin,notify}: {onLogin:(user:User)=>void,notify:Notify}) {
  const [register,setRegister] = useState(false)
  // After the password, an account with two-factor authentication asks for a code.
  const [secondFactor,setSecondFactor] = useState(false)
  const [backup,setBackup] = useState(false)
  const [busy,setBusy] = useState(!!session.token())
  const animateGlass = useGlassAfterPaint(!busy || !session.token())
  const api = createApi(()=>session.end(),()=>{})
  async function loadUser() {
    try { onLogin(await api.user()) }
    // A 401 already ended the session (createApi). Other failures, such as the network or a 5xx,
    // say nothing about the token, so it stays and reloading the tab tries it again.
    catch (error) { notify(errorMessage(error)); setBusy(false) }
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
  return <GlassReady.Provider value={animateGlass}><section id="auth" hidden={busy && !!session.token()}>
    <div className="intro"><Brand/><h1>今日の仕事を、<br/>ひとつずつ。</h1><p>リストで集めて、カンバンで進める。</p></div>
    {secondFactor
      ? <form id="login" key="second-factor" onSubmit={submit}><h2>確認コード</h2>
        <label>{backup ? 'バックアップコード' : '認証アプリの6桁のコード'}
          <FieldSurface><input id="code" name="code" required autoFocus autoComplete="one-time-code"
            inputMode={backup ? 'text' : 'numeric'} pattern={backup ? undefined : '[0-9]{6}'}/></FieldSurface></label>
        <ActionButton className="primary" disabled={busy}>確認</ActionButton>
        <ActionButton type="button" id="use-backup" disabled={busy} onClick={()=>setBackup(!backup)}>
          {backup ? '認証アプリのコードを使う' : 'バックアップコードを使う'}</ActionButton>
        <ActionButton type="button" id="restart" disabled={busy} onClick={restart}>ログインに戻る</ActionButton>
      </form>
      : <form id="login" key="password" onSubmit={submit}><h2>{label}</h2>
        <label>ユーザー名<FieldSurface><input name="username" required autoComplete="username"/></FieldSurface></label>
        <label id="mail" hidden={!register}>メールアドレス<FieldSurface><input name="email" type="email" disabled={!register} required={register} autoComplete="email"/></FieldSurface></label>
        <label>パスワード<FieldSurface><input name="password" type="password" required minLength={8} autoComplete={register?'new-password':'current-password'}/></FieldSurface></label>
        <ActionButton className="primary" disabled={busy}>{label}</ActionButton>
        <ActionButton type="button" id="switch" disabled={busy} onClick={()=>setRegister(!register)}>{register?'ログインに戻る':'アカウントを作成'}</ActionButton>
      </form>}
  </section></GlassReady.Provider>
}

function Workspace({user,signOut,notify,notice,warn}: {
  user:User,signOut:()=>void,notify:Notify,notice:string,warn:Notify
}) {
  const {store,api,refresh,refreshTask,refreshInbox,focus,state,comparison,decide,showNext} =
    useWorkspace(user,signOut,notify)
  const data = useStore(store, snapshot=>snapshot.data)
  const initialData = useRef(data)
  const animateGlass = useGlassAfterPaint(data !== initialData.current)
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
  const editorHeadingId = useId()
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
    const revocation = revokeSession()
    signOut()
    try { await revocation }
    // The only sign that a session is still open on the server, so it stays until dismissed.
    catch { warn(signOutWarning) }
  }
  const alert = <div id="notice" role="alert" hidden={!notice}>{notice}</div>
  return <GlassReady.Provider value={animateGlass}>
    <div id="workspace" className={[menu?'open':'',state.open?'is-focusing':''].join(' ')}>
      <aside><Brand/>
        <Nav projects={projects} current={current} onNavigate={navigate} onNewProject={()=>setEdit({kind:'projects'})} ActionButton={ActionButton}/>
        <footer><span id="account">{user.username}</span>
          <ActionButton id="account-settings" onClick={()=>{ setMenu(false); setSettings(true) }}>アカウント設定</ActionButton>
          <ActionButton id="logout" onClick={()=>void logout()}>ログアウト</ActionButton></footer>
      </aside>
      <main>
        <WorkspaceHeader {...{api,store,refreshInbox,notify,openTask}}>
          <ActionButton id="menu" aria-label="メニュー" onClick={()=>setMenu(!menu)}>☰</ActionButton>
          <small id="crumb">{project ? projects.find(p=>p.id===project.parent_project_id)?.title||'プロジェクト' : 'マイワークスペース'}</small>
          <FieldSurface className="search-field"><input id="search" type="search" placeholder="タスクを検索"
            aria-label="タスクを検索" value={search} onInput={e=>setSearch(e.currentTarget.value)}/></FieldSurface>
        </WorkspaceHeader>
        <FocusPanel userId={user.id} state={state} back={()=>focus?.back()} end={complete=>void focus?.end(complete)}/>
        <TaskList {...{projects,tasks,current,view,project,board,buckets,destination,search,completed,notify}}
          ActionButton={ActionButton} FieldSurface={FieldSurface}
          focusEnabled={!!focus} hidden={state.open} focusResume={<Resume state={state} resume={()=>focus?.resume()}/>}
          viewControl={<GlassTabs aria-label="表示形式" options={viewOptions} value={view} onValueChange={setView}
            highlightClassName="view-highlight" animate={animateGlass}/>}
          createControl={<ActionButton id="create" type="button" className="primary"
            onClick={()=>setEdit({kind:'tasks'})}>＋ タスクを追加</ActionButton>}
          onCompleted={setCompleted} onQuickAdd={quickAdd}
          onSettings={()=>setEdit({kind:'projects',item:project})}
          onTask={item=>setEdit({kind:'tasks',item})} onCheck={(task,done)=>change(task.id,{done})}
          onStar={task=>change(task.id,{is_favorite:!task.is_favorite})} onFocus={id=>focus?.choose(id)}
          onBoard={setBoard} onBoardEdit={(kind,bucket)=>setEdit({kind,bucket})} onMove={move}/>
      </main>
    </div>
    <dialog ref={dialog} aria-labelledby={editorHeadingId} onCancel={close}>
      {edit && ('bucket' in edit ?
        <form id="editor" onSubmit={saveBoard}>
          <h2 id={editorHeadingId}>{edit.kind==='board'?'ボードを追加':edit.kind==='rename'?'列名を編集':'列を追加'}</h2>
          <label>{edit.kind==='board'?'ボード名':'列名'}<FieldSurface>
            <input name="title" required maxLength={250} defaultValue={edit.bucket?.title}/>
          </FieldSurface></label>
          <div className="actions"><ActionButton type="button" data-close="" onClick={close}>キャンセル</ActionButton><ActionButton className="primary">保存</ActionButton></div>
        </form> :
        <Editor {...edit} {...{projects,destination,tasks,api,refresh,notify,close}} headingId={editorHeadingId} projectCreated={navigate}/>)}
      {edit && alert}
    </dialog>
    <AccountSettings open={settings} onClose={()=>setSettings(false)} onExpired={signOut} notify={notify}>{settings && alert}</AccountSettings>
    {comparison && <FocusSwitch comparison={comparison} onDecision={decide}/>}
    {!edit && !settings && alert}
  </GlassReady.Provider>
}

const staleWarning = '新しいタブに引き継ぐログイン情報を更新できませんでした。新しいタブが前のアカウントで開くことがあります。' +
  'ブラウザの設定で、このサイトのデータを削除してください。'

const signOutWarning = 'この画面からはログアウトしましたが、サーバーでセッションを終了できませんでした。' +
  '次にログインしたら「アカウント設定」の「ログイン中の端末」で、残ったセッションをログアウトしてください。'

function App() {
  const [user,setUser] = useState<User>()
  const [notice,setNotice] = useState('')
  const timer = useRef<number>(undefined)
  const notify = useCallback((message:string)=>{
    setNotice(message)
    clearTimeout(timer.current)
    timer.current = window.setTimeout(()=>setNotice(''),4000)
  },[])
  // Unlike notices, warnings stay across sign-in until the user closes them. A later one never hides an earlier one.
  const [warnings,setWarnings] = useState<string[]>([])
  const warn = useCallback((message:string)=>setWarnings(list=>list.includes(message) ? list : [...list,message]),[])
  useEffect(()=>session.watch(()=>warn(staleWarning)),[warn])
  const signOut = useCallback(()=>{
    session.end()
    setUser(undefined)
    setNotice('')
  },[])
  const banner = warnings.length > 0 && <div id="sign-out-warning" role="alert">{warnings.map(message=><p key={message}>{message}</p>)}
    <button type="button" id="dismiss-warning" onClick={()=>setWarnings([])}>閉じる</button></div>
  // The warning sits above the page in normal flow, so it never covers a control.
  return <>{banner}{user ? <Workspace key={user.id} {...{user,signOut,notify,notice}} warn={warn}/> :
    <><Login onLogin={setUser} notify={notify}/><div id="notice" role="alert" hidden={!notice}>{notice}</div></>}</>
}

session.restore()
createRoot(document.getElementById('root')!).render(<App/>)
