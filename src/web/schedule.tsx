import { useLayoutEffect, useRef } from 'react'
import type { TaskPatchInput } from '#server/tasks.js'
import { ActionButton, FieldSurface } from './glass-controls.js'
import type { Reminder, Task } from './models.js'

const day = 86400
const week = 7 * day
const units = { 1: '秒', 60: '分', 3600: '時間', [day]: '日', [week]: '週' }
const anchors = { due_date: '期限', start_date: '開始日', end_date: '終了日' }
const repeatOptions = { none: 'なし', daily: '毎日', weekly: '毎週', monthly: '毎月', custom: '指定した間隔' }
const reminderKinds = { absolute: '日時を指定', relative: 'タスクの日付を基準にする' }

interface RepeatDraft {
  mode: keyof typeof repeatOptions
  anchor: string
  amount: string
  unit: string
}

interface ReminderDraft {
  id: number
  kind: keyof typeof reminderKinds
  date: string
  base: string
  direction: string
  amount: string
  unit: string
  original?: Reminder
}

interface ScheduleDraft {
  repeat: RepeatDraft
  reminders: ReminderDraft[]
}

function options(labels: Record<string, string>) {
  return Object.entries(labels).map(([value, label]) => <option key={value} value={value}>{label}</option>)
}

function splitSeconds(seconds: number): [string, string] {
  const amount = Math.abs(seconds)
  const unit = Object.keys(units).reverse().find(key => amount >= Number(key) && amount % Number(key) === 0) ?? '1'
  return [String(amount / Number(unit)), unit]
}

function localDateTime(iso?: string | null) {
  if (!iso) return ''
  const date = new Date(iso)
  if (!Number.isFinite(date.getTime()) || date.getUTCFullYear() < 100) return ''
  const wallTime = new Date(date.getTime() - date.getTimezoneOffset() * 60000)
  return wallTime.toISOString().slice(0, 16)
}

function seconds(value: string, unit: string, message: string) {
  const amount = Number(value)
  const result = amount * Number(unit)
  if (!Number.isSafeInteger(amount) || amount < 1 || !Number.isSafeInteger(result)) throw Error(message)
  return result
}

function reminderDraft(id: number, original?: Reminder): ReminderDraft {
  const relative = original && Object.hasOwn(anchors, original.relative_to)
  const period = relative ? Number(original.relative_period) : -3600
  const [amount, unit] = splitSeconds(period || 3600)
  return {
    id, original, kind: relative ? 'relative' : 'absolute',
    date: localDateTime(original?.reminder), base: relative ? original.relative_to : 'due_date',
    direction: String(Math.sign(period)), amount, unit,
  }
}

export function scheduleDraft(item?: Task): ScheduleDraft {
  const interval = item?.repeat_after || 0
  const [amount, unit] = splitSeconds(interval || day)
  const mode = item?.repeat_mode === 1 ? 'monthly'
    : !interval ? 'none'
      : interval === day ? 'daily'
        : interval === week ? 'weekly' : 'custom'
  return {
    repeat: { mode, anchor: item?.repeat_mode === 2 ? '2' : '0', amount, unit },
    reminders: (item?.reminders || []).map((reminder, id) => reminderDraft(id, reminder)),
  }
}

function repeatSnapshot({mode, anchor, amount, unit}: RepeatDraft) {
  if (mode === 'none' || mode === 'monthly') return mode
  if (mode === 'custom') return [mode, anchor, amount, unit].join(':')
  return [mode, anchor].join(':')
}

function reminderSnapshot({kind, date, base, direction, amount, unit}: ReminderDraft) {
  if (kind === 'absolute') return [kind, date].join(':')
  if (direction === '0') return [kind, base, direction].join(':')
  return [kind, base, direction, amount, unit].join(':')
}

function currentReminder(row: ReminderDraft): Reminder {
  if (row.kind === 'absolute') {
    const timestamp = new Date(row.date)
    if (!Number.isFinite(timestamp.getTime())) throw Error('リマインダーの通知日時を指定してください')
    if (localDateTime(timestamp.toISOString()) !== row.date) {
      throw Error('この通知日時はローカル時刻に存在しません。別の時刻を指定してください')
    }
    return { reminder: timestamp.toISOString(), relative_period: 0, relative_to: '' }
  }
  const direction = Number(row.direction)
  const period = direction ? seconds(row.amount, row.unit, 'リマインダーの間隔には1以上の整数を指定してください') : 0
  return { relative_period: period * direction, relative_to: row.base }
}

export function appendSchedule(
  payload: Pick<TaskPatchInput, 'repeat_mode' | 'repeat_after' | 'reminders'>,
  initial: ScheduleDraft,
  draft: ScheduleDraft,
) {
  const {repeat, reminders} = draft
  if (repeatSnapshot(repeat) !== repeatSnapshot(initial.repeat)) {
    const {mode, anchor, amount, unit} = repeat
    const intervals = { none: 0, daily: day, weekly: week, monthly: 0 }
    payload.repeat_mode = mode === 'monthly' ? 1 : mode === 'none' ? 0 : Number(anchor)
    payload.repeat_after = mode === 'custom'
      ? seconds(amount, unit, '繰り返し間隔には1以上の整数を指定してください')
      : intervals[mode]
  }
  if (reminders.length !== initial.reminders.length || reminders.some((row, index) => {
    const before = initial.reminders[index]
    return row.id !== before.id || reminderSnapshot(row) !== reminderSnapshot(before)
  })) {
    // Keep unchanged reminders byte-for-byte, including sub-minute precision.
    const originalById = new Map(initial.reminders.map(row => [row.id, row]))
    payload.reminders = reminders.map(row => {
      const original = originalById.get(row.id)
      return original?.original && reminderSnapshot(row) === reminderSnapshot(original)
        ? original.original : currentReminder(row)
    })
  }
}

