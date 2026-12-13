// Run with node tests/react-list-browser.mts. Uses one agent-browser profile and an in-memory server.
import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {mkdtempSync, writeFileSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {promisify} from 'node:util'
import {createApp} from '../server.mts'
import type {AddressInfo} from 'node:net'

const run = promisify(execFile)
async function browser(...args: string[]) {
  const {stdout} = await run('agent-browser', ['--session', browserSession, '--json', ...args], {timeout: 15000})
  const result = JSON.parse(stdout)
  assert.ok(result.success, result.error)
  return result.data
}
async function evaluate(script: string) {
  return (await browser('eval', script)).result
}

const server = createApp({dbPath: ':memory:'})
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
  await api('POST', '/register', {username, password, email: username + '@example.org'})
  const {token} = await api('POST', '/login', {username, password})
  return {username, password, token}
}
const directory = mkdtempSync(join(tmpdir(), 'bittern-list-'))
const init = join(directory, 'observe.js')
const withoutWebGL = join(directory, 'no-webgl.js')
writeFileSync(init, `
  const getContext = HTMLCanvasElement.prototype.getContext
  HTMLCanvasElement.prototype.getContext = function (kind, ...options) {
    if (kind === 'webgl2') window.glassContextStarted ??= performance.now()
    return Reflect.apply(getContext, this, [kind, ...options])
  }
  const observer = new MutationObserver(() => {
    if (document.querySelectorAll('#results .row').length === 100) {
      window.listReady = performance.now()
      observer.disconnect()
    }
  })
  observer.observe(document, {subtree:true, childList:true})
`)
writeFileSync(withoutWebGL, `
  const getContext = HTMLCanvasElement.prototype.getContext
  HTMLCanvasElement.prototype.getContext = function (kind, ...options) {
    if (kind === 'webgl2') return null
    return Reflect.apply(getContext, this, [kind, ...options])
  }
`)
let browserSession: string

const viewLabels = {list: 'リスト', board: 'カンバン', table: 'テーブル', gantt: 'ガント'}
const viewGroup = '#views [role="radiogroup"][aria-label="表示形式"]'
const chooseView = (label: string) => browser('find', 'role', 'radio', 'click', '--name', label, '--exact')
const editorName = `document.getElementById(document.querySelector('dialog[open]').getAttribute('aria-labelledby'))?.textContent`

async function seedSession(token: string, initScript?: string) {
  await browser(...(initScript ? ['--init-script', initScript] : []), 'open', origin + '/style.css')
  await evaluate(`sessionStorage.setItem('token',${JSON.stringify(token)})`)
}

