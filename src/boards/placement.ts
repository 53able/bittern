interface PlacementView {
  default_bucket_id: number
  done_bucket_id: number
  initial_doing_bucket_id?: number
}

interface BucketRef {
  id: number
}

interface PlacementTask {
  done: boolean
  status: 'todo' | 'doing' | 'done'
}

export function defaultBucket(view: PlacementView, buckets: readonly BucketRef[]): number {
  // A view may lose its configured default when that bucket is deleted.
  return buckets.find(bucket => bucket.id === view.default_bucket_id)?.id ?? buckets[0]?.id ?? 0
}

export function effectiveBucket(
  view: PlacementView, buckets: readonly BucketRef[], task: PlacementTask, assignment?: number,
): number {
  if (assignment !== undefined) return assignment
  if (task.done && view.done_bucket_id) return view.done_bucket_id
  const initialDoing = view.initial_doing_bucket_id
  if (task.status === 'doing' && initialDoing !== undefined && buckets.some(bucket => bucket.id === initialDoing)) {
    return initialDoing
  }
  return defaultBucket(view, buckets)
}

export function targetBucket(
  view: PlacementView, buckets: readonly BucketRef[], task: PlacementTask, oldTask: PlacementTask | null | undefined,
  hasAssignment: boolean, explicitBucketId: number, reopened: boolean,
): number | undefined {
  let target: number | undefined
  if (reopened) target = defaultBucket(view, buckets)
  else if (task.done && (!hasAssignment || !oldTask?.done) && view.done_bucket_id) target = view.done_bucket_id
  else if (buckets.some(bucket => bucket.id === explicitBucketId)) target = explicitBucketId
  else if (oldTask && !task.done && (oldTask.done || (oldTask.status === 'doing' && task.status === 'todo'))) {
    target = defaultBucket(view, buckets)
  } else if (task.status === 'doing' && oldTask?.status !== 'doing' && view.initial_doing_bucket_id) {
    target = view.initial_doing_bucket_id
  } else if (!hasAssignment) {
    target = defaultBucket(view, buckets)
  }
  return target && buckets.some(bucket => bucket.id === target) ? target : undefined
}

export function bucketStatus(
  view: PlacementView, bucketId: number, carryDone = false,
): PlacementTask {
  const done = bucketId === view.done_bucket_id || carryDone
  return {
    done,
    status: done ? 'done' : bucketId === view.initial_doing_bucket_id ? 'doing' : 'todo',
  }
}
