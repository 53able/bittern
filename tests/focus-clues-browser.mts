// Run against the current build with node tests/focus-clues-browser.mts.
// Verifies specs/018-focus-clues: the focus screen shows the chosen task's comments,
// attachments and relations without leaving focus, and ?clues=off sends no clue requests.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { promisify } from 'node:util'
import { createApp } from '../server.mts'
import type { AddressInfo } from 'node:net'

const run = promisify(execFile)
const browserSession = 'clues-' + randomUUID().slice(0, 8)
const list = '#results [data-react-list]'
async function browser(...args: string[]) {
  const {stdout} = await run('agent-browser', ['--session', browserSession, '--json', ...args], {timeout: 15000})
  const result = JSON.parse(stdout)
  assert.ok(result.success, result.error)
  return result.data
}
const evaluate = async (script: string) => (await browser('eval', script)).result
const element = (selector: string) => 'document.querySelector(' + JSON.stringify(selector) + ')'
const count = (selector: string) => evaluate('document.querySelectorAll(' + JSON.stringify(selector) + ').length')
const texts = (selector: string) => evaluate('[...document.querySelectorAll(' + JSON.stringify(selector) + ')].map(node => node.textContent.trim())')
const text = (selector: string) => evaluate(element(selector) + '?.textContent?.trim()')
const visible = async (selector: string) => Boolean(await evaluate(element(selector) + '?.getClientRects().length'))
const wait = (condition: string, timeout = '5000') => browser('wait', '--fn', condition, '--timeout', timeout)
const state = (selector: string, status = 'visible') => wait((status === 'hidden' ? '!' : '!!') + element(selector) + '?.getClientRects().length')
const click = (selector: string) => browser('click', selector)

const server = createApp({dbPath: ':memory:'})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
async function api(method: string, path: string, body?: unknown, token?: string) {
  const form = body instanceof FormData
  const response = await fetch(origin + '/api/v2' + path, {
    method,
    headers: {...(!form && {'Content-Type': 'application/json'}), ...(token && {Authorization: 'Bearer ' + token})},
    body: form ? body : JSON.stringify(body),
  })
  assert.ok(response.ok, method + ' ' + path + ' returned ' + response.status)
  return response.json()
}
async function register(username: string) {
  const password = randomUUID()
  await api('POST', '/register', {username, password, email: username + '@example.org'})
  const {token} = await api('POST', '/login', {username, password})
  return {username, password, token}
}
async function login(account: {username: string, password: string}) {
  await browser('fill', '#login [name=username]', account.username)
  await browser('fill', '#login [name=password]', account.password)
  await click('#login .primary')
  await state(list + ' .task')
}
async function focusOn(task: {id: number, title: string}) {
  if (await visible('#focusPanel')) await click('#focusBack')
  await state('#results')
  await click('[data-focus="' + task.id + '"]')
  if (await wait('!!' + element('#focusSwitchConfirm') + '?.getClientRects().length', '1500').then(() => true, () => false)) {
    await click('#focusSwitchConfirm')
  }
  await wait(element('#focusTitle') + '?.textContent?.trim() === ' + JSON.stringify(task.title))
}
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')

