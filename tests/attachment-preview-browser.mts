import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {mkdtemp, readFile, rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {promisify} from 'node:util'
import {createApp} from '../server.mts'
import {authClient, testAuthSecret} from './fixtures/session.mts'
import type {AddressInfo} from 'node:net'

const run = promisify(execFile)
const session = 'attachment-preview-' + randomUUID().slice(0, 8)
const browser = async (...args: string[]) =>
  (await run('agent-browser', ['--session', session, ...args], {timeout: 15000})).stdout.trim()
const evaluate = async (expression: string) => JSON.parse(await browser('eval', expression))
const wait = (predicate: string) => browser('wait', '--fn', predicate, '--timeout', '5000')
const selector = (attribute: string, id: string | number) => '[' + attribute + '="' + id + '"]'
const previewButton = (id: string | number) => selector('data-preview', id)
const downloadButton = (id: string | number) => selector('data-download', id)
const dialog = 'dialog.attachment-preview[open]'
const closeButton = dialog + ' [data-preview-close]'
const screenshotButton = dialog + ' [data-preview-screenshot]'
const saveButton = dialog + ' [data-preview-download]'
const query = (css: string) => 'document.querySelector(' + JSON.stringify(css) + ')'
const isOpen = '!!' + query(dialog)
const row = (id: string | number) => '#results [data-react-list] ' + selector('data-task', id)

const server = createApp({dbPath: ':memory:', authSecret: testAuthSecret})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
let temporary = ''

async function request(method: string, path: string, body?: unknown, token?: string) {
  const headers: Record<string, string> = {}
  if (token) headers.Authorization = 'Bearer ' + token
  if (body !== undefined && !(body instanceof FormData)) {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(body)
  }
  return fetch(origin + '/api/v2' + path, {method, headers, body: body as BodyInit | undefined})
}

async function json(method: string, path: string, body?: unknown, token?: string) {
  const response = await request(method, path, body, token)
  assert.ok(response.ok, method + ' ' + path + ' returned ' + response.status)
  if (response.status !== 204) return response.json()
}

async function createAccount(name: string) {
  const password = randomUUID()
  const token = await authClient(origin).signUp({username: name, password})
  return {name, password, token}
}

async function login(account: {name: string, password: string}) {
  await browser('fill', '#login [name=username]', account.name)
  await browser('fill', '#login [name=password]', account.password)
  await browser('click', '#login .primary')
}

// Observe actual requests and browser download clicks without changing either.
// Delay one complete response to model delivery after the user has moved on.
async function installProbe() {
  await browser('eval', `(() => {
    const state = window.previewProbe = {requests: [], downloads: [], warnings: [], captureWarnings: []}
    const send = window.fetch
    window.fetch = async (input, options) => {
      const path = new URL(input instanceof Request ? input.url : input, location.origin).pathname
      if (!/\\/attachments\\/\\d+$/.test(path) || options?.method !== 'GET') return send(input, options)
      state.requests.push(path)
      if (path.endsWith('/' + state.failId)) {
        state.failId = undefined
        throw new TypeError('Simulated network outage')
      }
      if (!path.endsWith('/' + state.holdId)) return send(input, options)
      state.holdId = undefined
      const reply = await send(input, {...options, signal: undefined})
      return new Promise(resolve => {
        state.release = () => {
          state.release = undefined
          resolve(reply)
        }
      })
    }
    const click = HTMLAnchorElement.prototype.click
    HTMLAnchorElement.prototype.click = function() {
      if (this.hasAttribute('download')) state.downloads.push(this.download)
      return click.call(this)
    }
    const warn = console.warn
    console.warn = (...args) => {
      if (args[0] === 'bittern-attachment-preview-failure') state.warnings.push(args)
      if (args[0] === 'bittern-attachment-screenshot-failure') state.captureWarnings.push(args)
      return warn(...args)
    }
  })()`)
}

async function closePreview() {
  await browser('click', closeButton)
  await wait('!' + isOpen)
}

async function assertDownload(button: string, name: string, bytes: Buffer) {
  const destination = join(temporary, 'received-' + randomUUID())
  await browser('download', button, destination)
  assert.deepEqual(await readFile(destination), bytes)
  assert.equal(await evaluate('window.previewProbe.downloads.at(-1)'), name)
}

async function verifyScreenshot(width: number, height: number) {
  const destination = join(temporary, 'screenshot-' + randomUUID() + '.png')
  await browser('download', screenshotButton, destination)
  const png = await readFile(destination)
  assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
  assert.equal(png.readUInt32BE(16), width)
  assert.equal(png.readUInt32BE(20), height)
  return evaluate('window.previewProbe.downloads.at(-1)')
}

async function assertError(kind: string, message: string) {
  await wait(query(dialog + ' [role=alert]') + '?.textContent.trim() === ' + JSON.stringify(message))
  assert.equal(await evaluate('window.previewProbe.warnings.at(-1)?.[1]'), kind)
  assert.equal(await evaluate('!!' + query(saveButton)), true)
}

try {
  temporary = await mkdtemp(join(tmpdir(), 'bittern-attachment-preview-'))
  const owner = await createAccount('preview-owner')
  const outsider = await createAccount('preview-other')
  const project = (await json('GET', '/projects', undefined, owner.token)).items[0]
  const task = await json('POST', '/projects/' + project.id + '/tasks', {title: '添付の確認'}, owner.token)
  const attachments = '/tasks/' + task.id + '/attachments'
  // Synthetic PNG, VP8 WebM, and H.264/AAC MP4 fixtures; see fixtures/generate.mts.
  const png = await readFile(new URL('fixtures/attachment-preview.png', import.meta.url))
  const webm = await readFile(new URL('fixtures/attachment-preview.webm', import.meta.url))
  const mp4 = await readFile(new URL('fixtures/attachment-preview.mp4', import.meta.url))
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><rect width="20" height="10"/></svg>')
  const fixtures = [
    {name: '図面.png', mime: 'application/octet-stream', bytes: png},
    {name: '手順.webm', mime: 'video/webm', bytes: webm},
    {name: '手順.mp4', mime: 'video/mp4', bytes: mp4},
    {name: '図形.svg', mime: 'image/svg+xml', bytes: svg},
    {name: '拡張子を変えた図形.png', mime: 'image/png', bytes: svg},
    {name: '削除済み.png', mime: 'image/png', bytes: png},
  ]
  const data = new FormData()
  for (const file of fixtures) data.append('files', new File([file.bytes], file.name, {type: file.mime}))
  const {success} = await json('POST', attachments, data, owner.token)
  const [image, video, mp4Video, vector, corrupt, missing] = success
  assert.equal(image.file.mime, 'application/octet-stream')
  const unauthenticated = await request('GET', attachments + '/' + image.id)
  assert.equal(unauthenticated.status, 401)
  const forbidden = await request('GET', attachments + '/' + image.id, undefined, outsider.token)
  assert.equal(forbidden.status, 404)

  await browser('open', origin)
  await login(owner)
  await browser('wait', row(task.id))
  await installProbe()
  await browser('click', row(task.id))
  await browser('wait', previewButton(image.id))
  assert.deepEqual(await evaluate('window.previewProbe.requests'), [], 'opening the task should not fetch file bytes')
  await browser('fill', '#editor [name=title]', '編集中の題名')

  await browser('click', previewButton(image.id))
  const img = query(dialog + ' img')
  await wait(img + '?.naturalWidth === 48')
  assert.equal(await evaluate(query(screenshotButton)), null)
  assert.equal(await evaluate(img + '.naturalHeight'), 32)
  assert.deepEqual(await evaluate('window.previewProbe.downloads'), [], 'previewing should not start a download')
  await assertDownload(saveButton, image.file.name, png)
  await browser('set', 'viewport', '390', '844')
  assert.equal(await evaluate(`(() => {
    const preview = ${query(dialog)}
    const box = preview.getBoundingClientRect()
    const image = ${img}.getBoundingClientRect()
    const buttons = [...preview.querySelectorAll('[data-preview-close], [data-preview-download]')]
    return box.left >= 0 && box.right <= innerWidth && preview.scrollWidth <= preview.clientWidth &&
      Math.abs(image.width / image.height - 48 / 32) < 0.02 &&
      buttons.length === 2 && buttons.every(button => button.getClientRects().length)
  })()`), true)
  await browser('press', 'Escape')
  await wait('!' + isOpen)
  assert.equal(await evaluate(`document.activeElement === ${query(previewButton(image.id))}`), true)
  assert.equal(await evaluate(query('#editor [name=title]') + '.value'), '編集中の題名')
  assert.equal((await json('GET', '/tasks/' + task.id, undefined, owner.token)).title, task.title)
  console.log('PASS image preview, legacy MIME fallback, no eager download, original file export, mobile and editor draft')

  const player = query(dialog + ' video')
  const shoot = query(screenshotButton)
  const captureReady = shoot + '?.disabled === false'
  const requestCountBefore = await evaluate('window.previewProbe.requests.length')
  for (const attachment of [video, mp4Video]) {
    await browser('click', previewButton(attachment.id))
    await wait(player + '?.readyState >= 1')
    await wait(captureReady)
    const [width, height] = await evaluate(`[${player}.videoWidth, ${player}.videoHeight]`)
    assert.equal(await evaluate(player + '.controls && ' + player + '.paused && ' + player + '.currentTime === 0'), true)
    await browser('eval', `(async () => { const player = ${player}; window.previousPreview = player; await player.play(); return true })()`)
    await wait(player + '?.currentTime > 0')
    assert.match(await verifyScreenshot(width, height), /^手順-00h00m0[0-2]s[0-9]{3}\.png$/)
    assert.equal(await evaluate(player + '.paused'), false)
    await browser('eval', player + '.pause()')
    await browser('eval', player + '.currentTime = 1.5')
    await wait(player + '?.currentTime === 1.5 && !' + player + '.seeking')
    await wait(captureReady)
    assert.equal(await verifyScreenshot(width, height), '手順-00h00m01s500.png')
    assert.equal(await evaluate(player + '.paused'), true)
    await closePreview()
    await wait('window.previousPreview.paused')
    console.log('PASS ' + attachment.file.mime + ' starts paused, plays on request, seeks and stops when the preview closes')
  }

  assert.equal(await evaluate('window.previewProbe.requests.length'), requestCountBefore + 2)
  const unchanged = await json('GET', attachments, undefined, owner.token)
  assert.deepEqual(unchanged.items.map((file: {id: string | number}) => file.id), success.map((file: {id: string | number}) => file.id))

  await browser('click', previewButton(mp4Video.id))
  await wait(captureReady)
  await browser('eval', `(() => {
    const video = ${player}
    Object.defineProperty(video, 'seeking', {configurable: true, value: true})
    video.dispatchEvent(new Event('seeking'))
  })()`)
  await wait(shoot + '?.disabled')
  await browser('eval', `(() => {
    const video = ${player}
    delete video.seeking
    video.dispatchEvent(new Event('seeked'))
    const encode = HTMLCanvasElement.prototype.toBlob
    window.restoreEncode = () => { HTMLCanvasElement.prototype.toBlob = encode }
    HTMLCanvasElement.prototype.toBlob = callback => callback(null)
  })()`)
  await wait(captureReady)
  await browser('click', screenshotButton)
  await wait(query(dialog + ' [role=alert]') + '?.textContent.includes("スクリーンショットを作成できませんでした")')
  assert.deepEqual(await evaluate('window.previewProbe.captureWarnings'), [['bittern-attachment-screenshot-failure']])
  await browser('eval', 'window.restoreEncode()')
  const [mp4Width, mp4Height] = await evaluate(`[${player}.videoWidth, ${player}.videoHeight]`)
  assert.equal(await verifyScreenshot(mp4Width, mp4Height), '手順-00h00m00s000.png')

  const downloads = await evaluate('window.previewProbe.downloads.length')
  await browser('eval', `(() => {
    HTMLCanvasElement.prototype.toBlob = function(callback) {
      window.encodeCalls = (window.encodeCalls ?? 0) + 1
      window.restoreCanvasResult = () => callback(new Blob(['synthetic'], {type: 'image/png'}))
    }
    for (let attempt = 0; attempt < 2; attempt++) ${shoot}.click()
  })()`)
  await wait(shoot + '?.disabled')
  assert.equal(await evaluate('window.encodeCalls'), 1)
  await closePreview()
  await browser('click', previewButton(video.id))
  await wait(captureReady)
  await browser('eval', 'window.restoreCanvasResult(); window.restoreEncode()')
  assert.equal(await evaluate('window.previewProbe.downloads.length'), downloads)
  assert.equal(await evaluate(shoot + '.getBoundingClientRect().right <= innerWidth'), true)
  await closePreview()
  console.log('PASS native-resolution PNG capture, failure and retry, seek and encode gating, stale capture, mobile and unchanged attachments')

  await assertDownload(downloadButton(vector.id), vector.file.name, svg)
  assert.equal(await evaluate(isOpen), false)
  await browser('click', previewButton(corrupt.id))
  await assertError('decode', 'この画像を表示できません。')
  assert.equal(await evaluate('!!' + img), false)
  await assertDownload(saveButton, corrupt.file.name, svg)
  await closePreview()
  await browser('eval', `window.previewProbe.failId = ${image.id}`)
  await browser('click', previewButton(image.id))
  await assertError('fetch', '添付ファイルを読み込めませんでした。')
  await assertDownload(saveButton, image.file.name, png)
  await closePreview()
  await json('DELETE', attachments + '/' + missing.id, undefined, owner.token)
  await browser('click', previewButton(missing.id))
  await assertError('fetch', '添付ファイルが見つかりません。')
  assert.deepEqual(await evaluate('window.previewProbe.warnings'), [
    ['bittern-attachment-preview-failure', 'decode'],
    ['bittern-attachment-preview-failure', 'fetch'],
    ['bittern-attachment-preview-failure', 'fetch'],
  ])
  await closePreview()
  console.log('PASS unsupported files, display and fetch errors, health metric without attachment information, and owner authorization')

  await browser('eval', `window.previewProbe.holdId = ${mp4Video.id}`)
  await browser('click', previewButton(mp4Video.id))
  await wait('!!window.previewProbe.release')
  await wait(shoot + '?.disabled')
  await closePreview()
  await browser('click', previewButton(video.id))
  await wait(player + '?.readyState >= 1')
  await browser('eval', '(async () => { window.previewProbe.release(); await new Promise(resolve => requestAnimationFrame(resolve)) })()')
  assert.equal(await evaluate('!!' + player), true)
  assert.equal(await evaluate(query(dialog + ' h2') + '.textContent'), video.file.name)
  await closePreview()
  console.log('PASS loading disables capture and a delayed video cannot replace a newer preview')

  await browser('open', origin + '/?attachment-screenshot=off')
  await browser('wait', row(task.id))
  await installProbe()
  await browser('click', row(task.id))
  await browser('click', previewButton(mp4Video.id))
  await wait(player + '?.readyState >= 1')
  assert.equal(await evaluate(query(screenshotButton)), null)
  assert.equal(await evaluate(player + '.controls'), true)
  await assertDownload(saveButton, mp4Video.file.name, mp4)
  await closePreview()

  await browser('open', origin + '/?attachment-preview=off')
  await browser('wait', row(task.id))
  await installProbe()
  await browser('click', row(task.id))
  await browser('wait', downloadButton(image.id))
  await assertDownload(downloadButton(image.id), image.file.name, png)
  assert.equal(await evaluate(isOpen), false)
  console.log('PASS opt-out restores the attachment download interaction')
} finally {
  await browser('close').catch(() => {})
  await new Promise(resolve => server.close(resolve))
  if (temporary) await rm(temporary, {recursive: true, force: true})
}
