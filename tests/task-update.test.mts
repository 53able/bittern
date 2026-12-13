import assert from 'node:assert/strict'
import { test } from 'node:test'
import { reviseTask, updateTask, ConflictingStatus, type TaskChanges, type TaskStore } from '#dist/tasks/update.js'

type TaskWrite = Parameters<TaskStore['saveWithPlacement']>[1]

const timestamp = '2031-01-03T12:00:00.000Z'
const complete = {fields: {done: true}, schedule: {}}
function recurringTask() {
  const value = reviseTask({
    fields: {title: 'Review', due_date: '2031-01-31T12:00:00.000Z'},
    schedule: {repeat_mode: 1, reminders: [{relative_to: 'due_date', relative_period: -3600}]},
  }, undefined, false, '2031-01-01T00:00:00.000Z')
  return Object.freeze({id: 24, project_id: 8, ...value})
}

test('completion advances the stored occurrence and keeps each entry point’s completion stamp', () => {
  const saved = recurringTask()
  const writes: ({ownerId: number} & TaskWrite)[] = []
  const store: TaskStore = {
    ownedTask() { throw Error('unused') },
    requireProject() {},
    saveWithPlacement(ownerId, write) {
      writes.push({ownerId, ...write})
      return {id: write.previous!.id, project_id: write.projectId, ...write.value}
    },
  }
  const edited = updateTask(store, 7, saved, complete, undefined, false, timestamp)
  assert.equal(writes.length, 1)
  assert.equal(writes[0].reopened, true)
  assert.equal(writes[0].ownerId, 7)
  assert.ok(edited)
  assert.equal(edited.id, saved.id)
  assert.equal(edited.done_at, timestamp)
  assert.equal(edited.due_date, '2031-02-28T12:00:00.000Z')
  assert.equal(edited.reminders?.[0]?.reminder, '2031-02-28T11:00:00.000Z')
  const board = reviseTask(complete, saved, false, timestamp, 'board')
  assert.equal(board.done_at, null)
  assert.equal(board.due_date, edited.due_date)
  assert.equal(saved.reminders?.[0]?.reminder, '2031-01-31T11:00:00.000Z')
})

test('failed or conflicting updates do not modify the task or retry completion', () => {
  const saved = recurringTask()
  let attempts = 0
  const store: TaskStore = {
    ownedTask() { throw Error('unused') },
    requireProject() { throw Error('no access') },
    saveWithPlacement() { attempts++; throw Error('column full') },
  }
  const change = (fields: TaskChanges['fields'], projectId?: number) => updateTask(store, 7, saved, {fields, schedule: {}}, projectId, false, timestamp)
  assert.equal(change({title: saved.title}), null)
  assert.throws(() => change({done: true}, 9), /no access/)
  assert.throws(() => change({done: true, status: 'todo'}), ConflictingStatus)
  assert.equal(attempts, 0)
  assert.throws(() => change({done: true}), /column full/)
  assert.equal(attempts, 1)
  assert.deepEqual(saved, recurringTask())
})