async function checkGlassControls(mode: 'normal' | 'no-webgl' | 'reduced-motion', width: string) {
  await browser('wait', viewGroup, '--timeout', '5000')
  const name = (element: string) => `(${element})?.getAttribute('aria-label') ?? (${element})?.textContent?.trim()`
  const group = `document.querySelector(${JSON.stringify(viewGroup)})`
  const checked = `${group}.querySelector('[role="radio"][aria-checked="true"]')`
  const focused = `document.activeElement?.closest('[role="radio"]')`
  const layoutMessage = `${mode} at ${width}px`
  await browser('wait', '#create', '--timeout', '5000')
  assert.equal(await evaluate("document.querySelector('#create') instanceof HTMLButtonElement"), true, `${layoutMessage}: create is a native button`)
  assert.deepEqual(await evaluate(`Array.from(${group}.querySelectorAll('[role="radio"]'), option => ${name('option')})`),
    Object.values(viewLabels), `${layoutMessage}: view names`)
  assert.equal(await evaluate(name(checked)), viewLabels.list, `${layoutMessage}: initial view`)
  assert.equal(await evaluate(`
    document.documentElement.scrollWidth <= document.documentElement.clientWidth &&
    Array.from(${group}.querySelectorAll('[role="radio"]')).every(option => {
      const {left, right} = option.getBoundingClientRect()
      return left >= 0 && right <= document.documentElement.clientWidth
    })
  `), true, `${layoutMessage}: display controls fit the viewport`)

  // Establish whether this browser can run the renderer independently from the two controls.
  const supportsWebGL = await evaluate(`(() => {
    const context = document.createElement('canvas').getContext('webgl2')
    context?.getExtension('WEBGL_lose_context')?.loseContext()
    return Boolean(context)
  })()`)
  assert.equal(await evaluate("matchMedia('(prefers-reduced-motion: reduce)').matches"), mode === 'reduced-motion', layoutMessage)
  if (mode === 'normal' && supportsWebGL) {
    await browser('wait', '#create[data-glass-ready]')
    await browser('wait', '#bell[data-glass-ready]')
    await browser('wait', '.search-field[data-glass-ready] #search')
    await browser('wait', '.toolbar .glass-field[data-glass-ready] #sort')
    await browser('wait', `${viewGroup} [data-glass-highlight]`)
    assert.equal(await evaluate(`Boolean(${group}.querySelector('canvas[aria-hidden="true"]'))`), true, 'view lens is decorative')
  }
  if (mode === 'no-webgl') {
    assert.equal(supportsWebGL, false, 'WebGL2 was disabled before app initialization')
    assert.equal(await evaluate("document.querySelector('#create').hasAttribute('data-glass-ready')"), false, layoutMessage)
  }

  await browser('focus', `${viewGroup} [aria-checked="true"]`)
  const nextKey = await evaluate(`${group}.getAttribute('aria-orientation') === 'vertical' ? 'ArrowDown' : 'ArrowRight'`)
  for (const [view, container] of [['board', '.board'], ['table', 'tbody'], ['gantt', '.timeline']] as const) {
    await browser('press', nextKey)
    await browser('wait', container + ' .task')
    assert.equal(await evaluate(name(checked)), viewLabels[view], `${layoutMessage}: keyboard selected ${view}`)
    assert.equal(await evaluate(name(focused)), viewLabels[view], `${layoutMessage}: focus moved to ${view}`)
  }

  await evaluate(`(() => {
    const root = ${group}
    window.lensMoved = false
    new MutationObserver(records => {
      if (root.hasAttribute('data-glass-moving') || records.some(record => record.oldValue !== null)) window.lensMoved = true
    }).observe(root, {attributes: true, attributeOldValue: true, attributeFilter: ['data-glass-moving']})
  })()`)
  await chooseView(viewLabels.list)
  await browser('wait', '[data-react-list] .task')
  if (mode === 'normal' && supportsWebGL) {
    await browser('wait', '--fn', 'window.lensMoved === true', '--timeout', '5000')
  } else {
    await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
    assert.equal(await evaluate('window.lensMoved'), false, `${layoutMessage}: lens stayed still`)
  }

  await browser('focus', '#create')
  await browser('press', 'Enter')
  await browser('wait', '#editor input[name=title]')
  assert.equal(await evaluate(editorName), 'タスクを追加')
  if (mode === 'normal' && supportsWebGL) {
    await browser('wait', '#editor .glass-field[data-glass-ready] input[name=title]')
    await browser('scrollintoview', '#editor .primary')
    await browser('wait', '#editor .primary[data-glass-ready]')
  }
  assert.equal(await evaluate(`(() => {
    const dialog = document.querySelector('dialog[open]')
    return dialog.scrollWidth <= dialog.clientWidth
  })()`), true, `${layoutMessage}: editor fits without horizontal scrolling`)
  await browser('press', 'Escape')
  assert.equal(await evaluate("document.activeElement?.id"), 'create', `${layoutMessage}: editor returned focus to create`)
  await browser(width === '320' ? 'tap' : 'click', '#create')
  await browser('wait', '#editor input[name=title]')
  await browser('press', 'Escape')
  console.log(`PASS glass controls (${layoutMessage}${supportsWebGL ? ', WebGL2 available' : ', CSS fallback'})`)
}

async function checkGlassFallback(token: string, mode: 'no-webgl' | 'reduced-motion', width: string) {
  browserSession = 'glass-' + randomUUID().slice(0, 8)
  try {
    await seedSession(token, mode === 'no-webgl' ? withoutWebGL : undefined)
    await browser('set', 'viewport', width, '844')
    if (mode === 'reduced-motion') await browser('set', 'media', 'light', 'reduced-motion')
    await browser('open', origin)
    await checkGlassControls(mode, width)
  } finally {
    await browser('close').catch(()=>{})
  }
}

