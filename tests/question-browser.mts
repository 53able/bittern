// Run against the current build with node tests/question-browser.mts.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { promisify } from 'node:util'
import { createApp } from '../server.mts'
import { authClient, signInPacer, testAuthSecret } from './fixtures/session.mts'
import type { AddressInfo } from 'node:net'

const run = promisify(execFile)
const session = 'question-' + randomUUID().slice(0, 8)

async function browser(...args: string[]) {
  const {stdout} = await run('agent-browser', ['--session', session, '--json', ...args], {timeout: 15000})
  const result = JSON.parse(stdout)
  assert.ok(result.success, result.error)
  return result.data
}

const element = (selector: string) => 'document.querySelector(' + JSON.stringify(selector) + ')'
const visible = (selector: string) => element(selector) + '?.getClientRects().length'
const rawText = (selector: string) => element(selector) + '?.textContent?.trim()'
const rawValue = (selector: string) => element(selector) + '?.value'
const evalInTab = async (expression: string) => (await browser('eval', expression)).result
const wait = (predicate: string) => browser('wait', '--fn', predicate, '--timeout', '5000')
const shown = (selector: string) => wait('!!' + visible(selector))
const hidden = (selector: string) => wait('!' + visible(selector))
const textIs = (selector: string, text: string) => wait(rawText(selector) + ' === ' + JSON.stringify(text))
const click = (selector: string) => browser('click', selector)
const fillQuestion = (text: string) => browser('fill', '#questionInput', text)
const taskRow = (task: {id: string | number}) => '[data-task="' + task.id + '"]'
const setTab = (tab: string) => browser('tab', tab)
const question = '#questionText'
const questionError = '#questionError'
const conflict = '#questionConflict'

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
  return response.status === 204 ? undefined : response.json()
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
  await shown('#results [data-react-list] .task')
}

async function choose(task: {id: string | number, title: string}, switchTask = false) {
  await hidden('#notice')
  await click('[data-focus="' + task.id + '"]')
  if (switchTask) await click('#focusSwitchConfirm')
  await textIs('#focusTitle', task.title)
  await shown('#focusPanel')
}

async function editQuestion(text: string, hasQuestion = false) {
  await click(hasQuestion ? '#questionEdit' : '#questionAdd')
  await shown('#questionInput')
  assert.equal(await evalInTab('document.activeElement.id'), 'questionInput')
  await fillQuestion(text)
}

async function saveQuestion(text: string, hasQuestion = false) {
  await editQuestion(text, hasQuestion)
  await click('#questionSave')
  await textIs(question, text)
}

async function simulateDeniedStorage(method: string, keyPrefix: string) {
  await evalInTab(`(() => {
    const previous = Storage.prototype[${JSON.stringify(method)}]
    window.restoreQuestionStorage = () => { Storage.prototype[${JSON.stringify(method)}] = previous }
    Storage.prototype[${JSON.stringify(method)}] = function(key, ...args) {
      if (key.startsWith(${JSON.stringify(keyPrefix)})) throw Error('Simulated denied storage')
      return previous.call(this, key, ...args)
    }
  })()`)
}

