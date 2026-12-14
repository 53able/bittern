// Run with node tests/sync-browser.mts. Uses one agent-browser profile and an in-memory server.
import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {setTimeout as wait} from 'node:timers/promises'
import {promisify} from 'node:util'
import {createApp} from '../server.mts'
import {authClient, signInPacer, testAuthSecret} from './fixtures/session.mts'
import type {AddressInfo} from 'node:net'

const run = promisify(execFile)
const browserSession = 'sync-' + randomUUID().slice(0, 8)
const list = '#results [data-react-list]'
async function browser(...args: string[]) {
  const {stdout} = await run('agent-browser', ['--session', browserSession, '--json', ...args], {timeout: 15000})
  const result = JSON.parse(stdout)
  assert.ok(result.success, result.error)
  return result.data
}
async function evaluate(script: string) {
  return (await browser('eval', script)).result
}

const server = createApp({dbPath: ':memory:', authSecret: testAuthSecret})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
async function api(method: string, path: string, body?: unknown, token?: string) {
  const response = await fetch(origin + '/api/v2' + path, {
    method,
    headers: {'Content-Type': 'application/json', ...(token && {Authorization: 'Bearer ' + token})},
    body: JSON.stringify(body),
  })
  assert.ok(response.ok, method + ' ' + path + ' returned ' + response.status)
  return response.json()
}
async function register(username: string) {
  const password = randomUUID()
  const token = await authClient(origin).signUp({username, password})
  return {username, password, token}
}
// The page signs in more than 3 times; production limits apply (specs/019-better-auth).
const paceSignIn = signInPacer()
async function login(account: {username: string, password: string}) {
  await browser('fill', '[name=username]', account.username)
  await browser('fill', '[name=password]', account.password)
  await paceSignIn()
  await browser('click', '#login .primary')
  await browser('wait', list + ' .task', '--timeout', '5000')
  // Capture the successful save timestamp in the browser so CLI overhead does not affect latency.
  await evaluate(`(() => {
    const fetchOriginal = window.fetch
    window.syncReadStarts = []
    window.fetch = async (input, options) => {
      const method = options?.method ?? 'GET'
      if (method === 'PATCH' && window.syncFailNextSave) {
        window.syncFailNextSave = false
        throw new TypeError('Simulated temporary save failure')
      }
      if (method === 'GET' && /^\\/api\\/v2\\/(tasks|projects)\\?/.test(input)) {
        window.syncReadStarts.push(Date.now())
        if (window.syncFailNextRead) {
          window.syncFailNextRead = false
          window.syncFailedAt = Date.now()
          throw new TypeError('Simulated temporary network failure')
        }
      }
      const response = await fetchOriginal(input, options)
      if (method !== 'GET' && response.ok && input.includes('/tasks')) window.syncSavedAt = Date.now()
      return response
    }
  })()`)
}

// Observe the actual rendered rows in the background tab, including while an editor is open.
async function observeRow(predicate: string) {
  await evaluate(`(() => {
    window.syncRenderedAt = null
    const observer = new MutationObserver(() => {
      if (!(${predicate})) return
      window.syncRenderedAt = Date.now()
      observer.disconnect()
    })
    observer.observe(document.querySelector('#results'), {childList: true, subtree: true, characterData: true})
  })()`)
}
async function changeAndObserve(tab: string, label: string, act: () => Promise<unknown>, maxDelay = 1000) {
  await evaluate('window.syncSavedAt = null')
  await act()
  await browser('wait', '--fn', 'Number.isFinite(window.syncSavedAt)', '--timeout', '5000')
  const savedAt = await evaluate('window.syncSavedAt')
  await wait(Math.max(0, savedAt + maxDelay + 100 - Date.now()))
  const switchStartedAt = Date.now()
  await browser('tab', tab)
  const renderedAt = await evaluate('window.syncRenderedAt')
  assert.ok(renderedAt && renderedAt < switchStartedAt, label + ' did not update in the background')
  const latency = renderedAt - savedAt
  assert.ok(latency >= 0 && latency <= maxDelay, label + ' took ' + latency + ' ms')
  console.log('PASS ' + label + ' (' + latency + ' ms)')
  return {savedAt, switchStartedAt, latency}
}
async function saveAndObserve(tab: string, label: string, maxDelay?: number) {
  return changeAndObserve(tab, label, async () => {
    await browser('click', '#editor .actions .primary')
    await browser('wait', 'dialog', '--state', 'hidden', '--timeout', '5000')
  }, maxDelay)
}