async function checkNarrowToolbar() {
  // Resize after the lens has rendered so a canvas sized for desktop cannot extend the page.
  await browser('set', 'viewport', '320', '844')
  const layout = await evaluate(`(() => {
    const input = document.querySelector('#quick input')
    const style = getComputedStyle(input)
    const context = document.createElement('canvas').getContext('2d')
    context.font = getComputedStyle(input, '::placeholder').font
    return {
      viewport: document.documentElement.clientWidth,
      page: document.documentElement.scrollWidth,
      available: input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
      hint: context.measureText(input.placeholder).width,
    }
  })()`)
  assert.equal(layout.viewport, 320)
  assert.ok(layout.page <= layout.viewport, 'glass lens extends the page: ' + JSON.stringify(layout))
  assert.ok(layout.hint <= layout.available, 'quick-add hint is clipped: ' + JSON.stringify(layout))
  await browser('set', 'viewport', '1280', '844')
}

async function checkInteractions(token: string, result: {syncMs?: number, retained?: boolean}) {
  // The same button must still be usable after a real save in a second tab.
  const first = (await browser('tab','list')).tabs.find((t: {active: boolean})=>t.active).tabId
  await browser('click','.row:first-child .task')
  await browser('wait','dialog[open]')
  assert.equal(await evaluate(editorName), 'タスクを編集')
  await browser('press','Escape')
  assert.equal(await evaluate("document.activeElement === document.querySelector('.task')"),true)
  await evaluate(`(() => {
    const button = document.querySelector('.task')
    const star = document.querySelector('.row:nth-child(2) .star')
    const before = star.ariaPressed
    const observer = new MutationObserver(() => {
      if (document.querySelector('.row:nth-child(2) .star')?.ariaPressed === before) return
      window.received = {at:Date.now(), retained:document.activeElement === button}
      observer.disconnect()
    })
    observer.observe(document.querySelector('#results'), {subtree:true,childList:true,attributes:true})
  })()`)
  await browser('tab','new',origin+'/style.css')
  await evaluate(`sessionStorage.setItem('token',${JSON.stringify(token)})`)
  await browser('open',origin)
  await browser('wait','.row:nth-child(2) .star')
  await evaluate(`(() => {
    const original = window.fetch
    window.writes = 0
    window.fetch = async (...args) => {
      const patch = args[1]?.method === 'PATCH'
      if (patch) window.writes++
      const response = await original(...args)
      if (patch && response.ok) window.saved = Date.now()
      return response
    }
  })()`)
  await browser('click','.row:nth-child(2) .star')
  await browser('wait','--fn','!!window.saved','--timeout','3000')
  const saved = await evaluate('window.saved')
  await browser('wait','1050')
  assert.equal(await evaluate('window.writes'),1)
  await browser('tab',first)
  const received = await evaluate('window.received')
  assert.ok(received && received.at>=saved && received.at-saved<=1000, JSON.stringify({received,saved}))
  result.syncMs = received.at-saved
  result.retained = received.retained
  assert.equal(received.retained,true)
}

async function checkLifecycle() {
  for (const view of ['table','gantt','board'] as const) {
    await chooseView(viewLabels[view])
    await browser('wait','[data-react-list]','--state','detached')
    const container = {table:'tbody',gantt:'.timeline',board:'.board'}[view]
    await browser('wait',container+' .task')
    assert.equal(await evaluate(`document.querySelectorAll('${container} .task').length`),100)
    await browser('click',container+' .task')
    await browser('wait','#editor input[name=title]')
    await browser('press','Escape')
    await chooseView(viewLabels.list)
    await browser('wait','[data-react-list] .task')
  }
  await browser('fill','#search','unmatched text')
  await browser('wait','[data-react-list] .empty')
  await browser('fill','#search','')
  await browser('wait','[data-react-list] .task')
  await evaluate(`(() => {
    window.checkWrites = 0
    const original = window.fetch
    window.fetch = (...args) => {
      if (args[1]?.method === 'PATCH' && ++window.checkWrites === 1)
        return Promise.reject(new TypeError('Simulated save failure'))
      return original(...args)
    }
  })()`)
  await browser('click','.row:first-child [data-check]')
  await browser('wait','--fn', "window.checkWrites === 1 && !document.querySelector('[data-check]').checked", '--timeout','3000')
  await browser('click','.row:first-child [data-check]')
  await browser('wait','--fn', "document.querySelectorAll('#results .row').length === 99", '--timeout','3000')
  assert.equal(await evaluate('window.checkWrites'),2)
  await browser('reload')
  await browser('wait','[data-react-list] .row:nth-child(99)')
  await browser('click','#logout')
  await browser('wait','#login')
  assert.equal(await evaluate("document.querySelector('#workspace')"),null)
}

