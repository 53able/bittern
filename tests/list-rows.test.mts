import assert from 'node:assert/strict'
import {test} from 'node:test'
import type {Project, Task} from '#dist/web/models.js'
import {listRow} from '#dist/web/task-list.js'

const project = {id:3,title:'Design',is_archived:false} as Project
const task = {id:8,title:'<Review>',done:false,priority:2,due_date:'2000-01-01',tags:['A'],
  labels:[{title:'B'}],reminders:[{}],is_favorite:true} as Task

test('list row exposes text, metadata and scoped focus eligibility',()=>{
  assert.deepEqual(listRow(task,project,'all',true), {
    id:8,title:'<Review>',done:false,favorite:true,tags:['通知 1','Design','P2','A','B'],
    due:'2000-01-01',late:true,canFocus:true,
  })
  const local = listRow(task,project,3,true)
  assert.equal(local.canFocus,true)
  assert.ok(!local.tags.includes(project.title))
  assert.equal(listRow(task,project,'starred',true).canFocus,false)
  assert.equal(listRow(task,project,'all',false).canFocus,false)
  assert.equal(listRow(task,{...project,is_archived:true},3,true).canFocus,false)
  const done = listRow({...task,done:true},project,'all',true)
  assert.equal(done.canFocus,false)
  assert.equal(done.late,false)
})
