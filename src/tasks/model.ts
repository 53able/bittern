export type DateField = 'due_date' | 'start_date' | 'end_date'
type Status = 'todo' | 'doing' | 'done'
export interface Reminder {
  reminder: string | null
  relative_to: DateField | ''
  relative_period: number
}
export interface TaskValue {
  title: string
  description: string
  done: boolean
  done_at: string | null
  status: Status
  priority: number
  due_date: string | null
  start_date: string | null
  end_date: string | null
  is_favorite: boolean
  tags: string[]
  created: string
  updated: string
  repeat_after: number
  repeat_mode: number
  reminders: Reminder[] | null
}
export interface Task extends TaskValue {
  id: number
  project_id: number
}
export interface Project {
  id: number
  parent_project_id: number
  title: string
  description: string
  is_archived: boolean
  is_favorite: boolean
  created: string
  updated: string
}
