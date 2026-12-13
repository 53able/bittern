import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ComponentProps, CSSProperties, KeyboardEvent, ReactNode } from 'react'
import { collectPages, read } from './rpc.js'
import type { ApiClient } from './api.js'
import { errorMessage } from './errors.js'
import { ActionButton, FieldSurface } from './glass-controls.js'
import type { Comment, Task } from './models.js'

export interface TaskDetailsProps {
  item: Task
  tasks: Task[]
  api: ApiClient
  notify: (message: string) => void
  refresh: () => Promise<void>
}

const relationNames = {
  subtask: '子タスク',
  parenttask: '親タスク',
  related: '関連',
  duplicateof: '重複元',
  duplicates: '重複先',
  blocking: 'ブロックしている',
  blocked: 'ブロックされている',
  precedes: '後続タスク',
  follows: '先行タスク',
  copiedfrom: 'コピー元',
  copiedto: 'コピー先',
}

function isRelationName(value: string): value is keyof typeof relationNames {
  return Object.hasOwn(relationNames, value)
}

const sections = { comments: 'コメント', labels: 'ラベル', relations: '関連タスク' }
type Section = keyof typeof sections
const sectionKeys: Section[] = ['comments', 'labels', 'relations']
const displayDate = new Intl.DateTimeFormat('ja-JP', { dateStyle: 'medium', timeStyle: 'short' })

type PanelData<T> =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; data: T }

function usePanel<T>(
  active: boolean,
  read: () => Promise<T>,
  notify: TaskDetailsProps['notify'],
  refresh?: TaskDetailsProps['refresh'],
) {
  const [state, setState] = useState<PanelData<T>>({ status: 'loading' })
  const [busy, setBusy] = useState(false)
  const [version, setVersion] = useState(0)
  const generation = useRef(0)
  const pending = useRef(false)
  const loaded = useRef(false)
  useLayoutEffect(() => () => {
    generation.current++
    pending.current = false
  }, [])

  const load = useCallback(async () => {
    if (pending.current) return
    const request = generation.current
    pending.current = true
    setBusy(true)
    setState({ status: 'loading' })
    try {
      const data = await read()
      if (request !== generation.current) return
      loaded.current = true
      setState({ status: 'ready', data })
    } catch (error) {
      if (request === generation.current) setState({ status: 'error', message: errorMessage(error) })
    } finally {
      if (request === generation.current) {
        pending.current = false
        setBusy(false)
      }
    }
  }, [read])

  useEffect(() => {
    if (active && !loaded.current) void load()
  }, [active, load])

  async function mutate(action: (isCurrent: () => boolean) => Promise<unknown>) {
    if (pending.current) return
    const request = generation.current
    const isCurrent = () => request === generation.current
    pending.current = true
    setBusy(true)
    try {
      await action(isCurrent)
      if (!isCurrent()) return
      try {
        const data = await read()
        if (!isCurrent()) return
        setState({ status: 'ready', data })
        setVersion(value => value + 1)
      } catch {
        if (!isCurrent()) return
        loaded.current = false
        setState({ status: 'error', message: '保存済みです。詳細の再読み込みに失敗しました。' })
      }
      if (refresh && isCurrent()) await refresh()
    } catch (error) {
      if (isCurrent()) notify(errorMessage(error))
    } finally {
      if (isCurrent()) {
        pending.current = false
        setBusy(false)
      }
    }
  }

  return { state, busy, version, load, mutate }
}

function DetailButton({ action, glass, ...props }: ComponentProps<'button'> & { action: string; glass?: boolean }) {
  const Button = glass ? ActionButton : 'button'
  return <Button {...props} type="button" data-detail-action={action} />
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="task-detail-empty">{children}</p>
}

