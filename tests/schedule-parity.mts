import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { readFileSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { authClient, testAuthSecret } from './fixtures/session.mts'

const referencePort = Number(process.env.BITTERN_SCHEDULE_REFERENCE_PORT ?? 34758)
const fixture = new URL('../docs/schedule-v2.json', import.meta.url)
const day = 86400

interface TaskBody {
  id: number
  title: string
  description: string
  priority: number
  done: boolean
  done_at?: string | null
  repeat_mode: number
  repeat_after: number
  due_date?: string | null
  start_date?: string | null
  end_date?: string | null
  reminders?: { reminder?: string | null, relative_period?: number, relative_to?: string }[] | null
}
interface Bucket { id: number, title: string, tasks?: { id: number }[] }
// Fields a step projection reads from a response body, across the endpoints exercised below.
interface Reply extends TaskBody {
  bucket_id: number
  bucket?: { title: string }
  task: TaskBody
  items: Bucket[]
}
interface TraceEntry { case: string, status: number, task?: unknown }

function timestamp(value: string | null | undefined) {
  if (value == null || value.startsWith('0001-01-01T00:00:00')) return null
  const time = Date.parse(value)
  assert(Number.isFinite(time), `Invalid timestamp ${value}`)
  return time
}

function taskProjection(task: TaskBody, expectedId: number, relativeClock = false) {
  const completed = timestamp(task.done_at)
  if (relativeClock) assert.notEqual(completed, null, 'completion time is required')
  function date(value: string | null | undefined) {
    const time = timestamp(value)
    if (time === null) return null
    // The reference writes subsecond completion timestamps and truncates them on reread.
    return relativeClock ? Math.round((time - (completed as number)) / 1000) : new Date(time).toISOString()
  }
  const reminders = (task.reminders ?? []).map(reminder => ({
    time: date(reminder.reminder),
    offset: reminder.relative_period ?? 0,
    anchor: reminder.relative_to || '',
  }))
  reminders.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b), 'en'))
  return {
    sameTask: task.id === expectedId,
    title: task.title,
    description: task.description,
    priority: task.priority,
    done: task.done,
    completionRecorded: completed !== null,
    repeatMode: task.repeat_mode,
    repeatAfter: task.repeat_after,
    due: date(task.due_date),
    start: date(task.start_date),
    end: date(task.end_date),
    reminders,
  }
}

// Accounts are not part of the recorded trace. Upstream signs up through /api/v2;
// Bittern moved accounts to /api/auth (specs/018-better-auth).
async function connect(port: number, upstream = false) {
  let token: string | undefined
  async function request(method: string, path: string, body?: unknown) {
    const response = await fetch(`http://127.0.0.1:${port}/api/v2${path}`, {
      method,
      signal: AbortSignal.timeout(5000),
      redirect: 'error',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    })
    const raw = await response.text()
    assert(response.status !== 429 && response.status < 500, `${method} ${path}: HTTP ${response.status}`)
    return { status: response.status, data: raw ? JSON.parse(raw) : null }
  }
  const username = 'schedule' + randomUUID().slice(0, 8)
  const password = randomUUID()
  if (upstream) {
    const register = await request('POST', '/register', { username, password, email: `${username}@example.org` })
    assert.equal(register.status, 201)
    const login = await request('POST', '/login', { username, password })
    assert.equal(login.status, 200)
    token = login.data.token
  } else {
    const origin = `http://127.0.0.1:${port}`
    token = await authClient(origin, (path, init) => fetch(origin + path, { ...init, signal: AbortSignal.timeout(5000), redirect: 'error' }))
      .signUp({ username, password })
  }
  assert.equal(typeof token, 'string')
  return request
}