// Hold a real task response after the server has produced it. Let its companion
// project response through so the renderer can encounter an incomplete refresh.
async function holdWorkspaceRead() {
  await evaluate(`(() => {
    const original = window.fetch
    const gate = window.workspaceRead = {}
    const pause = new Promise(resolve => { gate.release = resolve })
    window.fetch = async (input, options) => {
      const endpoint = new URL(input, location.origin).pathname
      const read = (options?.method ?? 'GET') === 'GET'
      const isTasks = read && endpoint === '/api/v2/tasks'
      const isProjects = read && endpoint === '/api/v2/projects'
      if (isTasks) window.fetch = original
      const response = await original(input, options)
      if (isTasks || isProjects) {
        const {items} = await response.clone().json()
        gate[isTasks ? 'tasks' : 'projects'] = items.map(item => item.title)
      }
      if (isTasks && await pause) throw new TypeError('Workspace task response failed')
      return response
    }
  })()`)
}

async function captureWorkspaceRead(taskTitle: string, projectTitle: string) {
  await browser('wait', '--fn', '!!window.workspaceRead.tasks && !!window.workspaceRead.projects', '--timeout', '5000')
  assert.ok(await evaluate(`window.workspaceRead.tasks.includes(${JSON.stringify(taskTitle)})`))
  assert.ok(await evaluate(`window.workspaceRead.projects.includes(${JSON.stringify(projectTitle)})`))
}

async function releaseWorkspaceRead(fail = false) {
  await evaluate(`(async () => {
    window.workspaceRead.release(${fail})
    // Give the fetch continuation and any resulting React commit time to run.
    await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))
  })()`)
}

async function assertWorkspaceTitles(taskId: string | number, projectId: string | number, taskTitle: string, projectTitle: string) {
  const current = await evaluate(`[
    document.querySelector('[data-task="${taskId}"]')?.textContent,
    document.querySelector('[data-page="${projectId}"]')?.textContent.trim()
  ]`)
  assert.equal(current[0], taskTitle)
  assert.equal(current[1], '▱ ' + projectTitle)
}

