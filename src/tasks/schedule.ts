import type { DateField, Reminder, TaskValue } from './model.js'

const dateFields = ['due_date', 'start_date', 'end_date'] as const
const zeroDate = '0001-01-01T00:00:00Z'
const rfc3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/

export class ScheduleError extends Error {
  constructor(message: string, reason: 'invalid' | 'missing-anchor' = 'invalid') {
    super(message)
    this.reason = reason
  }
  readonly reason: 'invalid' | 'missing-anchor'
}

function iso(timestamp: number): string {
  const date = new Date(timestamp)
  if (!Number.isFinite(date.getTime()) || date.getUTCFullYear() < 1 || date.getUTCFullYear() > 9999) {
    throw new ScheduleError('The schedule date is outside the supported range')
  }
  return date.toISOString()
}

function reminderDate(value: unknown): string | null {
  if (value == null) return null
  if (typeof value !== 'string' || !rfc3339.test(value) || !Number.isFinite(Date.parse(value)) ||
      new Date(value.slice(0, 10)).toISOString().slice(0, 10) !== value.slice(0, 10)) {
    throw new ScheduleError('The reminder must be an RFC 3339 date-time')
  }
  if (Date.parse(value) === Date.parse(zeroDate)) return null
  return iso(Date.parse(value))
}

function isAnchor(key: string): key is DateField {
  return dateFields.some(field => field === key)
}

function normalizeReminders(entries: unknown, task: TaskValue): Reminder[] | null {
  if (entries == null) return null
  if (!Array.isArray(entries)) throw new ScheduleError('Reminders must be an array')
  const byInstant = new Map<string | null, Reminder>()
  for (const entry of entries as unknown[]) {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry) ||
        Object.keys(entry).some(key => !['reminder', 'relative_period', 'relative_to'].includes(key))) {
      throw new ScheduleError('Invalid reminder')
    }
    const relative_period = ('relative_period' in entry ? entry.relative_period : null) ?? 0
    const relative_to = ('relative_to' in entry ? entry.relative_to : null) ?? ''
    if (typeof relative_period !== 'number' || !Number.isSafeInteger(relative_period) || typeof relative_to !== 'string') {
      throw new ScheduleError('Invalid reminder offset')
    }
    if (!isAnchor(relative_to) && (relative_to !== '' || relative_period !== 0)) {
      throw new ScheduleError('Please provide what the reminder date is relative to', 'missing-anchor')
    }
    const absolute = reminderDate('reminder' in entry ? entry.reminder : null)
    const anchor = relative_to ? task[relative_to] : null
    const reminder = relative_to ? anchor && iso(Date.parse(anchor) + relative_period * 1000) : absolute
    byInstant.set(reminder, { reminder, relative_period, relative_to })
  }
  if (!byInstant.size) return null
  return Array.from(byInstant.values()).sort((a, b) => (a.reminder ?? '').localeCompare(b.reminder ?? ''))
}

function nextMonth(moment: string) {
  const date = new Date(moment)
  const day = date.getUTCDate()
  date.setUTCDate(1)
  date.setUTCMonth(date.getUTCMonth() + 2)
  date.setUTCDate(0)
  date.setUTCDate(Math.min(day, date.getUTCDate()))
  return date.getTime()
}

function advanceSchedule(value: TaskValue, existing: TaskValue, completedAt: string) {
  const interval = (existing.repeat_after ?? 0) * 1000
  const mode = existing.repeat_mode ?? 0
  const completed = Date.parse(completedAt)
  const nextFromCompletion = completed + interval
  const nextInterval = (date: string) => {
    const moment = Date.parse(date)
    return moment + interval * Math.max(1, Math.floor((completed - moment) / interval) + 1)
  }
  const priorDates = dateFields.map(field => existing[field])
  const dateAnchor = Date.parse(priorDates.find(Boolean) ?? '')
  const shift = mode === 2
    ? (date: string) => nextFromCompletion + Date.parse(date) - dateAnchor
    : mode === 1 ? nextMonth : nextInterval
  for (const field of dateFields) {
    const date = existing[field]
    value[field] = date ? iso(shift(date)) : null
  }
  if (mode === 1 && existing.start_date && existing.end_date) {
    const duration = Date.parse(existing.end_date) - Date.parse(existing.start_date)
    value.end_date = iso(Date.parse(value.start_date ?? '') + duration)
  }

  const priorReminders = existing.reminders ?? []
  const earliestReminder = Math.min(...priorReminders.map(entry => Date.parse(entry.reminder ?? zeroDate)))
  const shiftedReminders = priorReminders.map(entry => {
    if (entry.relative_to) return entry
    if (mode === 2) {
      const offset = Date.parse(entry.reminder ?? zeroDate) - earliestReminder
      return { ...entry, reminder: iso(nextFromCompletion + offset) }
    }
    return { ...entry, reminder: entry.reminder ? iso(shift(entry.reminder)) : null }
  })
  value.reminders = normalizeReminders(shiftedReminders, value)
  value.done = false
  value.status = 'todo'
  value.done_at = completedAt
}

export interface ScheduleChanges {
  repeat_after?: unknown
  repeat_mode?: unknown
  reminders?: unknown
}

// Complete the previously saved occurrence, even if its repeat settings also changed.
export function applySchedule(value: TaskValue, input: ScheduleChanges, existing: TaskValue | undefined,
                              replace: boolean, completedAt: string): boolean {
  for (const key of ['repeat_after', 'repeat_mode'] as const) {
    const next = (Object.hasOwn(input, key) ? input[key] : replace ? 0 : existing?.[key]) ?? 0
    if (typeof next !== 'number' || !Number.isSafeInteger(next) || (key === 'repeat_after' && next < 0)) {
      throw new ScheduleError(`${key} must be a valid integer`)
    }
    value[key] = next
  }
  const reminders = Object.hasOwn(input, 'reminders') ? input.reminders : replace ? null : existing?.reminders
  value.reminders = normalizeReminders(reminders, value)
  if (!existing) return false
  if (!value.done && !existing.done) value.done_at = existing.done_at ?? null
  const mode = existing.repeat_mode ?? 0
  const recurring = mode === 1 || ((mode === 0 || mode === 2) && existing.repeat_after > 0)
  if (!value.done || existing.done || !recurring) return false
  advanceSchedule(value, existing, completedAt)
  return true
}
