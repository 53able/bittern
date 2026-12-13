import assert from 'node:assert/strict'
import test from 'node:test'
import { createTabSync } from '#dist/web/tab-sync.js'


function harness(refresh: () => Promise<void>) {
  const pending = new Map<symbol, { retry: () => void, delay: number }>()
  const measures: number[] = []
  let now = 100
  const sync = createTabSync({
    refresh,
    now: () => now,
    measure: elapsed => measures.push(elapsed),
    schedule(retry, delay) {
      const id = Symbol()
      pending.set(id, { retry, delay })
      return () => pending.delete(id)
    },
  })
  return { sync, pending, measures, setTime(value: number) { now = value } }
}

test('coalesces messages arriving during a refresh and measures the freshest save', async () => {
  const first = Promise.withResolvers<void>()
  let reads = 0
  const { sync, measures } = harness(async () => {
    if (++reads === 1) await first.promise
  })
  assert.equal(sync.receive('invalid'), undefined)
  assert.equal(reads, 0)
  const initial = sync.receive(91)
  await sync.receive(92)
  await sync.receive(95)
  assert.equal(reads, 1)
  first.resolve()
  await initial
  assert.equal(reads, 2)
  assert.deepEqual(measures, [9, 5])
})

test('backs off failed reads, retains the original save time and resets the delay after success', async () => {
  let healthy = false
  let reads = 0
  const { sync, pending, measures, setTime } = harness(async () => {
    reads++
    if (!healthy) throw Error('temporary network failure')
  })
  await sync.receive(70)
  assert.equal([...pending.values()][0].delay, 1000)
  for (const delay of [2000, 4000, 8000, 16000, 30000, 30000]) {
    const [{ retry }] = pending.values()
    retry()
    await Promise.resolve()
    assert.equal(pending.size, 1)
    assert.equal([...pending.values()][0].delay, delay)
  }
  assert.equal(reads, 7)
  assert.deepEqual(measures, [])
  healthy = true
  setTime(30000)
  const [{ retry }] = pending.values()
  retry()
  await Promise.resolve()
  assert.equal(pending.size, 0)
  assert.deepEqual(measures, [29930])
  healthy = false
  await sync.resume()
  assert.equal([...pending.values()][0].delay, 1000)
})

test('cancels a queued retry and does no further work after unsubscribe', async () => {
  let reads = 0
  const { sync, pending, measures } = harness(async () => {
    reads++
    throw Error('offline')
  })
  await sync.receive(50)
  const [{ retry }] = pending.values()
  sync.stop()
  assert.equal(pending.size, 0)
  retry()
  await sync.receive(55)
  await sync.resume()
  assert.equal(reads, 1)
  assert.deepEqual(measures, [])
})

test('stopping in flight prevents metrics, follow-up reads and retries', async () => {
  const first = Promise.withResolvers<void>()
  let reads = 0
  const { sync, pending, measures } = harness(async () => {
    reads++
    await first.promise
  })
  const initial = sync.receive(91)
  await sync.receive(92)
  sync.stop()
  first.resolve()
  await initial
  assert.equal(reads, 1)
  assert.equal(pending.size, 0)
  assert.deepEqual(measures, [])
})
