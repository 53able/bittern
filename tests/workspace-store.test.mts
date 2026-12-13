import assert from 'node:assert/strict'
import {test} from 'node:test'
import type {Notification, WorkspaceData} from '#dist/web/models.js'
import {createWorkspaceStore} from '#dist/web/workspace-store.js'

const data = {projects:[{id:5}],tasks:[{id:12,project_id:5}]} as WorkspaceData
const notices = [{id:3}] as Notification[]

test('late writes from a previous workspace cannot populate a new login',()=>{
  const previous = createWorkspaceStore()
  const current = createWorkspaceStore()
  const initial = current.getState()
  previous.getState().publish(data)
  previous.getState().replaceNotices(notices)
  assert.equal(current.getState(),initial)
  assert.deepEqual(initial.data,{projects:[],tasks:[]})
  assert.deepEqual(initial.notices,[])
})

test('one update publishes projects and tasks together without changing notifications',()=>{
  const store = createWorkspaceStore()
  store.getState().replaceNotices(notices)
  const changes: WorkspaceData[] = []
  const unsubscribe = store.subscribe(state=>changes.push(state.data))
  store.getState().publish(data)
  unsubscribe()
  assert.deepEqual(changes,[data])
  assert.equal(store.getState().notices,notices)
})

test('an inbox update preserves the board dependency and the previous snapshot',()=>{
  const store = createWorkspaceStore()
  store.getState().publish(data)
  const previous = store.getState()
  store.getState().replaceNotices(notices)
  assert.equal(store.getState().data,previous.data)
  assert.deepEqual(previous.notices,[])
  assert.equal(store.getState().notices,notices)
})