function Panel<T>({ name, active, panel, children }: {
  name: Section
  active: boolean
  panel: ReturnType<typeof usePanel<T>>
  children: (data: T) => ReactNode
}) {
  const element = useRef<HTMLDivElement>(null)
  const { busy, version, state, load } = panel
  const observedVersion = useRef(version)
  useLayoutEffect(() => {
    if (busy || observedVersion.current === version) return
    observedVersion.current = version
    if (active) element.current?.querySelector<HTMLElement>('[data-detail-input]:not(:disabled), button:not(:disabled)')
      ?.focus({ preventScroll: true })
  }, [active, busy, version])
  return <div ref={element} className="task-detail-panel" id={'task-detail-' + name}
    role="tabpanel" aria-labelledby={'task-detail-tab-' + name} hidden={!active} aria-busy={busy || undefined}>
    {state.status === 'loading' && active && <Empty>読み込み中…</Empty>}
    {state.status === 'error' && <>
      <p role="alert" className="task-detail-error">{state.message}</p>
      <DetailButton action="retry" glass disabled={busy} onClick={() => void load()}>再読み込み</DetailButton>
    </>}
    {state.status === 'ready' && <Fragment key={version}>{children(state.data)}</Fragment>}
  </div>
}


type SectionProps = TaskDetailsProps & { active: boolean }
type Mutate = ReturnType<typeof usePanel>['mutate']

function readCommentText(textarea: HTMLTextAreaElement | null) {
  const text = textarea?.value.trim()
  if (!text) throw Error('コメントを入力してください')
  return text
}

function CommentCard({ comment, canEdit, busy, api, taskId, mutate }: {
  comment: Comment; canEdit: boolean; busy: boolean; api: ApiClient; taskId: string; mutate: Mutate
}) {
  const [editing, setEditing] = useState(false)
  const draft = useRef<HTMLTextAreaElement>(null)
  const editButton = useRef<HTMLButtonElement>(null)
  const restore = useRef(false)
  const created = new Date(comment.created)
  const route = api.client.tasks[':taskId{[0-9]+}'].comments[':commentId{[0-9]+}']
  const param = { taskId, commentId: String(comment.id) }
  useLayoutEffect(() => {
    if (editing) draft.current?.focus()
    else if (restore.current) editButton.current?.focus()
    restore.current = editing
  }, [editing])
  return <article className="task-comment" data-comment-id={comment.id}>
    <div className="task-comment-header">
      <strong>{comment.author?.name || comment.author?.username || 'ユーザー'}</strong>
      {Number.isFinite(created.getTime()) && <time dateTime={comment.created}>{displayDate.format(created)}</time>}
    </div>
    <p className="task-comment-body" hidden={editing}>{comment.comment}</p>
    {canEdit && <div className="task-detail-actions" hidden={editing}>
      <button ref={editButton} type="button" data-detail-action="edit-comment" disabled={busy}
        onClick={() => setEditing(true)}>編集</button>
      <DetailButton action="delete-comment" disabled={busy} className="task-detail-remove" onClick={() => {
        if (window.confirm('このコメントを削除しますか？')) void mutate(() => route.$delete({ param }))
      }}>削除</DetailButton>
    </div>}
    {editing && <div className="task-comment-edit">
      <label>コメントを編集<FieldSurface><textarea ref={draft} data-detail-input="edit-comment" rows={3}
        defaultValue={comment.comment} /></FieldSurface></label>
      <div className="task-detail-actions">
        <DetailButton action="cancel-comment" glass disabled={busy} onClick={() => setEditing(false)}>キャンセル</DetailButton>
        <DetailButton action="save-comment" glass className="primary" disabled={busy} onClick={() => {
          void mutate(() => route.$put({ param, json: { comment: readCommentText(draft.current) } }))
        }}>変更を保存</DetailButton>
      </div>
    </div>}
  </article>
}

function CommentsPanel({ item, api, notify, active }: SectionProps) {
  const taskId = String(item.id)
  const load = useCallback(async () => {
    const commentsRoute = api.client.tasks[':taskId{[0-9]+}'].comments
    const [comments, user] = await Promise.all([
      collectPages(query => read(commentsRoute.$get({ param: { taskId }, query })), 50),
      api.user(),
    ])
    return { comments, user }
  }, [api, taskId])
  const panel = usePanel(active, load, notify)
  const draft = useRef<HTMLTextAreaElement>(null)
  return <Panel name="comments" active={active} panel={panel}>{({ comments, user }) => <>
    <div className="task-detail-list">
      {comments.map(comment => <CommentCard key={comment.id} comment={comment} canEdit={comment.author?.id === user.id}
        busy={panel.busy} api={api} taskId={taskId} mutate={panel.mutate} />)}
      {!comments.length && <Empty>コメントはまだありません</Empty>}
    </div>
    <div className="task-detail-compose">
      <label>コメントを書く<FieldSurface><textarea ref={draft} data-detail-input="comment" rows={2} /></FieldSurface></label>
      <DetailButton action="post-comment" glass className="primary" disabled={panel.busy} onClick={() => {
        void panel.mutate(() => api.client.tasks[':taskId{[0-9]+}'].comments.$post({
          param: { taskId }, json: { comment: readCommentText(draft.current) },
        }))
      }}>コメントを投稿</DetailButton>
    </div>
  </>}</Panel>
}