try {
  const owner = await register('clues-owner')
  const project = await api('POST', '/projects', {title: '調査'}, owner.token)
  const addTask = (body: unknown) => api('POST', '/projects/' + project.id + '/tasks', body, owner.token)
  const rich = await addTask({title: '報告書の論点を決める'})
  const empty = await addTask({title: '手がかりのない作業'})
  const finished = await addTask({title: '先行調査を読む'})
  await api('PATCH', '/tasks/' + finished.id, {done: true}, owner.token)
  for (const n of [1, 2, 3, 4]) await api('POST', '/tasks/' + rich.id + '/comments', {comment: 'メモ' + n}, owner.token)
  const files = new FormData()
  files.append('files', new Blob([png], {type: 'image/png'}), 'figure.png')
  files.append('files', new Blob(['plain'], {type: 'text/plain'}), 'notes.txt')
  await api('POST', '/tasks/' + rich.id + '/attachments', files, owner.token)
  await api('POST', '/tasks/' + rich.id + '/relations', {other_task_id: finished.id, relation_kind: 'related'}, owner.token)

  await browser('open', origin)
  await login(owner)
  await focusOn(rich)

  // AC1, AC9: one labelled region with three labelled sections under the question.
  await state('#focusClues [data-clue-comment]')
  assert.equal(await text('#' + await evaluate(element('#focusClues') + '.getAttribute("aria-labelledby")')), '手がかり')
  assert.deepEqual(await texts('#focusClues h3'), ['コメント', '添付ファイル', '関連タスク'])
  assert.ok(await evaluate(element('#focusClues') + '.compareDocumentPosition(' + element('#focusDone') + ') & Node.DOCUMENT_POSITION_FOLLOWING'),
    'clues should sit above the complete button')
  // AC2: newest three comments with dates, and the total when more exist.
  const comments = await texts('#focusClues [data-clue-comment] p')
  assert.deepEqual(comments, ['メモ4', 'メモ3', 'メモ2'])
  assert.equal(await count('#focusClues [data-clue-comment] time'), 3)
  assert.match(await text('#focusClues [data-clue-total]'), /4/)
  // AC3: attachment names, preview opens for previewable files.
  assert.deepEqual(await texts('#focusClues [data-clue-attachment]'), ['figure.png', 'notes.txt'])
  // AC4: relation kind, title and completion.
  const relation = await text('#focusClues [data-clue-relation]')
  assert.match(relation, /関連/)
  assert.match(relation, /先行調査を読む/)
  assert.match(relation, /完了/)
  // Baseline for AC8: with clues on, both clue requests are sent.
  const clueRequests = (id: number) => 'performance.getEntriesByType("resource").map(entry => new URL(entry.name).pathname)' +
    '.filter(path => path.endsWith("/tasks/' + id + '/comments") || path === "/api/v2/tasks/' + id + '")'
  const baseline = await evaluate(clueRequests(rich.id))
  assert.ok(baseline.some((path: string) => path.endsWith('/comments')), 'comments were not requested with clues on')
  assert.ok(baseline.includes('/api/v2/tasks/' + rich.id), 'the task was not requested with clues on')
  // The total is outside the list so screen readers count three comments.
  assert.equal(await count('#focusClues li[data-clue-total]'), 0)
  console.log('PASS clues show newest comments, attachments and relations (AC1-AC4)')

  // AC3, AC9: Tab reaches the first attachment from the question button; Enter opens the preview.
  await evaluate(element('#questionAdd') + '.focus()')
  await browser('press', 'Tab')
  assert.equal(await evaluate('document.activeElement?.dataset.clueAttachment'), String(
    await evaluate(element('#focusClues [data-clue-preview]') + '.dataset.clueAttachment')))
  await browser('press', 'Enter')
  await state('dialog[open]')
  await browser('press', 'Escape')
  await state('dialog[open]', 'hidden')
  assert.equal(await visible('#focusPanel'), true)
  console.log('PASS attachment preview opens and closes from the keyboard (AC3, AC9)')

  // A failed download is reported as a download failure, not as a failed clue load.
  await evaluate(`(() => {
    const original = window.fetch
    window.restoreDownloads = () => { window.fetch = original }
    window.fetch = (input, init) => /\\/attachments\\/\\d+/.test(String(input instanceof Request ? input.url : input))
      ? Promise.reject(new TypeError('offline')) : original(input, init)
  })()`)
  await click('#focusClues [data-clue-attachment]:not([data-clue-preview])')
  await state('#focusClues [data-clue-download-error]')
  assert.match(await text('#focusClues [data-clue-download-error]'), /notes\.txt/)
  assert.equal(await count('#focusClues [data-clue-error]'), 0)
  await evaluate('window.restoreDownloads()')
  console.log('PASS a failed download is reported separately from the clue load')

  // AC5, AC7: switching replaces the clues; empty sections say so.
  await focusOn(empty)
  await wait('document.querySelectorAll("#focusClues [data-clue-empty]").length === 3')
  assert.ok(!(await text('#focusClues')).includes('メモ'), 'previous task comments leaked after switching')
  assert.deepEqual(await texts('#focusClues [data-clue-empty]'), ['なし', 'なし', 'なし'])
  // The question and the clues share a parent; colliding keys once left stale copies mounted.
  assert.equal(await count('#focusPanel .focus-question'), 1)
  assert.equal(await count('#focusClues'), 1)
  console.log('PASS switching replaces clues and empty sections read なし (AC5, AC7)')

  // AC6: a failed comment request stays inside the clues; the task stays usable.
  await evaluate(`(() => {
    const original = window.fetch
    window.fetch = (input, init) => String(input instanceof Request ? input.url : input).includes('/comments')
      ? Promise.reject(new TypeError('offline')) : original(input, init)
  })()`)
  await focusOn(rich)
  await state('#focusClues [data-clue-error]')
  assert.equal(await evaluate(element('#focusDone') + '.disabled'), false)
  assert.equal(await text('#focusTitle'), rich.title)
  await click('#questionAdd')
  await state('#questionInput')
  await browser('fill', '#questionInput', '失敗中も書ける問い')
  assert.equal(await evaluate(element('#questionInput') + '.value'), '失敗中も書ける問い')
  console.log('PASS clue failures stay in the panel and keep the task usable (AC6)')

  // AC8: ?clues=off renders no panel and requests no comments.
  await browser('open', origin + '/?clues=off')
  await state('#focusResume')
  await click('#focusResume')
  await wait(element('#focusTitle') + '?.textContent?.trim() === ' + JSON.stringify(rich.title))
  await browser('wait', '800')
  assert.equal(await count('#focusClues'), 0)
  assert.deepEqual(await evaluate(clueRequests(rich.id)), [])
  console.log('PASS ?clues=off hides the panel and sends no clue requests (AC8)')
} finally {
  await browser('close').catch(() => {})
  await new Promise(resolve => server.close(resolve))
}