try {
  const owner = await register('question-owner')
  const other = await register('question-other')
  const project = await api('POST', '/projects', {title: '価格チーム'}, owner.token)
  const addTask = (body: object) => api('POST', '/projects/' + project.id + '/tasks', body, owner.token)
  const getTask = (task: {id: string | number}) => api('GET', '/tasks/' + task.id, undefined, owner.token)
  const research = await addTask({title: '競合調査', description: '参考情報を集める'})
  const urgent = await addTask({title: '急な問い合わせ'})
  const recurring = await addTask({title: '週次の価格確認', due_date:'2091-01-15', repeat_after:604800})
  const archived = await addTask({title: '保管の確認'})
  const deleted = await addTask({title: '削除の確認'})
  const inbox = (await api('GET', '/projects', undefined, other.token)).items[0]
  const privateTask = await api('POST', '/projects/' + inbox.id + '/tasks', {title:'別アカウントの作業'}, other.token)
  const before = await getTask(research)
  const original = '価格を改定する必要があるか？'

  await browser('open', origin)
  const {tabs} = await browser('tab', 'list')
  const first = tabs.find((tab: {active: boolean}) => tab.active).tabId
  await login(owner)
  await choose(research)
  await shown('#questionAdd')
  await hidden('#questionInput')
  await evalInTab(`(() => {
    const send = window.fetch
    const warn = console.warn
    window.questionTraffic = []
    window.questionWarnings = []
    window.fetch = (...args) => {
      window.questionTraffic.push(args)
      return send(...args)
    }
    console.warn = (...args) => {
      window.questionWarnings.push(args)
      warn(...args)
    }
  })()`)
  await editQuestion('   ')
  await click('#questionSave')
  await shown(questionError)
  await fillQuestion('🧭'.repeat(201))
  await click('#questionSave')
  await shown(questionError)
  await fillQuestion('🧭'.repeat(200))
  await click('#questionSave')
  await textIs(question, '🧭'.repeat(200))
  await editQuestion('<b>目的</b>', true)
  assert.equal(await evalInTab(`(() => {
    const data = new DataTransfer()
    data.setData('text/plain', ${JSON.stringify('one\ntwo')})
    return !document.querySelector('#questionInput').dispatchEvent(new ClipboardEvent('paste',
      {clipboardData: data, bubbles: true, cancelable: true}))
  })()`), true)
  await shown(questionError)
  await fillQuestion('  <b>目的</b>  ')
  assert.equal(await evalInTab(`!document.querySelector('#questionInput').dispatchEvent(
    new KeyboardEvent('keydown', {key:'Enter', isComposing:true, bubbles:true, cancelable:true}))`), true)
  await browser('press', 'Enter')
  await textIs(question, '<b>目的</b>')
  assert.equal(await evalInTab('!!document.querySelector("#questionText b")'), false)
  await editQuestion('取り消す下書き', true)
  await click('#questionCancel')
  await textIs(question, '<b>目的</b>')
  await click('#questionDelete')
  await shown('#questionAdd')
  await saveQuestion(original)
  assert.equal(await evalInTab('window.questionTraffic.length'), 0)
  assert.equal(await evalInTab('window.questionWarnings.length'), 0)
  assert.deepEqual(await getTask(research), before)
  console.log('PASS optional entry, focus, Unicode limit, newline validation, Enter, cancel, deletion and local-only text')

  await click('#focusBack')
  await browser('fill', '#search', '急な問い合わせ')
  await hidden(taskRow(research))
  await choose(urgent, true)
  await shown('#questionAdd')
  await click('#focusDone')
  await hidden('#focusPanel')
  assert.equal((await getTask(urgent)).done, true)
  await browser('fill', '#search', '')
  await choose(research)
  await textIs(question, original)
  await click('#focusClear')
  await hidden('#focusPanel')
  await choose(research)
  await textIs(question, original)
  await click('#logout')
  await shown('#login .primary')
  await login(other)
  await choose(privateTask)
  await shown('#questionAdd')
  await hidden(question)
  assert.ok(!(await evalInTab('document.body.textContent')).includes(original))
  await click('#logout')
  await shown('#login .primary')
  await login(owner)
  await click('#focusResume')
  await textIs(question, original)
  console.log('PASS interruption, release and re-login preserve the question, and accounts stay isolated')

  const second = 'question-secondary'
  // This tab signs in on its own instead of taking over the last sign-in.
  await evalInTab('localStorage.removeItem("token")')
  await browser('tab', 'new', '--label', second, origin)
  await login(owner)
  await click('#focusResume')
  await textIs(question, original)
  await evalInTab(`(() => {
    window.questionRenderedAt = null
    const observer = new MutationObserver(() => {
      if (document.querySelector('#questionText')?.textContent.trim() !== '先に保存した問い') return
      window.questionRenderedAt = Date.now()
      observer.disconnect()
    })
    observer.observe(document.querySelector('#focusPanel'), {subtree: true, childList: true, characterData: true})
  })()`)
  await setTab(first)
  await evalInTab(`(() => {
    const save = Storage.prototype.setItem
    Storage.prototype.setItem = function(key, data) {
      const result = save.call(this, key, data)
      if (key.startsWith('bittern-question:')) window.questionSavedAt = Date.now()
      return result
    }
  })()`)
  await saveQuestion('先に保存した問い', true)
  const savedAt = await evalInTab('window.questionSavedAt')
  const switchedAt = Date.now()
  await setTab(second)
  await textIs(question, '先に保存した問い')
  const renderedAt = await evalInTab('window.questionRenderedAt')
  assert.ok(Number.isFinite(renderedAt) && renderedAt - savedAt <= 1000, 'question did not render within one second')
  assert.ok(renderedAt >= savedAt && renderedAt <= switchedAt, 'question did not render in background')

  await evalInTab(`(() => {
    const warn = console.warn
    window.questionWarnings = []
    console.warn = (...args) => {
      window.questionWarnings.push(args)
      warn(...args)
    }
    const now = Date.now
    window.questionClockSkew = 0
    Date.now = () => now() + window.questionClockSkew
  })()`)
  await setTab(first)
  await saveQuestion('同期を計測する問い', true)
  await setTab(second)
  await textIs(question, '同期を計測する問い')
  const lag = await evalInTab('performance.getEntriesByName("bittern-focus-question-sync-ms").at(-1)?.duration')
  assert.ok(Number.isFinite(lag) && lag >= 0 && lag <= 1000, 'invalid update metric ' + lag)

  await evalInTab('window.questionClockSkew = 1500')
  await setTab(first)
  await saveQuestion('遅延警告の確認', true)
  await setTab(second)
  await textIs(question, '遅延警告の確認')
  const warnings = await evalInTab('window.questionWarnings')
  assert.equal(warnings.length, 1)
  assert.equal(warnings[0].length, 2)
  assert.equal(warnings[0][0], 'bittern-focus-question-sync-ms')
  assert.ok(Number.isFinite(warnings[0][1]) && warnings[0][1] > 1000)
  await evalInTab(`(() => {
    window.questionClockSkew = 0
    // Emulate a suspended document missing its storage event until restore.
    window.skipQuestionEvent = event => event.key?.startsWith('bittern-question:') && event.stopImmediatePropagation()
    window.addEventListener('storage', window.skipQuestionEvent, true)
  })()`)
  await setTab(first)
  await click('#questionDelete')
  await shown('#questionAdd')
  await setTab(second)
  await evalInTab(`(() => {
    window.removeEventListener('storage', window.skipQuestionEvent, true)
    window.dispatchEvent(new PageTransitionEvent('pageshow', {persisted:true}))
  })()`)
  await shown('#questionAdd')
  await saveQuestion('再開後に入力した問い')
  await editQuestion('手元の下書き', true)
  await setTab(first)
  await saveQuestion('もう一つの問い', true)
  await setTab(second)
  assert.equal(await evalInTab(rawValue('#questionInput')), '手元の下書き')
  await click('#questionSave')
  await shown(conflict)
  assert.match(await evalInTab(rawText(conflict)), /手元の下書き/)
  assert.match(await evalInTab(rawText(conflict)), /もう一つの問い/)
  await setTab(first)
  await click('#questionDelete')
  await shown('#questionAdd')
  await setTab(second)
  // Attempting to choose the draft from the stale comparison requires the latest state.
  if (!(await evalInTab(rawText(conflict))).includes('問いなし')) await click('#questionMine')
  await wait(rawText(conflict) + '?.includes("問いなし")')
  await click('#questionMine')
  await textIs(question, '手元の下書き')
  await setTab(first)
  await textIs(question, '手元の下書き')
  await editQuestion('採用しない下書き', true)
  await setTab(second)
  await saveQuestion('確定した最新版', true)
  await setTab(first)
  await click('#questionSave')
  await shown(conflict)
  await click('#questionLatest')
  await textIs(question, '確定した最新版')
  console.log('PASS cross-tab render in ' + (renderedAt - savedAt) +
    ' ms, delayed warning and restore check, and stale comparisons require the latest version')

  await editQuestion('保存失敗後も残る下書き', true)
  await simulateDeniedStorage('setItem', 'bittern-question:')
  await click('#questionSave')
  await shown(questionError)
  assert.equal(await evalInTab(rawValue('#questionInput')), '保存失敗後も残る下書き')
  await setTab(second)
  await textIs(question, '確定した最新版')
  await setTab(first)
  await evalInTab('window.restoreQuestionStorage()')
  await click('#questionSave')
  await textIs(question, '保存失敗後も残る下書き')
  await simulateDeniedStorage('setItem', 'bittern-question:')
  await click('#questionDelete')
  await shown(questionError)
  await textIs(question, '保存失敗後も残る下書き')
  await evalInTab('window.restoreQuestionStorage()')
  await simulateDeniedStorage('getItem', 'bittern-question:')
  await click('#focusBack')
  await hidden('#focusPanel')
  await click(taskRow(research))
  await shown('#editor [name=title]')
  assert.equal(await evalInTab(rawValue('#editor [name=title]')), research.title)
  await browser('press', 'Escape')
  await click('#focusResume')
  await shown('#focusPanel')
  await evalInTab(`window.restoreQuestionStorage();
    window.dispatchEvent(new PageTransitionEvent('pageshow', {persisted:true}))`)
  await textIs(question, '保存失敗後も残る下書き')
  console.log('PASS failed write preserves draft and a storage read failure leaves task editing available')

  await evalInTab(`(() => {
    const send = window.fetch
    window.fetch = (url, options) => {
      if (new URL(url, location.origin).pathname === '/api/v2/tasks' && options?.method === 'GET') {
        window.fetch = send
        window.questionReadFailed = true
        return Promise.reject(new Error('Simulated question refresh failure'))
      }
      return send(url, options)
    }
    window.dispatchEvent(new Event('online'))
  })()`)
  await wait('window.questionReadFailed === true')
  await textIs(question, '保存失敗後も残る下書き')
  console.log('PASS failed task refresh preserves the stored question')

  await click('#focusBack')
  await choose(archived, true)
  await saveQuestion('保管しても残る問い')
  await api('PATCH', '/projects/' + project.id, {is_archived:true}, owner.token)
  await evalInTab('window.dispatchEvent(new Event("online"))')
  await hidden('#focusPanel')
  await hidden(question)
  await api('PATCH', '/projects/' + project.id, {is_archived:false}, owner.token)
  await evalInTab('window.dispatchEvent(new Event("online"))')
  await shown(taskRow(archived))
  await choose(archived)
  await textIs(question, '保管しても残る問い')

  await click('#focusBack')
  await choose(deleted, true)
  await saveQuestion('削除で消える問い')
  await click('#focusBack')
  await choose(research, true)
  await api('DELETE', '/tasks/' + deleted.id, undefined, owner.token)
  await evalInTab('window.dispatchEvent(new Event("online"))')
  await wait('!Object.entries(localStorage).some(([key, value]) => key.startsWith("bittern-question:") && value.includes("削除で消える問い"))')
  await api('PATCH', '/tasks/' + archived.id, {done:true}, owner.token)
  await evalInTab('window.dispatchEvent(new Event("online"))')
  await wait('!Object.entries(localStorage).some(([key, value]) => key.startsWith("bittern-question:") && value.includes("保管しても残る問い"))')
  await api('PATCH', '/tasks/' + archived.id, {done:false}, owner.token)
  await evalInTab('window.dispatchEvent(new Event("online"))')
  await click('#focusBack')
  await shown(taskRow(archived))
  await choose(archived, true)
  await shown('#questionAdd')
  console.log('PASS archive and restore retain text, confirmed deletion and completion clear it even outside focus')

  await click('#focusBack')
  await choose(recurring, true)
  await saveQuestion('今回の価格確認で見る指標')
  await editQuestion('完了後には保存できない下書き', true)
  await setTab(second)
  await hidden('#focusPanel')
  await click('[data-page="' + project.id + '"]')
  await browser('find', 'role', 'radio', 'click', '--name', 'カンバン', '--exact')
  const doneBucket = project.views.find((view: {view_kind: string}) => view.view_kind === 'kanban').done_bucket_id
  const move = '[data-move="' + recurring.id + '"]'
  await shown(move)
  await browser('select', move, String(doneBucket))
  await browser('wait', '--text', '次の期限', '--timeout', '5000')
  const next = await getTask(recurring)
  assert.equal(next.done, false)
  assert.ok(Date.parse(next.due_date) > Date.parse(recurring.due_date))
  await setTab(first)
  await hidden('#focusPanel')
  await hidden('#questionInput')
  await choose(recurring)
  await shown('#questionAdd')
  assert.equal(await evalInTab('Object.values(localStorage).some(value => value.includes("今回の価格確認で見る指標"))'), false)
  await saveQuestion('次回に向けた問い')
  await browser('open', origin + '/?questions=off')
  await click('#focusResume')
  await textIs('#focusTitle', recurring.title)
  await hidden('#questionAdd')
  await hidden(question)
  assert.deepEqual(await getTask(recurring), next)
  console.log('PASS board rollover clears the prior occurrence and disabling the question restores ordinary focus')
} finally {
  await browser('close').catch(() => {})
  await new Promise(resolve => server.close(resolve))
}