interface ScheduleProps {
  draft: ScheduleDraft
  onChange: (draft: ScheduleDraft) => void
}

export function Schedule({draft, onChange}: ScheduleProps) {
  const {repeat, reminders} = draft
  const nextId = useRef(reminders.length)
  const nextFocus = useRef<number | 'add' | null>(null)
  const section = useRef<HTMLElement>(null)

  useLayoutEffect(() => {
    const target = nextFocus.current
    if (target === null) return
    const selector = target === 'add' ? '#schedule-add-reminder' : `[data-reminder-id="${target}"] [data-reminder-kind]`
    section.current?.querySelector<HTMLElement>(selector)?.focus()
    nextFocus.current = null
  }, [reminders])

  function updateRepeat(change: Partial<RepeatDraft>) {
    onChange({...draft, repeat: {...repeat, ...change}})
  }

  function updateReminder(id: number, change: Partial<ReminderDraft>) {
    onChange({...draft, reminders: reminders.map(row => row.id === id ? {...row, ...change} : row)})
  }

  function addReminder() {
    const row = reminderDraft(nextId.current++)
    nextFocus.current = row.id
    onChange({...draft, reminders: [...reminders, row]})
  }

  function removeReminder(index: number) {
    nextFocus.current = (reminders[index + 1] ?? reminders[index - 1])?.id ?? 'add'
    onChange({...draft, reminders: reminders.filter((_, i) => i !== index)})
  }

  return <section className="task-schedule" aria-labelledby="schedule-title" ref={section}>
    <h3 id="schedule-title">繰り返しとリマインダー</h3>
    <div className="pair">
      <label>繰り返し<FieldSurface><select id="schedule-repeat" value={repeat.mode}
        onChange={event => updateRepeat({mode: event.currentTarget.value as RepeatDraft['mode']})}>
        {options(repeatOptions)}
      </select></FieldSurface></label>
      <label data-schedule-anchor hidden={repeat.mode === 'none' || repeat.mode === 'monthly'}>
        次回の基準<FieldSurface><select id="schedule-anchor" value={repeat.anchor}
          onChange={event => updateRepeat({anchor: event.currentTarget.value})}>
          {options({0: '前回の予定日', 2: '完了した日時'})}
        </select></FieldSurface>
      </label>
    </div>
    <div className="pair" data-schedule-interval hidden={repeat.mode !== 'custom'}>
      <label>間隔<FieldSurface><input id="schedule-amount" type="number" min="1" step="1"
        disabled={repeat.mode !== 'custom'} value={repeat.amount}
        onChange={event => updateRepeat({amount: event.currentTarget.value})} /></FieldSurface></label>
      <label>間隔の単位<FieldSurface><select id="schedule-unit" value={repeat.unit}
        onChange={event => updateRepeat({unit: event.currentTarget.value})}>{options(units)}</select></FieldSurface></label>
    </div>
    <div className="schedule-reminders">
      {reminders.map((row, index) => {
        const relative = row.kind === 'relative'
        const hasOffset = row.direction !== '0'
        return <div key={row.id} className="schedule-reminder" data-reminder-id={row.id}>
          <div className="schedule-reminder-heading">
            <label>通知の基準<FieldSurface><select data-reminder-kind value={row.kind}
              onChange={event => updateReminder(row.id, {kind: event.currentTarget.value as ReminderDraft['kind']})}>
              {options(reminderKinds)}
            </select></FieldSurface></label>
            <button type="button" data-reminder-remove aria-label="リマインダーを削除"
              onClick={() => removeReminder(index)}>削除</button>
          </div>
          <div data-reminder-absolute hidden={relative}>
            <label>通知日時（ローカル時刻）<FieldSurface><input type="datetime-local" data-reminder-date value={row.date}
              onChange={event => updateReminder(row.id, {date: event.currentTarget.value})} /></FieldSurface></label>
          </div>
          <div data-reminder-relative hidden={!relative}>
            <div className="pair">
              <label>基準日<select data-reminder-base value={row.base}
                onChange={event => updateReminder(row.id, {base: event.currentTarget.value})}>{options(anchors)}</select></label>
              <label>通知のタイミング<select data-reminder-direction value={row.direction}
                onChange={event => updateReminder(row.id, {direction: event.currentTarget.value})}>
                {options({'-1': '前', 0: '同時', 1: '後'})}
              </select></label>
            </div>
            <div className="pair" data-reminder-offset hidden={!hasOffset}>
              <label>基準日との差<input type="number" min="1" step="1" data-reminder-amount
                disabled={!relative || !hasOffset} value={row.amount}
                onChange={event => updateReminder(row.id, {amount: event.currentTarget.value})} /></label>
              <label>差の単位<select data-reminder-unit value={row.unit}
                onChange={event => updateReminder(row.id, {unit: event.currentTarget.value})}>{options(units)}</select></label>
            </div>
          </div>
        </div>
      })}
    </div>
    <ActionButton type="button" id="schedule-add-reminder" onClick={addReminder}>＋ リマインダーを追加</ActionButton>
  </section>
}
