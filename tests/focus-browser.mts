// Run against the current build with node tests/focus-browser.mts.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { promisify } from 'node:util'
import { createApp } from '../server.mts'
import { authClient, signInPacer, testAuthSecret } from './fixtures/session.mts'
import type { AddressInfo } from 'node:net'

const run = promisify(execFile)
const browserSession = 'focus-' + randomUUID().slice(0, 8)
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
const element = (selector: string) => 'document.querySelector(' + JSON.stringify(selector) + ')'
const value = (selector: string) => evaluate(element(selector) + '?.value')
const visible = async (selector: string) => Boolean(await evaluate(element(selector) + '?.getClientRects().length'))
const text = (selector: string) => evaluate(element(selector) + '?.textContent?.trim()')
const state = (selector: string, status = 'visible') => browser('wait', '--fn',
  (status === 'hidden' ? '!' : '!!') + element(selector) + '?.getClientRects().length', '--timeout', '5000')
const untilText = (selector: string, expected: string) => browser('wait', '--fn',
  element(selector) + '?.textContent?.trim() === ' + JSON.stringify(expected), '--timeout', '5000')
const click = (selector: string) => browser('click', selector)
const row = (task: {id: string | number}) => '[data-task="' + task.id + '"]'
const choose = (task: {id: string | number}) => click('[data-focus="' + task.id + '"]')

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
  await browser('fill', '#login [name=username]', account.username)
  await browser('fill', '#login [name=password]', account.password)
  await paceSignIn()
  await click('#login .primary')
  await state(list + ' .task')
}
async function expectFocus(task: {title: string}) {
  await state('#focusPanel')
  await untilText('#focusTitle', task.title)
  assert.equal(await visible('#results'), false)
}
async function expectList() {
  await state('#focusPanel', 'hidden')
  await state('#results')
}
async function expectComparison(current: {title: string}, candidate: {title: string}) {
  await state('#focusSwitchConfirm')
  await untilText('#focusCurrentTitle', current.title)
  await untilText('#focusCandidateTitle', candidate.title)
}

