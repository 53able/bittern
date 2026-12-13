import { Fragment, useState } from 'react'
import type { ComponentProps, ComponentType, CSSProperties, FormEvent, ReactNode } from 'react'
import type { Bucket, Project, ProjectView, Task } from './models.js'

export const statuses = {todo:'未着手', doing:'進行中', done:'完了'}
const groups = {all:'すべてのタスク', repeating:'繰り返し', today:'今日まで', starred:'お気に入り', archived:'アーカイブ'}
export const views = {list:'リスト', board:'カンバン', table:'テーブル', gantt:'ガント'}
export const date = (iso?: string | null) => iso?.slice(0,10) || ''
export const today = () => new Date(Date.now()-new Date().getTimezoneOffset()*60000).toISOString().slice(0,10)

type Group = keyof typeof groups
export type PageKey = Group | number
export type ViewKind = keyof typeof views

export function repeatText(t: Task){
  if(t.repeat_mode===1)return '毎月'
  const n=t.repeat_after
  if(!n)return ''
  const [unit,name]=([[604800,'週'],[86400,'日'],[3600,'時間'],[60,'分'],[1,'秒']] as const).find(([unit])=>n%unit===0) ?? [1,'秒']
  const interval=n===unit?'毎'+name:(n/unit)+name+'ごと'
  return t.repeat_mode===2?'完了から'+n/unit+name:interval
}
function tagsFor(t: Task, projectTitle?: string) {
  return [repeatText(t),t.reminders?.length ? '通知 '+t.reminders.length : '',projectTitle,
    t.priority ? 'P'+t.priority : '',...(t.tags||[]),...(t.labels||[]).map(l=>l.title)]
    .filter((value): value is string => Boolean(value))
}

export function listRow(t: Task, project: Project | undefined, current: PageKey, enabled: boolean) {
  const due = date(t.due_date)
  return {
    id:t.id, title:t.title, done:t.done, favorite:!!t.is_favorite,
    tags:tagsFor(t,typeof current==='number' ? undefined : project?.title),
    due, late:!!due && due<today() && !t.done,
    canFocus:enabled && !t.done && (current==='all'||typeof current==='number') && project?.is_archived===false,
  }
}

type ListRow = ReturnType<typeof listRow>
interface Controls {
  ActionButton: ComponentType<ComponentProps<'button'>>
  FieldSurface: ComponentType<{children: ReactNode}>
}

interface NavProps {
  projects: Project[]
  current: PageKey
  onNavigate: (page: PageKey) => void
  onNewProject: () => void
  ActionButton: Controls['ActionButton']
}

export function Nav({ projects, current, onNavigate, onNewProject, ActionButton }: NavProps) {
  const button = (page: PageKey, title: string) =>
    <button key={page} data-page={page} className={current === page ? 'active' : ''}
      onClick={() => onNavigate(page)}>{title}</button>
  const branch = (parent: number, depth: number): ReactNode => projects
    .filter(project => (project.parent_project_id || 0) === parent)
    .map(project => {
      const prefix = project.is_favorite ? '★ ' : '▱ '
      const title = '　'.repeat(depth) + prefix + project.title + (project.is_archived ? ' (保管)' : '')
      return <Fragment key={project.id}>{button(project.id, title)}{branch(project.id, depth + 1)}</Fragment>
    })

  return <nav id="nav">
    {(Object.keys(groups) as Group[]).map(key => button(key, groups[key]))}
    <h3>プロジェクト</h3>
    {branch(0, 0)}
    <ActionButton id="newProject" onClick={onNewProject}>＋ プロジェクトを追加</ActionButton>
  </nav>
}

type Action = void | Promise<void>
type BoardEdit = 'board' | 'bucket' | 'rename'
type Sort = 'id' | 'due' | 'priority'

interface ListActions {
  onTask: (task: Task) => Action
  onCheck: (task: Task, done: boolean) => Action
  onStar: (task: Task) => Action
  onFocus: (id: number) => Action
  onBoard: (id: number) => Action
  onBoardEdit: (kind: BoardEdit, bucket?: Bucket) => Action
  onMove: (id: number, key: string) => Action
}

