import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {once} from 'node:events'
import {randomUUID} from 'node:crypto'
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import assert from 'node:assert/strict'
import {createApp} from '../server.mts'
import type {AddressInfo} from 'node:net'

const run = promisify(execFile)
const server = createApp({dbPath:':memory:'})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
const username = 'detail' + randomUUID().slice(0, 8)
const password = randomUUID()
const browser = async (...args: string[]) => (await run('agent-browser', ['--session', username, ...args], {timeout: 12000})).stdout
const list = '#results [data-react-list]'
const pressAction = (action: string) => browser('click', '[data-detail-action="' + action + '"]')
const selectTab = (tab: string) => browser('click', '[data-detail-tab="' + tab + '"]')
let token: string
let tempFiles

async function api(method: string, path: string, body?: unknown) {
  const response = await fetch(origin + '/api/v2' + path, {
    method, body: JSON.stringify(body), headers: {Authorization:'Bearer ' + token,'Content-Type':'application/json'},
  })
  assert(response.ok, response.status + ' ' + method + ' ' + path)
  if (response.status !== 204) return response.json()
}

try {
  await api('POST', '/register', {username, email: username + '@example.org', password})
  token = (await api('POST', '/login', {username, password})).token
  const project = (await api('GET', '/projects')).items[0]
  const path = '/projects/' + project.id + '/tasks'
  const task = await api('POST', path, {title:'Main'})
  const other = await api('POST', path, {title:'Other'})
  const taskPath = '/tasks/' + task.id
  const labelsPath = taskPath + '/labels'
  const commentsPath = taskPath + '/comments'

  await browser('open', origin)
  await browser('fill', '[name=username]', username)
  await browser('fill', '[name=password]', password)
  await browser('click', '#login .primary')
  await browser('wait', list + ' [data-task="' + task.id + '"]')
  await browser('click', list + ' [data-task="' + task.id + '"]')
  await browser('wait', '[data-detail-input="comment"]')
  await browser('fill', '#editor [name=title]', 'unsaved title')
  const comment = '<img src=x> draft'
  await browser('fill', '[data-detail-input="comment"]', comment)
  await pressAction('post-comment')
  await browser('wait', '.task-comment')
  assert.equal((await api('GET', commentsPath)).items[0].comment, comment)
  assert.equal((await browser('eval', 'document.querySelector(".task-comment-body").children.length')).trim(), '0')

  await pressAction('edit-comment')
  await browser('fill', '[data-detail-input="edit-comment"]', '更新済み')
  await pressAction('save-comment')
  await browser('wait', '--text', '更新済み')
  assert.equal((await api('GET', commentsPath)).items[0].comment, '更新済み')
  await browser('eval', 'window.confirm = () => true')
  await pressAction('delete-comment')
  await browser('wait', '--text', 'コメントはまだありません')
  assert.equal((await api('GET', commentsPath)).total, 0)

  await selectTab('labels')
  await browser('wait', '[data-detail-input="label-title"]')
  await browser('fill', '[data-detail-input="label-title"]', '確認待ち')
  await browser('press', 'Enter')
  await browser('wait', '.task-detail-label')
  assert.equal((await api('GET', labelsPath)).items[0].title, '確認待ち')
  await pressAction('remove-label')
  await browser('wait', '--text', 'ラベルはまだありません')
  const saved = (await api('GET', '/labels')).items[0]
  await browser('select', '[data-detail-input="label-id"]', String(saved.id))
  await pressAction('assign-label')
  await browser('wait', '.task-detail-label')

  await selectTab('relations')
  await browser('wait', '[data-detail-input="relation-task"]')
  await browser('select', '[data-detail-input="relation-task"]', String(other.id))
  await browser('select', '[data-detail-input="relation-kind"]', 'blocking')
  await pressAction('add-relation')
  await browser('wait', '.task-detail-relation')
  assert.equal((await api('GET', '/tasks/' + other.id)).related_tasks.blocked[0].id, task.id)
  await pressAction('remove-relation')
  await browser('wait', '--text', '関連タスクはまだありません')
  assert.equal((await api('GET', taskPath)).related_tasks.blocking, undefined)

  const attachmentsPath = taskPath + '/attachments'
  tempFiles = await mkdtemp(join(tmpdir(), 'bittern-rpc-files-'))
  const binary = Buffer.from([0, 40, 128, 255, 10])
  const note = Buffer.from('添付ファイルの確認\n')
  const binaryPath = join(tempFiles, 'check.bin')
  const notePath = join(tempFiles, 'note.txt')
  await Promise.all([writeFile(binaryPath, binary), writeFile(notePath, note)])
  await browser('upload', '.attachments input', binaryPath, notePath)
  await browser('wait', '--fn', 'document.querySelectorAll(".attachments [data-download]").length === 2')
  const {items} = await api('GET', attachmentsPath)
  assert.deepEqual(items.map((item: {file: {name: string}}) => item.file.name), ['check.bin', 'note.txt'])
  assert.deepEqual(items.map((item: {file: {size: number}}) => item.file.size), [binary.length, note.length])
  for (const [index, bytes] of [binary, note].entries()) {
    const downloaded = join(tempFiles, 'download-' + index)
    await browser('download', '[data-download="' + items[index].id + '"]', downloaded)
    assert.deepEqual(await readFile(downloaded), bytes)
  }

  // Remove the file independently so its button makes a genuine failing RPC request.
  await api('DELETE', attachmentsPath + '/' + items[0].id)
  await browser('click', '[data-download="' + items[0].id + '"]')
  await browser('wait', '--text', 'This task attachment does not exist.')
  await browser('click', '[data-remove="' + items[1].id + '"]')
  await browser('wait', '--fn', 'document.querySelectorAll(".attachments [data-download]").length === 0')
  assert.equal((await api('GET', attachmentsPath)).total, 0)

  assert.equal((await browser('eval', 'document.querySelector("#editor [name=title]").value')).trim(), '"unsaved title"')
  assert.equal((await api('GET', taskPath)).title, 'Main')
  await browser('set', 'viewport', '390', '844')
  await browser('eval', `document.querySelector('[data-detail-tab="relations"]').focus()`)
  await browser('press', 'ArrowLeft')
  const selected = await browser('eval', 'document.activeElement.dataset.detailTab')
  assert.equal(selected.trim(), '"labels"')
  const overflow = await browser('eval', 'document.querySelector("dialog").scrollWidth > document.querySelector("dialog").clientWidth')
  assert.equal(overflow.trim(), 'false')

  console.log('Browser passed comment CRUD, escaped HTML, label creation/removal/reassignment, inverse relations, multi-file upload, downloaded bytes, missing attachment errors and preserved editor draft')
} finally {
  await browser('close').catch(() => {})
  server.close()
  if (tempFiles) await rm(tempFiles, {recursive: true, force: true})
}