try {
  const owner = await register('focus-owner')
  const other = await register('focus-other')
  const project = await api('POST', '/projects', {title: '展示の準備'}, owner.token)
  const addTask = (body: object) => api('POST', '/projects/' + project.id + '/tasks', body, owner.token)
  const getTask = (task: {id: string | number}) => api('GET', '/tasks/' + task.id, undefined, owner.token)
  const draft = await addTask({title: '展示の原稿を書く', due_date: '2091-01-15'})
  const draftBefore = await getTask(draft)
  const reminder = await addTask({title: '急ぎの写真を確認', reminders: [{reminder: '2020-01-01T12:00:00Z'}]})
  const repeat = await addTask({title: '毎週の展示点検', due_date: '2091-01-15', repeat_after: 604800})
  const inbox = (await api('GET', '/projects', undefined, other.token)).items[0]
  await api('POST', '/projects/' + inbox.id + '/tasks', {title: '別アカウントの作業'}, other.token)

  await browser('open', origin)
  const {tabs} = await browser('tab', 'list')
  const first = tabs.find((tab: {active: boolean}) => tab.active).tabId
  await login(owner)
  // This tab signs in on its own instead of taking over the last sign-in.
  await evaluate('localStorage.removeItem("token")')
  await browser('tab', 'new', '--label', 'focus-project', origin)
  await login(owner)
  await click('[data-page="' + project.id + '"]')
  await click(row(reminder))
  await browser('fill', '#editor textarea[name=description]', '別タブの下書き')
  await evaluate(`(() => {
    const resume = document.querySelector('#focusResumeTitle')
    window.focusRenderedAt = null
    const observer = new MutationObserver(() => {
      if (resume.textContent.trim() !== ${JSON.stringify(draft.title)}) return
      window.focusRenderedAt = Date.now()
      observer.disconnect()
    })
    observer.observe(resume, {childList: true, subtree: true, characterData: true})
  })()`)

  await browser('tab', first)
  await browser('select', '#sort', 'due')
  await browser('fill', '#search', '展示')
  const selectStartedAt = await evaluate('Date.now()')
  await choose(draft)
  await expectFocus(draft)
  assert.match(await text('#focusPanel'), /展示の準備/)
  assert.match(await text('#focusPanel'), /2091[^\d]+0?1[^\d]+15/)
  assert.ok(!(await text('#focusPanel')).includes(repeat.title))
  await browser('tab', 'focus-project')
  await untilText('#focusResumeTitle', draft.title)
  const renderedAt = await evaluate('window.focusRenderedAt')
  assert.ok(renderedAt && renderedAt >= selectStartedAt, 'receiver did not render the selection')
  const lag = await evaluate('performance.getEntriesByName("bittern-focus-sync-ms").at(-1)?.duration')
  assert.ok(Number.isFinite(lag) && lag >= 0 && lag <= 1000, 'select synchronization exceeded 1 second: ' + lag)
  assert.equal(await visible('#focusPanel'), false)
  assert.equal(await value('#editor textarea[name=description]'), '別タブの下書き')
  await browser('press', 'Escape')
  console.log('PASS selecting one task synced without replacing the project draft (' + Math.round(lag) + ' ms)')

  await browser('tab', first)
  await state('#bell')
  await click('#bell')
  await state('#alerts [data-alert]')
  await click('#alerts [data-alert]')
  await state('#editor [name=title]')
  assert.equal(await value('#editor [name=title]'), reminder.title)
  await browser('press', 'Escape')
  await expectFocus(draft)
  await click('#focusBack')
  await expectList()
  assert.equal(await value('#search'), '展示')
  assert.equal(await value('#sort'), 'due')
  await browser('fill', '#search', '写真')
  await state(row(draft), 'hidden')
  await click('#focusResume')
  await expectFocus(draft)
  await click('#focusBack')
  await choose(reminder)
  await expectComparison(draft, reminder)
  await click('#focusSwitchCancel')
  await untilText('#focusResumeTitle', draft.title)
  console.log('PASS reminders and filters allow resuming the same task, and cancelling keeps it selected')

  await choose(reminder)
  await expectComparison(draft, reminder)
  await browser('tab', 'focus-project')
  await choose(repeat)
  await expectComparison(draft, repeat)
  await click('#focusSwitchConfirm')
  await expectFocus(repeat)
  await browser('tab', first)
  if (await text('#focusCurrentTitle') === draft.title) await click('#focusSwitchConfirm')
  await expectComparison(repeat, reminder)
  await click('#focusSwitchConfirm')
  await expectFocus(reminder)
  assert.equal((await getTask(draft)).done, false)
  await browser('tab', 'focus-project')
  await untilText('#focusResumeTitle', reminder.title)
  await expectList()
  console.log('PASS stale confirmation required checking the latest task and the other tab returned to its list')

  await browser('tab', first)
  await click('#logout')
  await state('#login .primary')
  await login(other)
  await expectList()
  assert.equal(await visible('#focusResume'), false)
  assert.equal(await visible(row(reminder)), false)
  await click('#logout')
  await state('#login .primary')
  await login(owner)
  await expectList()
  await untilText('#focusResumeTitle', reminder.title)
  await click('#focusResume')
  await expectFocus(reminder)
  await evaluate(`(() => {
    const originalFetch = window.fetch.bind(window)
    window.failedFocusCompletion = false
    window.fetch = (url, options) => {
      if (String(url) === '/api/v2/tasks/${reminder.id}' && options?.method === 'PATCH' && !window.failedFocusCompletion) {
        window.failedFocusCompletion = true
        return Promise.reject(new TypeError('Simulated completion failure'))
      }
      return originalFetch(url, options)
    }
  })()`)
  await click('#focusDone')
  await browser('wait', '--text', 'Simulated completion failure', '--timeout', '5000')
  await expectFocus(reminder)
  assert.equal((await getTask(reminder)).done, false)
  await click('#focusDone')
  await expectList()
  await state('#focusResume', 'hidden')
  assert.equal((await getTask(reminder)).done, true)
  console.log('PASS account switch isolates focus, re-login resumes it, and a failed completion keeps the selection')

  await choose(repeat)
  await expectFocus(repeat)
  await browser('tab', 'focus-project')
  await untilText('#focusResumeTitle', repeat.title)
  await browser('find', 'role', 'radio', 'click', '--name', 'カンバン', '--exact')
  const doneBucket = project.views.find((view: {view_kind: string}) => view.view_kind === 'kanban').done_bucket_id
  await state('[data-move="' + repeat.id + '"]')
  await browser('select', '[data-move="' + repeat.id + '"]', String(doneBucket))
  await browser('wait', '--text', '次の期限', '--timeout', '5000')
  const next = await getTask(repeat)
  assert.equal(next.done, false)
  assert.ok(Date.parse(next.due_date) > Date.parse(repeat.due_date))
  await browser('tab', first)
  await expectList()
  await state('#focusResume', 'hidden')
  console.log('PASS completing a recurring occurrence from the other tab’s board released focus')

  await choose(draft)
  await expectFocus(draft)
  await click('#focusClear')
  await expectList()
  await state('#focusResume', 'hidden')
  assert.equal((await getTask(draft)).done, false)
  await choose(draft)
  await expectFocus(draft)
  await evaluate(`(() => {
    const save = Storage.prototype.setItem
    Storage.prototype.setItem = function(key, data) {
      if (key.startsWith('bittern-focus:')) throw Error('Write denied')
      return save.call(this, key, data)
    }
  })()`)
  await click('#focusClear')
  await browser('wait', '--text', '集中の選択を保存できませんでした', '--timeout', '5000')
  await expectFocus(draft)
  await browser('reload')
  await state('#focusResume')
  await expectList()
  await click('#focusResume')
  await expectFocus(draft)
  await api('PATCH', '/projects/' + project.id, {is_archived:true}, owner.token)
  await evaluate("window.dispatchEvent(new Event('online'))")
  await expectList()
  await state('#focusResume', 'hidden')
  await api('PATCH', '/projects/' + project.id, {is_archived:false}, owner.token)
  await browser('reload')
  await state(row(draft))
  const temporary = await addTask({title:'削除の確認'})
  await browser('reload')
  await state(row(temporary))
  await choose(temporary)
  await expectFocus(temporary)
  const deleted = await fetch(origin + '/api/v2/tasks/' + temporary.id, {
    method:'DELETE',headers:{Authorization:'Bearer ' + owner.token},
  })
  assert.equal(deleted.status,204)
  await evaluate("window.dispatchEvent(new Event('online'))")
  await expectList()
  await state('#focusResume','hidden')
  console.log('PASS failed local write preserved focus, successful refresh cleared archived and deleted tasks')

  await choose(repeat)
  await expectFocus(repeat)
  await evaluate(`(() => {
    const send = window.fetch
    window.completions = 0
    window.fetch = async (url, options) => {
      const response = await send(url, options)
      if (String(url) === '/api/v2/tasks/${repeat.id}' && options?.method === 'PATCH') {
        window.completions++
        throw Error('Response lost')
      }
      return response
    }
  })()`)
  await click('#focusDone')
  await expectList()
  await state('#focusResume', 'hidden')
  assert.equal(await evaluate('window.completions'), 1)
  const advanced = await getTask(repeat)
  assert.equal(Date.parse(advanced.due_date) - Date.parse(next.due_date), 604800000)
  console.log('PASS lost recurring completion response was reconciled without replay')
  await choose(draft)
  await expectFocus(draft)
  await evaluate('localStorage.setItem("bittern-focus", "off")')
  await browser('reload')
  await expectList()
  await state(row(draft))
  assert.equal(await visible('#focusResume'), false)
  assert.equal(await visible('[data-focus="' + draft.id + '"]'), false)
  await click(row(draft))
  assert.equal(await value('#editor [name=title]'), draft.title)
  assert.deepEqual(await getTask(draft), draftBefore)
  console.log('PASS release and disabling leave existing task data and editor available')
} finally {
  await browser('close').catch(() => {})
  await new Promise(resolve => server.close(resolve))
}
