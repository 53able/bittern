// Models for the parts of the HTTP responses consumed by the browser.
export interface Page<T> {
  items: T[]
  total_pages?: number
}

export interface User {
  id: number
  username: string
  name?: string
}

export interface Project {
  id: number
  title: string
  description: string
  is_archived: boolean
  is_favorite: boolean
  parent_project_id: number | null
  views: ProjectView[]
}

export interface ProjectView {
  id: number
  title: string
  view_kind: string
  done_bucket_id: number
  bucket_configuration_mode: string
}

export type TaskStatus = 'todo' | 'doing' | 'done'
export type DateField = 'due_date' | 'start_date' | 'end_date'

export interface Reminder {
  reminder?: string | null
  relative_period: number
  relative_to: string
}

interface TaskSummary {
  id: number
  title: string
}

export interface Task extends TaskSummary, Record<DateField, string | null> {
  project_id: number
  description: string
  done: boolean
  done_at: string | null
  status: TaskStatus
  priority: number
  is_favorite: boolean
  repeat_after: number
  repeat_mode: number
  tags: string[]
  reminders: Reminder[] | null
  labels?: Label[] | null
  attachments?: Attachment[] | null
  related_tasks?: Record<string, (TaskSummary & {done?: boolean})[]>
}

export interface Bucket {
  id: number
  title: string
  position: number
  limit: number
  count: number
  tasks?: Task[] | null
}

export interface Comment {
  id: number
  created: string
  comment: string
  author?: User
}

interface Label {
  id: number
  title: string
  hex_color: string
}

export interface Attachment {
  id: number
  file: { name: string; size: number; mime?: string }
}

export interface Notification {
  id: number
  created: string
  read_at: string | null
  notification: { task: TaskSummary }
}

export interface WorkspaceData {
  projects: Project[]
  tasks: Task[]
}
