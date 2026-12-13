import { boardApi } from './board-api.js'
import { collectPages, createRpc, read } from './rpc.js'
import type { ProjectCreateInput, ProjectPatchInput } from '#server/projects.js'
import type { TaskCreateInput, TaskPatchInput } from '#server/tasks.js'

export { session } from './rpc.js'
export type ApiClient = ReturnType<typeof createApi>

export function createApi(onUnauthorized: () => void, onWrite: () => void) {
  const client = createRpc(onUnauthorized, onWrite)
  const task = client.tasks[':id{[0-9]+}']
  const project = client.projects[':id{[0-9]+}']
  const param = (id: number) => ({id: String(id)})
  return {
    client,
    board: boardApi(client),
    user: () => read(client.user.$get()),
    tasks: () => collectPages(query => read(client.tasks.$get({query}))),
    projects: () => collectPages(query => read(client.projects.$get({query}))),
    notifications: () => collectPages(query => read(client.notifications.$get({query}))),
    task: (id: number) => read(task.$get({param: param(id)})),
    createProject: (json: ProjectCreateInput) => read(client.projects.$post({json})),
    updateProject: (id: number, json: ProjectPatchInput) => read(project.$patch({param: param(id), json})),
    deleteProject: (id: number) => read(project.$delete({param: param(id)})),
    createTask: (projectId: number, json: TaskCreateInput) =>
      read(client.projects[':projectId{[0-9]+}'].tasks.$post({param: {projectId: String(projectId)}, json})),
    updateTask: (id: number, json: TaskPatchInput) => read(task.$patch({param: param(id), json})),
    deleteTask: (id: number) => read(task.$delete({param: param(id)})),
  }
}
