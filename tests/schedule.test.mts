import assert from 'node:assert/strict'
import test from 'node:test'
import type { TaskValue } from '#dist/tasks/model.js'
import { applySchedule } from '../schedule.mts'

const day = 86400
const fixedNow = '2026-12-12T14:30:00.000Z'
const reject = (status: number, message: string) => { throw Object.assign(new Error(message), { status }) }
const emptyTask = { done: false, done_at: null, status: 'todo', due_date: null, start_date: null, end_date: null }

function save(input: Record<string, unknown>, existing: TaskValue | null = null, replace = false) {
  const task = { ...emptyTask, ...(replace ? {} : existing), ...input } as TaskValue
  if (input.status === 'done') task.done = true
  if (task.done) task.status = 'done'
  task.done_at = task.done ? existing?.done_at ?? fixedNow : null
  const repeated = applySchedule(task, input, existing as TaskValue | undefined, replace, reject, () => fixedNow)
  return { task, repeated }
}

test('fixed interval catches up stale dates separately and leaves a fresh completion time', () => {
  const { task: original } = save({
    repeat_after: day,
    due_date: '2024-01-01T18:00:00.000Z',
    start_date: '2024-01-01T09:00:00.000Z',
    end_date: '2024-01-02T10:00:00.000Z',
    reminders: [
      { reminder: '2024-01-02T08:00:00Z' },
      { relative_to: 'due_date', relative_period: -3600 },
    ],
  })
  const { task: advanced, repeated } = save({ status: 'done' }, original)
  assert.equal(repeated, true)
  assert.equal(advanced.done, false)
  assert.equal(advanced.status, 'todo')
  assert.equal(advanced.done_at, fixedNow)
  assert.equal(advanced.due_date, '2026-12-12T18:00:00.000Z')
  assert.equal(advanced.start_date, '2026-12-13T09:00:00.000Z')
  assert.equal(advanced.end_date, '2026-12-13T10:00:00.000Z')
  assert.deepEqual(advanced.reminders?.map(entry => entry.reminder), [
    '2026-12-12T17:00:00.000Z', '2026-12-13T08:00:00.000Z',
  ])
  assert.equal(save({ title: 'Edited' }, advanced).task.done_at, fixedNow)
})

test('monthly repeat clamps leap-month days and retains the task duration', () => {
  const { task: original } = save({
    repeat_mode: 1,
    due_date: '2020-01-31T06:00:00.000Z',
    start_date: '2020-01-30T12:00:00.000Z',
    end_date: '2020-02-01T18:00:00.000Z',
    reminders: [{ reminder: '2020-01-29T05:00:00Z' }],
  })
  const { task: advanced } = save({ done: true }, original)
  assert.equal(advanced.repeat_after, 0)
  assert.equal(advanced.due_date, '2020-02-29T06:00:00.000Z')
  assert.equal(advanced.start_date, '2020-02-29T12:00:00.000Z')
  assert.equal(advanced.end_date, '2020-03-02T18:00:00.000Z')
  assert.equal(advanced.reminders?.[0]?.reminder, '2020-02-29T05:00:00.000Z')
})

test('completion-based repeat moves the saved dates and the reminder series to the completion time', () => {
  const { task: original } = save({
    repeat_after: day,
    repeat_mode: 2,
    due_date: '2031-01-31T06:00:00.000Z',
    start_date: '2031-01-30T12:00:00.000Z',
    end_date: '2031-02-01T18:00:00.000Z',
    reminders: [
      { reminder: '2031-01-30T05:00:00Z' },
      { reminder: '2031-01-30T06:00:00Z' },
      { relative_to: 'due_date', relative_period: -1800 },
    ],
  })
  const { task: advanced } = save({ done: true }, original)
  assert.equal(advanced.due_date, '2026-12-13T14:30:00.000Z')
  assert.equal(advanced.start_date, '2026-12-12T20:30:00.000Z')
  assert.equal(advanced.end_date, '2026-12-15T02:30:00.000Z')
  assert.deepEqual(advanced.reminders?.map(entry => entry.reminder), [
    '2026-12-13T14:00:00.000Z', '2026-12-13T14:30:00.000Z', '2026-12-13T15:30:00.000Z',
  ])
})

test('repeat settings changed during completion apply to the next occurrence', () => {
  const due = '2031-01-31T06:00:00.000Z'
  const { task: original } = save({ due_date: due, repeat_after: day })
  const { task: advanced } = save({
    done: true, due_date: '2031-02-10T06:00:00.000Z', repeat_after: 0,
  }, original)
  assert.equal(advanced.repeat_after, 0)
  assert.equal(advanced.due_date, '2031-02-01T06:00:00.000Z')
  assert.equal(save({ done: true }, advanced).task.done, true)
  assert.equal(save({ done: true, repeat_after: day }, save({ due_date: due }).task).task.done, true)
  assert.equal(save({ done: true, repeat_after: day }).task.done, true)
})

test('reminders re-anchor on date edits, deduplicate by instant and clear on request', () => {
  const reminders = [
    { reminder: '2031-01-31T06:00:00Z' },
    { relative_to: 'due_date', relative_period: 0 },
    { relative_to: 'start_date', relative_period: -3600 },
  ]
  const { task: original } = save({ due_date: '2031-01-31T06:00:00.000Z', reminders })
  assert.equal(original.reminders?.length, 2)
  assert.deepEqual(original.reminders?.[0], { reminder: null, relative_to: 'start_date', relative_period: -3600 })
  const { task: edited } = save({
    due_date: '2031-02-01T05:00:00.000Z', start_date: '2031-02-01T02:00:00.000Z',
  }, original)
  assert.deepEqual(edited.reminders?.map(entry => entry.reminder), [
    '2031-02-01T01:00:00.000Z', '2031-02-01T05:00:00.000Z',
  ])
  assert.equal(save({ reminders: [] }, edited).task.reminders, null)
  assert.equal(save({ title: 'Replacement' }, edited, true).task.reminders, null)
})

test('rejects malformed intervals and reminder inputs with the observed status codes', () => {
  assert.throws(() => save({ repeat_after: -1 }), { status: 422 })
  assert.throws(() => save({ reminders: [{ reminder: '2031-01-31' }] }), { status: 422 })
  assert.throws(() => save({ reminders: [{ reminder: '2031-02-30T06:00:00Z' }] }), { status: 422 })
  assert.throws(() => save({ reminders: [{ relative_to: 'bad-date', relative_period: 1 }] }), { status: 400 })
  assert.equal(save({ done: true }, save({ repeat_mode: 4, repeat_after: day }).task).task.done, true)
})