function LabelsPanel({ item, api, notify, refresh, active }: SectionProps) {
  const taskId = String(item.id)
  const labelsRoute = api.client.tasks[':taskId{[0-9]+}'].labels
  const load = useCallback(async () => {
    const taskLabels = api.client.tasks[':taskId{[0-9]+}'].labels
    const [assigned, labels] = await Promise.all([
      collectPages(query => read(taskLabels.$get({ param: { taskId }, query })), 50),
      collectPages(query => read(api.client.labels.$get({ query })), 50),
    ])
    const assignedIds = new Set(assigned.map(label => label.id))
    return { assigned, available: labels.filter(label => !assignedIds.has(label.id)) }
  }, [api, taskId])
  const panel = usePanel(active, load, notify, refresh)
  const select = useRef<HTMLSelectElement>(null)
  const draft = useRef<HTMLInputElement>(null)
  const [preselect, setPreselect] = useState('')

  function assign(id: string) {
    if (!id) throw Error('ラベルを選択してください')
    return labelsRoute.$post({ param: { taskId }, json: { label_id: Number(id) } })
  }

  function create() {
    void panel.mutate(async isCurrent => {
      const title = draft.current?.value.trim()
      if (!title) throw Error('ラベル名を入力してください')
      setPreselect('')
      const { id } = await read(api.client.labels.$post({ json: { title } }))
      if (!isCurrent()) return
      try {
        await assign(String(id))
      } catch {
        if (isCurrent()) {
          setPreselect(String(id))
          notify('ラベルは作成されました。タスクへの追加を再試行してください。')
        }
      }
    })
  }

  return <Panel name="labels" active={active} panel={panel}>{({ assigned, available }) => <>
    <div className="task-detail-labels">
      {assigned.map(label => {
        const color = /^[\da-f]{6}$/i.test(label.hex_color) ? label.hex_color : '638371'
        return <span key={label.id} className="task-detail-label">
          <span className="task-detail-swatch" style={{ '--label-color': '#' + color } as CSSProperties} />
          <span>{label.title}</span>
          <DetailButton action="remove-label" data-label-id={label.id} aria-label={label.title + ' を外す'}
            disabled={panel.busy} onClick={() => void panel.mutate(() => labelsRoute[':labelId{[0-9]+}'].$delete({ param: { taskId, labelId: String(label.id) } }))}>×</DetailButton>
        </span>
      })}
      {!assigned.length && <Empty>ラベルはまだありません</Empty>}
    </div>
    <div className="task-detail-compose">
      <label>既存のラベル<FieldSurface><select ref={select} data-detail-input="label-id" disabled={!available.length}
        defaultValue={available.some(label => String(label.id) === preselect) ? preselect : ''}>
        <option value="">{available.length ? 'ラベルを選択' : '付けられるラベルがありません'}</option>
        {available.map(label => <option key={label.id} value={label.id}>{label.title}</option>)}
      </select></FieldSurface></label>
      <DetailButton action="assign-label" glass disabled={panel.busy || !available.length} onClick={() => {
        setPreselect('')
        void panel.mutate(() => assign(select.current?.value ?? ''))
      }}>付ける</DetailButton>
    </div>
    <div className="task-detail-compose">
      <label>新しいラベル<FieldSurface><input ref={draft} type="text" data-detail-input="label-title" maxLength={250}
        placeholder="例：確認待ち" onKeyDown={event => {
          if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
          event.preventDefault()
          create()
        }} /></FieldSurface></label>
      <DetailButton action="create-label" glass className="primary" disabled={panel.busy} onClick={create}>作成して付ける</DetailButton>
    </div>
  </>}</Panel>
}

