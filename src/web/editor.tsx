import { useLayoutEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import type { ProjectPatchInput } from '#server/projects.js'
import type { TaskPatchInput } from '#server/tasks.js'
import type { ApiClient } from './api.js'
import { Details } from './details.js'
import { Files } from './files.js'
import { ActionButton, FieldSurface } from './glass-controls.js'
import type { DateField, Project, Task } from './models.js'
import { appendSchedule, Schedule, scheduleDraft } from './schedule.js'
import { date, statuses } from './task-list.js'

interface EditorProps {
  kind: 'tasks' | 'projects'
  item?: Task | Project
  headingId: string
  projects: Project[]
  destination?: Project
  tasks: Task[]
  api: ApiClient
  refresh: () => Promise<void>
  notify: (message: string) => void
  projectCreated: (id: number) => void
  close: () => void
}

const dateFields = ['start_date', 'end_date', 'due_date'] as const
const priorities = ['指定なし', 'P1', 'P2', 'P3', 'P4', 'P5']

function dateField(name: DateField, label: string, task: Task | undefined) {
  return <label>{label}<FieldSurface><input type="date" name={name} defaultValue={date(task?.[name])} /></FieldSurface></label>
}

function editorFields(form: FormData, initial?: FormData) {
  // Compare the displayed inputs so an unchanged field keeps its exact stored value.
  const changed = (key: string) => !initial || initial.get(key) !== form.get(key)
  const title = String(form.get('title') ?? '')
  const base = {
    ...(changed('title') && {title}),
    ...(changed('description') && {description: String(form.get('description') ?? '')}),
    ...(changed('is_favorite') && {is_favorite: form.has('is_favorite')}),
  }
  function taskFields(): TaskPatchInput {
    const payload: TaskPatchInput = {
      ...base,
      ...(changed('priority') && {priority: Number(form.get('priority'))}),
      ...(changed('project_id') && {project_id: Number(form.get('project_id') ?? undefined)}),
      ...(changed('tags') && {tags: String(form.get('tags') ?? '').split(/[,、]/).map(tag => tag.trim()).filter(Boolean)}),
    }
    const status = form.get('status')
    if (changed('status') && (status === 'todo' || status === 'doing' || status === 'done')) payload.status = status
    for (const key of dateFields.filter(changed)) {
      const value = form.get(key)
      payload[key] = value ? value + 'T00:00:00.000Z' : null
    }
    const start = form.get('start_date')
    const end = form.get('end_date')
    if (typeof start === 'string' && typeof end === 'string' && start && end && start > end) {
      throw Error('終了日は開始日以降を指定してください')
    }
    return payload
  }
  function projectFields(): ProjectPatchInput {
    return {
      ...base,
      ...(changed('is_archived') && {is_archived: form.has('is_archived')}),
      ...(changed('parent_project_id') && {parent_project_id: Number(form.get('parent_project_id'))}),
    }
  }
  return {title, taskFields, projectFields}
}

export function Editor(props: EditorProps) {
  const {api, refresh, close, notify, projectCreated} = props
  const isTask = props.kind === 'tasks'
  const [initial] = useState(() => {
    const {item, projects, destination} = props
    const task = item && 'project_id' in item ? item : undefined
    const project = item && 'parent_project_id' in item ? item : undefined
    return {
      item, task, project, schedule: scheduleDraft(task),
      projectId: task?.project_id || destination?.id,
      projectOptions: projects.filter(candidate => isTask
        ? !candidate.is_archived || candidate.id === task?.project_id
        : candidate.id !== project?.id).map(({id, title}) => ({id, title})),
    }
  })
  const {item, task, project, projectId, projectOptions} = initial
  const [schedule, setSchedule] = useState(initial.schedule)
  const formRef = useRef<HTMLFormElement>(null)
  const initialFields = useRef<FormData | undefined>(undefined)
  const saving = useRef(false)
  const [busy, setBusy] = useState(false)

  useLayoutEffect(() => {
    if (formRef.current) initialFields.current = new FormData(formRef.current)
  }, [])

  async function write(action: () => Promise<void>) {
    if (saving.current) return
    saving.current = true
    setBusy(true)
    try {
      await action()
    } catch (error) {
      if (formRef.current) notify(error instanceof Error ? error.message : String(error))
    } finally {
      saving.current = false
      if (formRef.current) setBusy(false)
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    void write(async () => {
      const fields = editorFields(form, item?.id ? initialFields.current : undefined)
      let createdProjectId: number | undefined
      if (isTask) {
        const payload = fields.taskFields()
        appendSchedule(payload, initial.schedule, schedule)
        if (item?.id) await api.updateTask(item.id, payload)
        else await api.createTask(Number(form.get('project_id') ?? undefined), {...payload, title: fields.title})
      } else {
        const payload = fields.projectFields()
        if (item?.id) await api.updateProject(item.id, payload)
        else createdProjectId = (await api.createProject({...payload, title: fields.title})).id
      }
      if (formRef.current) {
        close()
        if (createdProjectId !== undefined) projectCreated(createdProjectId)
      }
      await refresh()
    })
  }

  function remove() {
    if (!item?.id || saving.current) return
    if (!confirm(isTask ? 'このタスクを削除しますか？' : 'このプロジェクトを配下のタスクごと削除しますか？')) return
    void write(async () => {
      if (isTask) await api.deleteTask(item.id)
      else await api.deleteProject(item.id)
      if (formRef.current) close()
      await refresh()
    })
  }

  const choices = projectOptions.map(option => <option key={option.id} value={option.id}>{option.title}</option>)
  const details = task?.id ? {item: task, tasks: props.tasks, api, notify, refresh} : undefined
  return <form id="editor" ref={formRef} onSubmit={save}>
    <div className="heading">
      <h2 id={props.headingId}>{`${isTask ? 'タスク' : 'プロジェクト'}を${item?.id ? '編集' : '追加'}`}</h2>
      <ActionButton type="button" data-close aria-label="閉じる" onClick={close}>×</ActionButton>
    </div>
    <label>タイトル
      <FieldSurface><input name="title" maxLength={250} autoFocus required defaultValue={item?.title ?? ''} /></FieldSurface>
    </label>
    <label>説明
      <FieldSurface><textarea name="description" rows={3} defaultValue={item?.description ?? ''} /></FieldSurface>
    </label>
    {isTask ? <>
      <div className="pair">
        <label>プロジェクト<FieldSurface><select name="project_id" defaultValue={projectId}>{choices}</select></FieldSurface></label>
        <label>進捗
          <FieldSurface><select name="status" defaultValue={task?.status ?? 'todo'}>
            {Object.entries(statuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></FieldSurface>
        </label>
      </div>
      <div className="pair">
        {dateField('due_date', '期限', task)}
        <label>優先度
          <FieldSurface><select name="priority" defaultValue={task?.priority ?? 0}>
            {priorities.map((label, value) => <option key={value} value={value}>{label}</option>)}
          </select></FieldSurface>
        </label>
      </div>
      <div className="pair">
        {dateField('start_date', '開始日', task)}{dateField('end_date', '終了日', task)}
      </div>
      <label>タグ（カンマ区切り）
        <FieldSurface><input name="tags" defaultValue={task?.tags?.join(', ') ?? ''} /></FieldSurface>
      </label>
    </> : <>
      <label>親プロジェクト
        <FieldSurface><select name="parent_project_id" defaultValue={project?.parent_project_id || 0}>
          <option value={0}>なし</option>{choices}
        </select></FieldSurface>
      </label>
      <label><input type="checkbox" name="is_archived" defaultChecked={!!project?.is_archived} /> アーカイブ</label>
    </>}
    <label><input type="checkbox" name="is_favorite" defaultChecked={!!item?.is_favorite} /> お気に入り</label>
    {isTask && <Schedule draft={schedule} onChange={setSchedule} />}
    <div className="actions">
      {item?.id && <button className="danger" type="button" disabled={busy} onClick={remove}>削除</button>}
      <ActionButton className="primary" disabled={busy}>保存</ActionButton>
    </div>
    {details && <><Details {...details} /><Files key={details.item.id} {...details} /></>}
  </form>
}
