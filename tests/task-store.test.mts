import assert from 'node:assert/strict'
import { test } from 'node:test'
import { openDatabase, createLookups } from '#dist/server/database.js'
import { createTaskStore } from '#dist/server/task-store.js'
import { createViews } from '#dist/boards/views.js'
import { reviseTask } from '#dist/tasks/update.js'
import type { Context, Task } from '#dist/server/context.js'

test('SQLite rolls back the task and its placement together when a column write fails', t => {
  const db = openDatabase(':memory:')
  t.after(() => db.close())
  const lookups = createLookups(db)
  const now = () => '2031-01-03T12:00:00.000Z'
  // reject, pagination and updatedTask are only used by request handlers, which this test does not call.
  const ctx = {...lookups, now, presentTask: (task: Task) => task} as Context
  const board = createViews(ctx)
  const store = createTaskStore(ctx, board.syncTask)
  db.exec(`
    INSERT INTO users (id, username, email, password_hash, created) VALUES(1, 'exhibit', 'exhibit@example.org', 'fixture', '2031-01-01');
    INSERT INTO projects VALUES(1, 1, NULL, '{"title":"Gallery"}');
  `)
  const value = reviseTask({fields: {title: 'Frame'}, schedule: {}}, undefined, false, now())
  const previous = store.saveWithPlacement(1, {projectId: 1, previous: null, value, reopened: false})
  const placements = () => db.prepare('SELECT * FROM view_task_buckets ORDER BY view_id').all()
  const before = placements()
  assert.ok(before.length)
  db.exec(`CREATE TRIGGER fail_after_placement AFTER UPDATE ON view_task_buckets
    BEGIN SELECT RAISE(ABORT, 'placement failed'); END`)
  const done = reviseTask({fields: {done: true}, schedule: {}}, previous, false, now())
  assert.throws(() => store.saveWithPlacement(1, {projectId: 1, previous, value: done, reopened: false}),
    /placement failed/)
  assert.deepEqual(lookups.task(1, previous.id), previous)
  assert.deepEqual(placements(), before)
  assert.equal(db.isTransaction, false)
})