async function checkRegistration() {
  assert.equal(await evaluate(`Boolean(document.querySelector('#login [name=username]')?.closest('.glass-field[data-glass-host]')
    && document.querySelector('#login .primary[data-glass-host]'))`), true, 'login fields and submit use glass')
  await browser('click','#switch')
  await browser('fill','[name=username]','react-second')
  await browser('fill','[name=email]','react-second@example.org')
  await browser('fill','[name=password]',randomUUID())
  await browser('click','#login .primary')
  await browser('wait','#newProject')
  await browser('wait','#results .empty')
  await browser('click','#newProject')
  await browser('fill','#editor [name=title]','移行確認')
  await browser('click','#editor .primary')
  await browser('wait','--fn',"document.querySelector('#title').textContent === '移行確認'",'--timeout','5000')
  await browser('click','#create')
  await browser('fill','#editor [name=title]','デザイン確認')
  await browser('click','#editor .primary')
  await browser('wait','.row .task')
  await browser('click','#settings')
  await browser('fill','#editor [name=title]','レビュー')
  await browser('click','#editor .primary')
  await browser('wait','--fn',"document.querySelector('#title').textContent === 'レビュー'",'--timeout','5000')
  assert.equal(await evaluate("document.querySelector('.row .task').textContent"),'デザイン確認')
  assert.equal(await evaluate("document.querySelectorAll('.row').length"),1)
}

async function measure(token: string) {
  browserSession = 'list-' + randomUUID().slice(0,8)
  try {
    await seedSession(token, init)
    await browser('set', 'viewport', '1280', '844')
    await browser('open', origin)
    await browser('wait', '#results .row:nth-child(100)', '--timeout', '5000')
    const result = await evaluate(`(() => {
      const scripts = performance.getEntriesByType('resource').filter(r=>r.name.endsWith('.js'))
      return {ms:window.listReady, bytes:scripts.reduce((n,r)=>n+r.decodedBodySize,0),
        scripts:scripts.map(r=>new URL(r.name).pathname)}
    })()`)
    assert.ok(result.ms > 0 && result.bytes > 0)
    assert.deepEqual(result.scripts,['/app.js'])
    const {requests} = await browser('network', 'requests')
    assert.ok(requests.some((request: {url: string}) => request.url === origin + '/app.js'), 'captured app startup requests')
    assert.deepEqual(requests.filter((request: {url: string}) => new URL(request.url).origin !== origin), [], 'startup requests stay local')
    assert.equal(await evaluate("document.querySelector('.row .tag:last-of-type').textContent"),'試行')
    await checkGlassControls('normal', '1280')
    assert.equal(await evaluate('window.glassContextStarted > window.listReady'), true, 'the list renders before WebGL initialization')
    await checkNarrowToolbar()
    await checkInteractions(token,result)
    await checkLifecycle()
    await checkRegistration()
    return result
  } finally {
    await browser('close').catch(()=>{})
  }
}

try {
  const {username, password, token} = await register('list-check')
  const project = (await api('GET','/projects',undefined,token)).items[0]
  for(let i=1;i<=100;i++) {
    await api('POST','/projects/'+project.id+'/tasks',{title:'Task '+i, ...(i===1 && {
      tags:['<tag>', '試行'], priority:3, due_date:'2020-02-01T10:00:00Z',
    })},token)
  }
  console.log(JSON.stringify(await measure(token)))
  const fallback = await api('POST', '/login', {username, password})
  await checkGlassFallback(fallback.token, 'no-webgl', '320')
  await checkGlassFallback(fallback.token, 'reduced-motion', '390')
} finally {
  rmSync(directory,{recursive:true,force:true})
  server.close()
}