try {
  const owner = await register('owner')
  const other = await register('other')
  const project = await api('POST', '/projects', {title: 'Shared view'}, owner.token)
  const destination = await api('POST', '/projects', {title: 'Destination'}, owner.token)
  const task = await api('POST', '/projects/' + project.id + '/tasks', {title: 'Original'}, owner.token)
  const manualTask = await api('POST', '/projects/' + destination.id + '/tasks', {title: 'Before manual refresh'}, owner.token)
  const inbox = (await api('GET', '/projects', undefined, other.token)).items[0]
  await api('POST', '/projects/' + inbox.id + '/tasks', {title: 'Separate account task'}, other.token)

  await browser('open', origin)
  const {tabs} = await browser('tab', 'list')
  const allTab = tabs.find((tab: {active: boolean}) => tab.active).tabId
  await login(owner)
  // A network failure while the new tab reads the user says nothing about the token: it stays.
  await browser('network', 'route', '**/api/v2/user', '--abort')
  await browser('tab', 'new', '--label', 'restored', origin)
  await browser('wait', '--fn', '!document.querySelector("#auth").hidden', '--timeout', '5000')
  assert.ok(await evaluate('localStorage.getItem("token")'), 'the shared token survives a network failure')
  await browser('network', 'unroute', '**/api/v2/user')
  await browser('reload')
  await browser('wait', list + ' .task', '--timeout', '5000')
  console.log('PASS a newly opened tab starts with the last sign-in, also after a network failure')
  // A failed first read of the workspace keeps the session too.
  await browser('network', 'route', '**/api/v2/projects*', '--abort')
  await browser('reload')
  await browser('wait', '--fn', '!!document.querySelector("#workspace") && !document.querySelector("#notice").hidden', '--timeout', '5000')
  assert.ok(await evaluate('sessionStorage.getItem("token") && localStorage.getItem("token")'), 'the tokens survive a failed workspace read')
  await browser('network', 'unroute', '**/api/v2/projects*')
  await browser('reload')
  await browser('wait', list + ' .task', '--timeout', '5000')
  console.log('PASS a failed workspace read keeps the session, and reloading reads it again')
  await browser('tab', 'close', 'restored')
  await browser('tab', allTab)
  // This tab signs in on its own instead of taking over the last sign-in.
  await evaluate('localStorage.removeItem("token")')
  await browser('tab', 'new', '--label', 'other-account', origin)
  await login(other)
  // This tab signs in on its own instead of taking over the last sign-in.
  await evaluate('localStorage.removeItem("token")')
  await browser('tab', 'new', '--label', 'project-list', origin)
  await login(owner)
  await browser('click', '[data-page="' + project.id + '"]')

  const taskSelector = '[data-task="' + task.id + '"]'
  const taskButton = 'document.querySelector(' + JSON.stringify(taskSelector) + ')'
  await browser('click', taskSelector)
  await browser('fill', '#editor textarea[name=description]', 'Unsaved project tab draft')
  await browser('select', '#editor [name=priority]', '4')
  await observeRow(taskButton + '?.textContent === "Renamed in all tasks"')
  await browser('tab', allTab)
  await browser('click', taskSelector)
  await browser('fill', '#editor [name=title]', 'Renamed in all tasks')
  const {savedAt, switchStartedAt} = await saveAndObserve('project-list', 'all tasks → project list')

  assert.equal(await evaluate('document.querySelector("dialog").open'), true)
  assert.equal(await evaluate('document.querySelector("#editor textarea[name=description]").value'),
    'Unsaved project tab draft')
  assert.equal(await evaluate('document.querySelector("#editor [name=priority]").value'), '4')

  // Arm the receiver without taking focus away from the draft in the project tab.
  await browser('tab', allTab)
  await observeRow(taskButton + '?.closest(".row").querySelector(".tag:last-of-type")?.textContent === "P4"')
  await browser('tab', 'project-list')
  const reverse = await saveAndObserve(allTab, 'project list → all tasks')
  const persisted = await api('GET', '/tasks/' + task.id, undefined, owner.token)
  assert.deepEqual([persisted.title, persisted.description, persisted.priority],
    ['Renamed in all tasks', 'Unsaved project tab draft', 4])
  console.log('PASS open editor preserved its draft and saved only changed fields')

  await browser('tab', 'other-account')
  assert.deepEqual(await evaluate('window.syncReadStarts.filter(time => ' +
    `(time >= ${savedAt} && time < ${switchStartedAt}) || ` +
    `(time >= ${reverse.savedAt} && time < ${reverse.switchStartedAt}))`), [])
  assert.equal(await evaluate('document.querySelector("#results .task").textContent'), 'Separate account task')
  console.log('PASS another account in the same profile received neither task data nor a sync refresh')

  await browser('tab', 'project-list')
  await browser('click', taskSelector)
  await browser('fill', '#editor input[name=title]', 'Saved last')
  await observeRow(taskButton + '?.textContent === "Saved first"')
  await browser('tab', allTab)
  await browser('click', taskSelector)
  await browser('fill', '#editor input[name=title]', 'Saved first')
  await saveAndObserve('project-list', 'first edit to the same field synced')
  assert.equal(await evaluate('document.querySelector("#editor input[name=title]").value'), 'Saved last')
  await browser('tab', allTab)
  await observeRow(taskButton + '?.textContent === "Saved last"')
  await browser('tab', 'project-list')
  await saveAndObserve(allTab, 'later save to the same field won')

  await browser('tab', 'project-list')
  await browser('click', taskSelector)
  await browser('fill', '#editor textarea[name=description]', 'Draft during retry')
  await observeRow(taskButton + '?.textContent === "Recovered"')
  await browser('tab', allTab)
  await browser('click', taskSelector)
  await browser('fill', '#editor input[name=title]', 'Recovered')
  await browser('tab', 'project-list')
  await evaluate('window.syncFailNextRead = true')
  await browser('tab', allTab)
  const recovered = await saveAndObserve('project-list', 'temporary read failure recovered automatically', 3500)
  const failedAt = await evaluate('window.syncFailedAt')
  assert.ok(failedAt >= recovered.savedAt, 'The failed read must be triggered by the synchronization')
  assert.ok(recovered.latency >= 900, 'The receiver did not wait for its retry')
  assert.equal(await evaluate('document.querySelector("#editor textarea[name=description]").value'), 'Draft during retry')
  assert.ok(await evaluate('performance.getEntriesByName("bittern-tab-sync-ms").at(-1)?.duration') >= 1000,
    'The browser did not measure the delayed synchronization')

  await browser('tab', allTab)
  await evaluate('window.syncReadStarts = []')
  await browser('tab', 'project-list')
  const failedSaveStart = Date.now()
  await evaluate('window.syncFailNextSave = true')
  await browser('click', '#editor .actions .primary')
  await browser('wait', '--text', 'Simulated temporary save failure', '--timeout', '5000')
  assert.equal(await evaluate('document.querySelector("#editor textarea[name=description]").value'), 'Draft during retry')
  assert.equal((await api('GET', '/tasks/' + task.id, undefined, owner.token)).description, 'Unsaved project tab draft')
  await browser('press', 'Escape')
  await wait(1100)
  const failedSaveEnd = Date.now()
  await browser('tab', allTab)
  assert.deepEqual(await evaluate(`window.syncReadStarts.filter(time => time >= ${failedSaveStart} && time < ${failedSaveEnd})`), [])
  console.log('PASS unsuccessful save kept the draft without invalidating the other tab')

  await browser('tab', 'keep', 'frozen', 'project-list')
  await api('PATCH', '/tasks/' + task.id, {title: 'Updated during suspension'}, owner.token)
  await browser('tab', 'project-list')
  await browser('wait', '--text', 'Updated during suspension', '--timeout', '5000')
  console.log('PASS a suspended tab reloaded its list on return')

  await browser('tab', allTab)
  const listedTask = '[...document.querySelectorAll("#results .task")].find(el => el.textContent === "Created in project")'
  await observeRow(listedTask)
  await browser('tab', 'project-list')
  await browser('fill', '#quick input', 'Created in project')
  await changeAndObserve(allTab, 'new task displayed in all tasks', () => browser('press', 'Enter'))
  const newId = await evaluate(listedTask + '.dataset.task')

  await browser('tab', 'project-list')
  await observeRow('!document.querySelector(\'[data-task="' + newId + '"]\')')
  await browser('tab', allTab)
  await changeAndObserve('project-list', 'completed task hidden in the project list',
    () => browser('click', '[data-check="' + newId + '"]'))

  await observeRow('!' + taskButton)
  await browser('tab', allTab)
  await browser('click', taskSelector)
  await browser('select', '#editor [name=project_id]', String(destination.id))
  await saveAndObserve('project-list', 'moved task left the original project')
  await browser('click', '[data-page="' + destination.id + '"]')
  await browser('wait', taskSelector, '--timeout', '5000')
  await observeRow('!' + taskButton)
  await browser('tab', allTab)
  await browser('click', taskSelector)
  // The data is disposable. Accept the application's confirmation in this tab only.
  await evaluate('window.confirm = () => true')
  await changeAndObserve('project-list', 'deleted task disappeared from the receiving list',
    () => browser('click', '#editor .actions .danger'))

  await evaluate('localStorage.setItem("bittern-tab-sync", "off")')
  // This tab signs in on its own instead of taking over the last sign-in.
  await evaluate('localStorage.removeItem("token")')
  await browser('tab', 'new', '--label', 'manual-list', origin)
  await login(owner)
  const manualSelector = '[data-task="' + manualTask.id + '"]'
  await observeRow('document.querySelector(' + JSON.stringify(manualSelector) + ')?.textContent === "Manual refresh"')
  await browser('tab', allTab)
  await browser('click', manualSelector)
  await browser('fill', '#editor input[name=title]', 'Manual refresh')
  await browser('click', '#editor .actions .primary')
  await browser('wait', 'dialog', '--state', 'hidden', '--timeout', '5000')
  await wait(1100)
  await browser('tab', 'manual-list')
  assert.equal(await evaluate('window.syncRenderedAt'), null)
  await browser('reload')
  await browser('wait', '--text', 'Manual refresh', '--timeout', '5000')
  console.log('PASS with synchronization disabled, manual reload read the current list')

  // This tab has synchronization disabled, so only these local saves trigger reads.
  const manualStar = '[data-star="' + manualTask.id + '"]'
  const renameWorkspace = async (taskTitle: string, projectTitle: string) => {
    await api('PATCH', '/tasks/' + manualTask.id, {title: taskTitle}, owner.token)
    await api('PATCH', '/projects/' + destination.id, {title: projectTitle}, owner.token)
  }
  await renameWorkspace('First fetched task', 'First fetched project')
  await holdWorkspaceRead()
  await browser('click', manualStar)
  await captureWorkspaceRead('First fetched task', 'First fetched project')
  await assertWorkspaceTitles(manualTask.id, destination.id, 'Manual refresh', 'Destination')

  await renameWorkspace('Latest fetched task', 'Latest fetched project')
  await browser('fill', '#quick input', 'Trigger competing refresh')
  await browser('press', 'Enter')
  await browser('wait', '--text', 'Latest fetched task', '--timeout', '5000')
  await releaseWorkspaceRead()
  await assertWorkspaceTitles(manualTask.id, destination.id, 'Latest fetched task', 'Latest fetched project')
  console.log('PASS a delayed response did not overwrite a newer workspace refresh')

  await renameWorkspace('Task behind a failed refresh', 'Project behind a failed refresh')
  await holdWorkspaceRead()
  await browser('click', manualStar)
  await captureWorkspaceRead('Task behind a failed refresh', 'Project behind a failed refresh')
  await releaseWorkspaceRead(true)
  await browser('wait', '--text', 'Workspace task response failed', '--timeout', '5000')
  await assertWorkspaceTitles(manualTask.id, destination.id, 'Latest fetched task', 'Latest fetched project')
  console.log('PASS a failed task response left both previously published lists intact')

  await renameWorkspace('Task from signed-out account', 'Project from signed-out account')
  await holdWorkspaceRead()
  await browser('fill', '#quick input', 'Trigger refresh before logout')
  await browser('press', 'Enter')
  await captureWorkspaceRead('Task from signed-out account', 'Project from signed-out account')
  await browser('click', '#logout')
  await browser('wait', '#login', '--timeout', '5000')
  assert.equal(await evaluate('document.querySelector("#results")'), null)
  await login(other)
  await releaseWorkspaceRead()
  assert.deepEqual(await evaluate('[...document.querySelectorAll("#results .task")].map(row => row.textContent)'),
    ['Separate account task'])
  assert.equal(await evaluate(`document.querySelector('[data-page="${destination.id}"]')`), null)
  console.log('PASS a response from the signed-out session did not update the new account')
} finally {
  await browser('close').catch(() => {})
  server.close()
}