interface TaskListProps extends ListActions, Controls {
  projects: Project[]
  tasks: Task[]
  current: PageKey
  view: ViewKind
  project?: Project
  board?: ProjectView
  buckets: Bucket[]
  destination?: Project
  focusEnabled?: boolean
  focusResume?: ReactNode
  hidden?: boolean
  search: string
  completed: boolean
  viewControl: ReactNode
  createControl: ReactNode
  onCompleted: (completed: boolean) => void
  onSettings: () => Action
  onQuickAdd: (title: string) => Promise<void>
  notify: (message: string) => void
}

function matchingTasks(tasks: Task[], projects: Map<number, Project>, page: PageKey, search: string) {
  const query = search.trim().toLowerCase()
  return tasks.filter(task => {
    if (typeof page === 'number' ? task.project_id !== page :
      Boolean(projects.get(task.project_id)?.is_archived) !== (page === 'archived')) return false
    if (page === 'repeating' && !repeatText(task)) return false
    if (page === 'today' && (!task.due_date || date(task.due_date) > today())) return false
    if (page === 'starred' && !task.is_favorite) return false
    const text = [task.title, task.description, ...(task.tags || []), ...(task.labels || []).map(label => label.title)]
    return text.join(' ').toLowerCase().includes(query)
  })
}

function bySort(sort: Sort, a: Task, b: Task) {
  if (sort === 'priority') return b.priority - a.priority
  if (sort === 'due') return (a.due_date || 'z').localeCompare(b.due_date || 'z')
  return a.id - b.id
}

export function TaskList(props: TaskListProps) {
  const { projects, tasks, current, view, project, destination, search, completed, hidden, focusResume } = props
  const { ActionButton, FieldSurface } = props
  const [sort, setSort] = useState<Sort>('id')
  const [quickTitle, setQuickTitle] = useState('')
  const [adding, setAdding] = useState(false)
  const byId = new Map(projects.map(item => [item.id, item]))
  const items = matchingTasks(tasks, byId, current, search)
  const visible = items.filter(task => !task.done || completed || view === 'board').sort((a, b) => bySort(sort, a, b))
  const title = project?.title || (typeof current === 'string' ? groups[current] : '')
  const canAdd = Boolean(destination) && current !== 'archived' && !project?.is_archived
  const row = (task: Task) => listRow(task, byId.get(task.project_id), current, Boolean(props.focusEnabled))

  async function run(action: () => Action) {
    try {
      await action()
    } catch (error) {
      props.notify(error instanceof Error ? error.message : String(error))
    }
  }

  function quickAdd(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const submitted = quickTitle
    const value = submitted.trim()
    if (!canAdd || !value || adding) return
    setAdding(true)
    void run(async () => {
      try {
        await props.onQuickAdd(value)
        setQuickTitle(draft => draft === submitted ? '' : draft)
      } finally {
        setAdding(false)
      }
    })
  }

  const edit = (task: Task) => run(() => props.onTask(task))
  const check = (task: Task, done: boolean) => run(() => props.onCheck(task, done))
  const star = (task: Task) => run(() => props.onStar(task))
  let results: ReactNode
  if (view === 'board') {
    results = <Board {...{ActionButton,FieldSurface}} project={project} board={props.board} buckets={props.buckets} tasks={visible} row={row}
      onTask={edit} onStar={star} onBoard={id => run(() => props.onBoard(id))}
      onBoardEdit={(kind, bucket) => run(() => props.onBoardEdit(kind, bucket))}
      onMove={(id, key) => run(() => props.onMove(id, key))} />
  } else if (view === 'list') {
    results = <div data-react-list="">
      {visible.length === 0 ? <Empty /> : visible.map(task => <TaskRow key={task.id}
        row={row(task)} onTask={() => edit(task)} onCheck={done => check(task, done)}
        onStar={() => star(task)} onFocus={() => run(() => props.onFocus(task.id))} />)}
    </div>
  } else if (visible.length === 0) {
    results = <Empty />
  } else if (view === 'table') {
    results = <TaskTable tasks={visible} row={row} onTask={edit} onCheck={check} />
  } else {
    results = <Timeline tasks={visible} onTask={edit} />
  }

  return <section id="taskList" className="content" hidden={hidden}>
    <div className="heading">
      <h1 id="title" tabIndex={-1}>{title}</h1>
      <ActionButton id="settings" hidden={!project} onClick={() => run(props.onSettings)}>設定</ActionButton>
      {canAdd && props.createControl}
    </div>
    <p id="summary">{items.filter(task => !task.done).length} 件の未完了　/　全 {items.length} 件</p>
    {focusResume}
    <div className="toolbar">
      <div id="views">{props.viewControl}</div>
      <label hidden={view === 'board'}><input id="completed" type="checkbox" checked={completed}
        onChange={event => props.onCompleted(event.currentTarget.checked)} /> 完了を表示</label>
      <FieldSurface><select id="sort" aria-label="並び順" value={sort} onChange={event => setSort(event.currentTarget.value as Sort)}>
        <option value="id">作成順</option>
        <option value="due">期限順</option>
        <option value="priority">優先度順</option>
      </select></FieldSurface>
    </div>
    <form id="quick" hidden={!canAdd} onSubmit={quickAdd}>
      <FieldSurface><input name="title" placeholder="タスク名 → Enter" required maxLength={250}
        aria-label="新しいタスク" value={quickTitle} onChange={event => setQuickTitle(event.currentTarget.value)} /></FieldSurface>
      <ActionButton disabled={adding}>追加</ActionButton>
    </form>
    <div id="results">{results}</div>
  </section>
}

