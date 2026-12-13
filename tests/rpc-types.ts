// Compile only. A widened contract makes its @ts-expect-error unused.
import type { RpcClient } from '../src/web/rpc.js'
import { read } from '../src/web/rpc.js'
import type { Task, Project } from '../src/web/models.js'

declare const client: RpcClient
const query = {page:'1',per_page:'100'}
const task = client.tasks[':id{[0-9]+}']
const param = {id:'3'}
const projects: Project[] = (await read(client.projects.$get({query}))).items
;(await read(client.tasks.$get({query}))).items satisfies Task[]
const user = await read(client.user.$get())
user.username satisfies string
projects[0].views[0].id satisfies number
const changed = await task.$patch({param,json:{done:false,priority:0,due_date:null}})
if (changed.status === 200) {
  await changed.json() satisfies Task
} else {
  changed.status satisfies 304
}
await read(task.$delete({param})) satisfies undefined
const details = client.tasks[':taskId{[0-9]+}']
const taskId = '1'
await details.attachments.$post({param:{taskId},form:{files:[new File([], 'sample.txt')]}})
await details.relations.$post({param:{taskId},json:{other_task_id:2,relation_kind:'related'}})
await client.projects[':projectId{[0-9]+}'].views[':viewId{[0-9]+}'].buckets.tasks.$get({
  param:{projectId:'1',viewId:'2'},query,
})
// @ts-expect-error unknown route
client.notARoute.$get()
// @ts-expect-error fallback 405 must not expose POST
task.$post({param})
// @ts-expect-error missing task ID
task.$get({})
// @ts-expect-error credentials require a password
client.login.$post({json:{username:'test'}})
// @ts-expect-error wire query values are strings
client.projects.$get({query:{page:1}})
// @ts-expect-error booleans are not strings
task.$patch({param,json:{done:'false'}})
// @ts-expect-error a new task needs a title
client.projects[':projectId{[0-9]+}'].tasks.$post({param:{projectId:'1'},json:{priority:2}})
// @ts-expect-error a project name must be a string
client.projects[':id{[0-9]+}'].$patch({param,json:{title:1}})
// @ts-expect-error invalid status response property
user.password
// @ts-expect-error response must retain decorated project fields and reject typos
;(await read(client.projects.$get({query}))).items[0].viewz
// @ts-expect-error the view ID is required
client.projects[':projectId{[0-9]+}'].views[':viewId{[0-9]+}'].buckets.tasks.$get({param:{projectId:'1'},query})
// @ts-expect-error notifications use a boolean
client.notifications[':id{[0-9]+}'].$put({param,json:{read:'yes'}})
// @ts-expect-error supported relation kinds are constrained
details.relations.$post({param:{taskId},json:{other_task_id:2,relation_kind:'typo'}})
// @ts-expect-error files cannot be uploaded as strings
details.attachments.$post({param:{taskId},form:{files:['not a file']}})
// @ts-expect-error attachment ID is required
details.attachments[':fileId{[0-9]+}'].$get({param:{taskId}})
// @ts-expect-error replacing a project requires its title
client.projects[':id{[0-9]+}'].$put({param,json:{is_archived:false}})
// @ts-expect-error replacing a task requires its title
task.$put({param,json:{priority:0}})
// @ts-expect-error the reminder offset is numeric
task.$patch({param,json:{reminders:[{relative_period:'0'}]}})
// @ts-expect-error registration requires an email
client.register.$post({json:{username:'test',password:'test'}})