async function exercise(request: Awaited<ReturnType<typeof connect>>) {
  const trace: TraceEntry[] = []
  async function step(name: string, method: string, path: string, body?: unknown, project?: (data: Reply) => unknown) {
    const { status, data } = await request(method, path, body)
    const entry: TraceEntry = { case: name, status }
    if (project && status >= 200 && status < 300) entry.task = project(data)
    trace.push(entry)
    return data
  }

  const project = await step('create project', 'POST', '/projects', { title: 'Schedule comparison' })
  assert(Number.isInteger(project.id), 'project creation failed')
  const endpoint = `/projects/${project.id}/tasks`
  const dates = {
    due_date: '2090-01-31T12:00:00Z',
    start_date: '2090-01-30T12:00:00Z',
    end_date: '2090-02-02T12:00:00Z',
  }
  const relative = { relative_to: 'due_date', relative_period: -1800 }
  const absolute = { reminder: '2090-01-30T12:00:00Z' }
  const scenarios = [
    { name: 'fixed interval', mode: 0, interval: day, reminders: [relative, absolute] },
    { name: 'monthly', mode: 1, interval: 0, reminders: [relative, absolute] },
    { name: 'after completion', mode: 2, interval: day, reminders: [absolute] },
  ]

  for (const scenario of scenarios) {
    const { name, mode, interval, reminders } = scenario
    const initial = await step(`${name}: create`, 'POST', endpoint, {
      title: name,
      description: 'Keep existing details',
      priority: 3,
      ...dates,
      repeat_mode: mode,
      repeat_after: interval,
      reminders,
    }, task => taskProjection(task, task.id))
    assert(Number.isInteger(initial.id), `${name}: task creation failed`)
    const taskPath = `/tasks/${initial.id}`
    const fixed = (task: TaskBody) => taskProjection(task, initial.id)
    const advanced = (task: TaskBody) => taskProjection(task, initial.id, mode === 2)
    await step(`${name}: edit title`, 'PATCH', taskPath, { title: `${name} revised` }, fixed)
    await step(`${name}: complete`, 'PATCH', taskPath, { done: true }, advanced)
    await step(`${name}: reread`, 'GET', taskPath, undefined, advanced)
  }

  const reminderTask = await step('relative reminder: create', 'POST', endpoint, {
    title: 'Move the deadline',
    due_date: dates.due_date,
    reminders: [relative, absolute],
  }, task => taskProjection(task, task.id))
  assert(Number.isInteger(reminderTask.id), 'relative reminder task creation failed')
  const reminderPath = `/tasks/${reminderTask.id}`
  const changed = (task: TaskBody) => taskProjection(task, reminderTask.id)
  await step('relative reminder: change deadline', 'PATCH', reminderPath,
    { due_date: '2090-02-04T10:00:00Z' }, changed)
  await step('relative reminder: clear all', 'PATCH', reminderPath, { reminders: [] }, changed)
  await step('relative reminder: reread', 'GET', reminderPath, undefined, changed)
  await step('negative interval', 'POST', endpoint, { title: 'Invalid interval', repeat_after: -1 })
  await step('unknown reminder anchor', 'POST', endpoint,
    { title: 'Invalid reminder', reminders: [{ ...relative, relative_to: 'unknown' }] })

  const board = project.views.find((view: { view_kind: string }) => view.view_kind === 'kanban')
  const columns = `/projects/${project.id}/views/${board.id}/buckets`
  const buckets = await step('board: list columns', 'GET', columns)
  const doneBucket = buckets.items.find((bucket: Bucket) => bucket.title === 'Done')
  const defaultBucket = buckets.items.find((bucket: Bucket) => bucket.title === 'To-Do')
  const boardTask = await step('board: create repeating task', 'POST', endpoint,
    { title: 'Weekly check', due_date: dates.due_date, repeat_after: 7 * day },
    task => taskProjection(task, task.id))
  assert(Number.isInteger(boardTask.id), 'board task creation failed')
  await step('board: move to done', 'PUT', `${columns}/${doneBucket.id}/tasks`, { task_id: boardTask.id },
    response => ({
      returnedToDefault: response.bucket_id === defaultBucket.id,
      requestedColumn: response.bucket?.title,
      task: taskProjection(response.task, boardTask.id),
    }))
  await step('board: reread membership', 'GET', `${columns}/tasks`, undefined,
    response => response.items.filter(bucket => bucket.tasks?.some(task => task.id === boardTask.id))
      .map(bucket => bucket.title))
  await step('board: reread task', 'GET', `/tasks/${boardTask.id}`, undefined,
    task => taskProjection(task, boardTask.id))
  await step('delete project', 'DELETE', `/projects/${project.id}`)
  return trace
}

if (process.argv.includes('--record')) {
  const response = await fetch(`http://127.0.0.1:${referencePort}/api/v1/info`, { signal: AbortSignal.timeout(5000) })
  assert.equal(response.status, 200)
  assert.equal((await response.json()).version, 'v2.8.0')
  const request = await connect(referencePort, true)
  const first = await exercise(request)
  assert.deepEqual(await exercise(request), first)
  writeFileSync(fixture, JSON.stringify(first, null, 2) + '\n')
  console.log(`${first.length} scheduling responses recorded twice against Vikunja v2.8.0`)
} else {
  const { createApp } = await import('../server.mts')
  const server = createApp({ dbPath: ':memory:', authSecret: testAuthSecret })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const expected = JSON.parse(readFileSync(fixture, 'utf8'))
    const actual = await exercise(await connect((server.address() as AddressInfo).port))
    assert.equal(actual.length, expected.length)
    for (const [index, entry] of expected.entries()) assert.deepEqual(actual[index], entry, entry.case)
    if (process.argv.includes('--json')) console.log(JSON.stringify(actual))
    else console.log(`${actual.length} scheduling responses match Vikunja v2.8.0`)
  } finally {
    server.close()
  }
}
