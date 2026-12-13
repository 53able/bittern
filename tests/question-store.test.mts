import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { TestContext } from 'node:test'
import type { Task } from '#dist/web/models.js'
import { questionStore } from '#dist/web/question-store.js'

function fixture(t: TestContext) {
  const records = new Map<string, string>()
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', {configurable:true, value:{
    getItem: (key: string) => records.get(key) ?? null,
    setItem: (key: string, data: string) => records.set(key, data),
    removeItem: (key: string) => records.delete(key),
  }})
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous)
    else Reflect.deleteProperty(globalThis, 'localStorage')
  })
  return questionStore(1)
}

test('question cleanup only applies to the observed task occurrence and revision', t => {
  const store = fixture(t)
  for (const id of [1,2,3,4,5]) store.write(id, null, '', 'original')
  const before = store.snapshot()
  store.write(4, null, before.get(4)!, 'newer') // id 4 was written before the snapshot
  store.write(6, null, '', 'after refresh started')
  store.reconcile(before, [
    {id:1,done:true}, {id:2,done:false,done_at:'2030-01-01T00:00:00Z'},
    {id:5,done:false,done_at:null},
  ] as Task[])
  assert.deepEqual([...store.read().keys()], [4,5,6])
  assert.equal(store.read().get(4)?.text, 'newer')
  store.remove(5)
  assert.equal(store.read().has(5), false)
})

test('competing edits, erasure and a second change cannot silently overwrite a question', t => {
  const store = fixture(t)
  const other = questionStore(1)
  const first = store.write(7, null, '', 'original').latest
  assert.ok(first)
  const conflict = other.write(7, null, '', 'draft')
  assert.equal(conflict.conflict, true)
  assert.ok(conflict.latest)
  assert.equal(conflict.latest.text, first.text)
  store.write(7, null, first.version, '')
  const changed = other.write(7, null, conflict.latest.version, 'draft')
  assert.equal(changed.conflict, true)
  assert.ok(changed.latest)
  assert.equal(changed.latest.text, '')
  assert.equal(other.write(7, null, changed.latest.version, 'draft').conflict, false)
  assert.equal(store.read().get(7)?.text, 'draft')
  assert.equal(questionStore(2).read().size, 0)
})

test('an unreadable question record is never overwritten by a new edit', t => {
  const store = fixture(t)
  localStorage.setItem(store.key, 'invalid')
  assert.throws(() => store.write(2, null, '', 'new'))
  assert.equal(localStorage.getItem(store.key), 'invalid')
})