function Empty() {
  return <p className="empty">該当するタスクはありません</p>
}

type TaskLabel = Pick<Task, 'id' | 'title'>

function TaskButton({ task, onClick }: { task: TaskLabel; onClick: () => void }) {
  return <button className="task" data-task={task.id} onClick={onClick}>{task.title}</button>
}

function Completion({ row, onChange }: { row: ListRow; onChange: (done: boolean) => void }) {
  return <input type="checkbox" data-check={row.id} aria-label={row.title + ' 完了'}
    checked={row.done} onChange={event => onChange(event.currentTarget.checked)} />
}

function Star({ row, onClick }: { row: ListRow; onClick: () => void }) {
  return <button className="star" aria-label="お気に入り" aria-pressed={row.favorite}
    data-star={row.id} onClick={onClick}>{row.favorite ? '★' : '☆'}</button>
}

function Due({ row }: { row: ListRow }) {
  return <time className={row.late ? 'late' : ''}>{row.due}</time>
}

function Badges({ tags }: { tags: string[] }) {
  return <>{tags.map((tag, i) => <span key={i} className="tag">{tag}</span>)}</>
}

interface TaskRowProps {
  row: ListRow
  onTask: () => void
  onCheck: (done: boolean) => void
  onStar: () => void
  onFocus: () => void
}

function TaskRow({ row, onTask, onCheck, onStar, onFocus }: TaskRowProps) {
  return <div className={row.done ? 'row done' : 'row'}>
    <Completion row={row} onChange={onCheck} />
    <TaskButton task={row} onClick={onTask} />
    <Badges tags={row.tags} />
    <Due row={row} />
    {row.canFocus && <button type="button" className="focus-select" data-focus={row.id}
      aria-label={row.title + 'に集中する'} onClick={onFocus}>集中する</button>}
    <Star row={row} onClick={onStar} />
  </div>
}

interface BoardProps extends Controls, Pick<ListActions, 'onTask' | 'onStar' | 'onBoard' | 'onBoardEdit' | 'onMove'> {
  project?: Project
  board?: ProjectView
  buckets: Bucket[]
  tasks: Task[]
  row: (task: Task) => ListRow
}

