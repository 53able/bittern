import type { Bucket } from './models.js'
import { read, type RpcClient } from './rpc.js'

export function boardApi(client: RpcClient) {
  const views = client.projects[':projectId{[0-9]+}'].views
  const buckets = views[':viewId{[0-9]+}'].buckets
  const bucket = buckets[':bucketId{[0-9]+}']
  const viewParams = (projectId: number, viewId: number) => ({
    projectId: String(projectId), viewId: String(viewId),
  })
  const bucketParams = (projectId: number, viewId: number, bucketId: number) => ({
    ...viewParams(projectId, viewId), bucketId: String(bucketId),
  })

  return {
    buckets(projectId: number, viewId: number, page: number) {
      return read(buckets.tasks.$get({
        param: viewParams(projectId, viewId),
        query: {per_page: '50', page: String(page)},
      }))
    },
    move(projectId: number, viewId: number, bucketId: number, taskId: number) {
      return read(bucket.tasks.$put({
        param: bucketParams(projectId, viewId, bucketId), json: {task_id: taskId},
      }))
    },
    createView(projectId: number, title: string) {
      return read(views.$post({param: {projectId: String(projectId)}, json: {title, view_kind: 'kanban'}}))
    },
    createBucket(projectId: number, viewId: number, title: string) {
      return read(buckets.$post({param: viewParams(projectId, viewId), json: {title}}))
    },
    renameBucket(projectId: number, viewId: number, item: Bucket, title: string) {
      return read(bucket.$put({
        param: bucketParams(projectId, viewId, item.id), json: {title, limit: item.limit, position: item.position},
      }))
    },
  }
}