function RelationsPanel({ item, tasks, api, notify, refresh, active }: SectionProps) {
  const taskId = String(item.id)
  const relationsRoute = api.client.tasks[':taskId{[0-9]+}'].relations
  const load = useCallback(async () => {
    const { related_tasks: relations } = await api.task(item.id)
    return Object.entries(relationNames).flatMap(([kind, label]) =>
      (relations?.[kind] ?? []).map(task => ({ kind, label, task })))
  }, [api, item.id])
  const panel = usePanel(active, load, notify, refresh)
  const kind = useRef<HTMLSelectElement>(null)
  const other = useRef<HTMLSelectElement>(null)
  return <Panel name="relations" active={active} panel={panel}>{relations => <>
    <div className="task-detail-list">
      {relations.map(({ kind, label, task }) => <div className="task-detail-relation" key={kind + ':' + task.id}>
        <span className="tag">{label}</span><span>{task.title}</span>
        <DetailButton action="remove-relation" data-kind={kind} data-other-id={task.id}
          aria-label={task.title + ' の関連を外す'} disabled={panel.busy}
          onClick={() => void panel.mutate(() => relationsRoute[':kind{[a-z]+}'][':otherTaskId{[0-9]+}'].$delete({ param: { taskId, kind, otherTaskId: String(task.id) } }))}>外す</DetailButton>
      </div>)}
      {!relations.length && <Empty>関連タスクはまだありません</Empty>}
    </div>
    <div className="task-detail-compose task-detail-relation-form">
      <label>関係<FieldSurface><select ref={kind} data-detail-input="relation-kind">
        {Object.entries(relationNames).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select></FieldSurface></label>
      <label>タスク<FieldSurface><select ref={other} data-detail-input="relation-task">
        <option value="">タスクを選択</option>
        {tasks.filter(task => task.id !== item.id).map(task => <option key={task.id} value={task.id}>{task.title}</option>)}
      </select></FieldSurface></label>
      <DetailButton action="add-relation" glass className="primary" disabled={panel.busy} onClick={() => {
        void panel.mutate(() => {
          const otherTaskId = other.current?.value
          if (!otherTaskId) throw Error('タスクを選択してください')
          const relationKind = kind.current?.value
          if (!relationKind || !isRelationName(relationKind)) throw Error('関係を選択してください')
          return relationsRoute.$post({
            param: { taskId }, json: { other_task_id: Number(otherTaskId), relation_kind: relationKind },
          })
        })
      }}>関連付ける</DetailButton>
    </div>
  </>}</Panel>
}

export function Details(props: TaskDetailsProps) {
  const [active, setActive] = useState<Section>('comments')
  const tabs = useRef<Partial<Record<Section, HTMLButtonElement>>>({})

  function onTabKey(event: KeyboardEvent<HTMLButtonElement>, section: Section) {
    const index = sectionKeys.indexOf(section)
    const next: Record<string, number | undefined> = {
      ArrowRight: (index + 1) % sectionKeys.length,
      ArrowLeft: (index + sectionKeys.length - 1) % sectionKeys.length,
      Home: 0,
      End: sectionKeys.length - 1,
    }
    const target = next[event.key]
    if (target === undefined) return
    event.preventDefault()
    const selected = sectionKeys[target]
    setActive(selected)
    tabs.current[selected]?.focus()
  }

  return <section className="task-details" aria-label="タスク詳細">
    <div className="task-detail-tabs" role="tablist" aria-label="タスク詳細">
      {sectionKeys.map(key => <ActionButton key={key} type="button" id={'task-detail-tab-' + key}
        ref={button => { if (button) tabs.current[key] = button }}
        data-detail-tab={key} role="tab" aria-controls={'task-detail-' + key} aria-selected={active === key}
        tabIndex={active === key ? 0 : -1} onClick={() => setActive(key)} onKeyDown={event => onTabKey(event, key)}>
        {sections[key]}
      </ActionButton>)}
    </div>
    <CommentsPanel key={'comments:' + props.item.id} {...props} active={active === 'comments'} />
    <LabelsPanel key={'labels:' + props.item.id} {...props} active={active === 'labels'} />
    <RelationsPanel key={'relations:' + props.item.id} {...props} active={active === 'relations'} />
  </section>
}