function Board({ project, board, buckets, tasks, row, ActionButton, FieldSurface, onTask, onStar, onBoard, onBoardEdit, onMove }: BoardProps) {
  const manual = board?.bucket_configuration_mode === 'manual'
  const columns = board
    ? buckets.map(bucket => ({
      key: String(bucket.id), name: bucket.title, bucket,
      memberIds: new Set((bucket.tasks || []).map(task => task.id)),
    }))
    : Object.entries(statuses).map(([key, name]) => ({ key, name, bucket: undefined, memberIds: undefined }))
  const columnsStyle = { '--columns': Math.max(1, columns.length) } as CSSProperties

  return <>
    {board && <div className="board-tools">
      <FieldSurface><select id="boardChoice" aria-label="ボード" value={board.id}
        onChange={event => void onBoard(Number(event.currentTarget.value))}>
        {project?.views.filter(candidate => candidate.view_kind === 'kanban').map(candidate =>
          <option key={candidate.id} value={candidate.id}>{candidate.title}</option>)}
      </select></FieldSurface>
      <ActionButton id="newBoard" onClick={() => void onBoardEdit('board')}>＋ ボード</ActionButton>
      {manual && <ActionButton id="newBucket" onClick={() => void onBoardEdit('bucket')}>＋ 列を追加</ActionButton>}
    </div>}
    <div className="board" style={columnsStyle}>
      {columns.map(({ key, name, bucket, memberIds }) => {
        const members = tasks.filter(task => memberIds ? memberIds.has(task.id) : task.status === key)
        return <section className="column" data-status={key} key={key}
          onDragOver={event => event.preventDefault()}
          onDrop={event => {
            event.preventDefault()
            const task = Number(event.dataTransfer.getData('application/x-bittern-task'))
            if (tasks.some(candidate => candidate.id === task)) void onMove(task, key)
          }}>
          <h3>{name} · {members.length} {manual && <button data-rename={key} aria-label="列名を編集"
            onClick={() => void onBoardEdit('rename', bucket)}>✎</button>}</h3>
          {members.map(task => {
            const item = row(task)
            return <article key={task.id} draggable={!board || manual} data-id={task.id} className="card"
              onDragStart={event => event.dataTransfer.setData('application/x-bittern-task', String(task.id))}>
              <TaskButton task={task} onClick={() => void onTask(task)} />
              <div className="meta"><Badges tags={item.tags} /> <Due row={item} /></div>
              <select hidden={Boolean(board && !manual)} aria-label="進捗" data-move={task.id} value={key}
                onChange={event => void onMove(task.id, event.currentTarget.value)}>
                {columns.map(column => <option key={column.key} value={column.key}>{column.name}</option>)}
              </select>
              <Star row={item} onClick={() => void onStar(task)} />
            </article>
          })}
        </section>
      })}
    </div>
  </>
}

interface TableProps extends Pick<ListActions, 'onTask' | 'onCheck'> {
  tasks: Task[]
  row: (task: Task) => ListRow
}

function TaskTable({ tasks, row, onTask, onCheck }: TableProps) {
  return <div className="table-wrap"><table>
    <thead><tr><th>完了</th><th>タスク</th><th>進捗</th><th>期限</th><th>詳細</th></tr></thead>
    <tbody>{tasks.map(task => {
      const item = row(task)
      return <tr key={task.id}>
        <td><Completion row={item} onChange={done => void onCheck(task, done)} /></td>
        <td><TaskButton task={task} onClick={() => void onTask(task)} /></td>
        <td>{statuses[task.status]}</td>
        <td><Due row={item} /></td>
        <td><Badges tags={item.tags} /></td>
      </tr>
    })}</tbody>
  </table></div>
}

function Timeline({ tasks, onTask }: { tasks: Task[]; onTask: (task: Task) => Action }) {
  const dayMs = 86_400_000
  const day = (iso: string) => Date.parse(date(iso)) / dayMs
  const spans = tasks.map(task => {
    const start = day(task.start_date || task.due_date || task.end_date || today())
    const end = Math.max(start, day(task.end_date || task.due_date || task.start_date || today()))
    return { task, start, end }
  })
  const min = Math.min(...spans.map(span => span.start))
  const max = Math.max(...spans.map(span => span.end))
  const step = Math.ceil((max - min + 1) / 24)
  const count = Math.ceil((max - min + 1) / step)
  const style = { gridTemplateColumns: `190px repeat(${count},minmax(62px,1fr))` }
  const column = (value: number) => Math.floor((value - min) / step) + 2

  return <div className="timeline">
    <div className="dayline" style={style}>
      <small>日付なしは今日に表示</small>
      {Array.from({ length: count }, (_, i) => <small key={i}>
        {new Date((min + i * step) * dayMs).toISOString().slice(5, 10)}
      </small>)}
    </div>
    {spans.map(({ task, start, end }) => <div key={task.id} className="dayline" style={style}>
      <TaskButton task={task} onClick={() => void onTask(task)} />
      <span className="bar" style={{ gridColumn: `${column(start)}/${column(end) + 1}` }}>{statuses[task.status]}</span>
    </div>)}
  </div>
}
