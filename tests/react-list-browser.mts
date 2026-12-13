// Run with node tests/react-list-browser.mts. Uses one agent-browser profile and an in-memory server.
import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {promisify} from 'node:util'
import {createApp} from '../server.mts'
import {authClient, testAuthSecret} from './fixtures/session.mts'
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
import {mkdtempSync, writeFileSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

const directory = mkdtempSync(join(tmpdir(), 'bittern-list-'))
const init = join(directory, 'observe.js')
writeFileSync(init, `
  const observer = new MutationObserver(() => {
    if (document.querySelectorAll('#results .row').length === 100) {
      window.listReady = performance.now()
      observer.disconnect()
    }
  })
  observer.observe(document, {subtree:true, childList:true})
`)
let browserSession: string

async function checkInteractions(token: string, result: {syncMs?: number, retained?: boolean}) {
  // The same button must still be usable after a real save in a second tab.
  const first = (await browser('tab','list')).tabs.find((t: {active: boolean})=>t.active).tabId
  await browser('click','.row:first-child .task')
  await browser('wait','dialog[open]')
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
  for (const view of ['table','gantt','board']) {
    await browser('click','[data-view="'+view+'"]')
    await browser('wait','[data-react-list]','--state','detached')
    const container = {table:'tbody',gantt:'.timeline',board:'.board'}[view]
    await browser('wait',container+' .task')
    assert.equal(await evaluate(`document.querySelectorAll('${container} .task').length`),100)
    await browser('click',container+' .task')
    await browser('wait','#editor input[name=title]')
    await browser('press','Escape')
    await browser('click','[data-view="list"]')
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
    await browser('--init-script', init, 'open', origin + '/style.css')
    await evaluate(`sessionStorage.setItem('token',${JSON.stringify(token)})`)
    await browser('open', origin)
    await browser('wait', '#results .row:nth-child(100)', '--timeout', '5000')
    const result = await evaluate(`(() => {
      const scripts = performance.getEntriesByType('resource').filter(r=>r.name.endsWith('.js'))
      return {ms:window.listReady, bytes:scripts.reduce((n,r)=>n+r.decodedBodySize,0),
        scripts:scripts.map(r=>new URL(r.name).pathname)}
    })()`)
    assert.ok(result.ms > 0 && result.bytes > 0)
    assert.deepEqual(result.scripts,['/app.js'])
    assert.equal(await evaluate("document.querySelector('.row .tag:last-of-type').textContent"),'試行')
    await checkInteractions(token,result)
    await checkLifecycle()
    await checkRegistration()
    return result
  } finally {
    await browser('close').catch(()=>{})
  }
}

try {
  const {token} = await register('list-check')
  const project = (await api('GET','/projects',undefined,token)).items[0]
  for(let i=1;i<=100;i++) {
    await api('POST','/projects/'+project.id+'/tasks',{title:'Task '+i, ...(i===1 && {
      tags:['<tag>', '試行'], priority:3, due_date:'2020-02-01T10:00:00Z',
    })},token)
  }
  console.log(JSON.stringify(await measure(token)))
} finally {
  rmSync(directory,{recursive:true,force:true})
  server.close()
}
