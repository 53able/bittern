import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checked, title } from '#dist/server/validation.js'
import { RequestError } from '#dist/server/http.js'
import { taskChanges } from '#dist/server/task-input.js'

test('checked returns transformed data and only the public error', () => {
  assert.equal(checked(title, '  hello  ', 422, 'bad title'), 'hello')
  assert.throws(() => checked(title, {}, 422, 'bad title'),
    error => error instanceof RequestError && error.status === 422 && error.message === 'bad title')
})

test('field validation preserves date and tag error precedence', () => {
  const parse = (input: Record<string, unknown>) => taskChanges(input, false).fields
  assert.deepEqual(parse({ tags: [' a ', 'a'], due_date: '' }), { tags: ['a'], due_date: null })
  assert.throws(() => parse({ tags: Array(31).fill('') }), /up to 30 labels/)
  assert.throws(() => parse({ tags: [null] }), /tag must be between 1 and 40/)
  assert.throws(() => parse({ due_date: '2026-02-30' }), /due_date is invalid/)
  assert.throws(() => parse({ due_date: 0 }), /due_date must be an ISO date or null/)
})
