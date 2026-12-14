// Requires agent-browser and an isolated, short-lived server.
import {readFile} from 'node:fs/promises'
import {once} from 'node:events'
import {randomBytes,randomUUID} from 'node:crypto'
import assert from 'node:assert/strict'
import {createApp} from '../server.mts'
import {totp} from './fixtures/session.mts'
import type {AddressInfo} from 'node:net'

const server=createApp({dbPath:':memory:',authSecret:randomBytes(32).toString('base64url')})
server.listen(0,'127.0.0.1')
await once(server,'listening')
const origin='http://127.0.0.1:'+(server.address() as AddressInfo).port
const username='test'+randomUUID().slice(0,8)
const password=randomUUID()
let token: string
async function call(method: string,path: string,body?: unknown){
  const r=await fetch(origin+'/api/v2'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)})
  assert(r.ok)
  return r.json()
}
// /api/auth is better-auth: same-origin like the page, Bearer token in set-auth-token.
async function auth(path: string,body: unknown,bearer?: string){
  const headers: Record<string,string>={'Content-Type':'application/json',Origin:origin}
  if(bearer)headers.Authorization='Bearer '+bearer
  const r=await fetch(origin+'/api/auth'+path,{method:'POST',headers,body:JSON.stringify(body)})
  assert(r.ok,path+' '+r.status+' '+await r.clone().text())
  return {data:await r.json(),token:r.headers.get('set-auth-token') ?? ''}
}
// RFC 6238 TOTP (SHA-1, 30 s, 6 digits), as an authenticator app computes it.
// Run browser commands asynchronously so the HTTP server can serve the page.
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
const run=promisify(execFile)
const browser=(...args: string[])=>run('agent-browser',['--session',username,...args],{timeout:20000})
async function checkBrand() {
  await browser('eval', `(async () => {
    const brand = document.querySelector('.brand')
    const icon = brand.querySelector('img')
    await icon.decode()
    const tab = document.querySelector('link[rel="icon"]')
    if (tab?.href !== location.origin + '/icon.svg' || icon.src !== tab.href ||
        icon.width !== 32 || icon.height !== 32 || icon.alt !== '' ||
        brand.innerText.trim() !== 'Bittern') throw Error('Unexpected Bittern branding')
    const source = icon.src
    icon.src = 'data:image/png,invalid'
    await icon.decode().catch(() => {})
    if (icon.naturalWidth || brand.innerText.trim() !== 'Bittern') throw Error('Missing fallback')
    icon.src = source
    await icon.decode()
  })()`)
}
const list = '#results [data-react-list]'
try{
  token=(await auth('/sign-up/email',{username,name:username,password,email:username+'@example.org'})).token
  const [inbox]=(await call('GET','/projects')).items
  await call('PATCH','/projects/'+inbox.id,{is_archived:true})
  const p=await call('POST','/projects',{title:'Active'})
  const t=await call('POST','/projects/'+p.id+'/tasks',{title:'draft',tags:['a,b'],due_date:'2026-12-10T15:36:00Z'})
  const icon = await fetch(origin+'/icon.svg')
  assert.equal(icon.status,200)
  assert.match(icon.headers.get('content-type') ?? '',/^image\/svg\+xml\b/)
  assert.equal(await icon.text(),await readFile('assets/icon.svg','utf8'))
  await browser('open',origin)
  await browser('wait','#login')
  await checkBrand()
  await browser('fill','[name=username]',username)
  await browser('fill','[name=password]',password)
  await browser('click','#login .primary')
  await browser('wait', list + ' .task')
  await checkBrand()
  console.log('PASS shared icon and accessible brand before and after login')
  await browser('click', list + ' .task')
  await browser('fill','#editor [name=title]','revised')
  await call('PATCH','/tasks/'+t.id,{priority:4})
  await browser('click','#editor .primary')
  await browser('wait','--text','revised')
  const revised=await call('GET','/tasks/'+t.id)
  assert.deepEqual(revised.tags,t.tags)
  assert.equal(revised.due_date,t.due_date)
  assert.equal(revised.priority,4)
  await browser('fill','#quick input','second')
  await browser('press','Enter')
  await browser('wait','--text','second')
  assert.equal((await call('GET','/projects/'+p.id+'/tasks')).total,2)
  for(let i=0;i<50;i++)await call('POST','/projects/'+p.id+'/tasks',{title:'Card '+i})
  await browser('click','[data-page="'+p.id+'"]')
  await browser('find','role','radio','click','--name','カンバン','--exact')
  await browser('wait','#newBucket')
  await browser('wait', list, '--state', 'detached')
  await browser('wait','[data-move="'+t.id+'"]')
  await browser('click','#newBucket')
  await browser('fill','#editor [name=title]','Waiting')
  await browser('click','#editor .primary')
  await browser('wait','--text','Waiting')
  const board=p.views.find((v: {view_kind: string})=>v.view_kind==='kanban')
  const path='/projects/'+p.id+'/views/'+board.id+'/buckets'
  const waiting=(await call('GET',path)).items.find((b: {title: string})=>b.title==='Waiting')
  await browser('select','[data-move="'+t.id+'"]',String(waiting.id))
  await browser('wait','[data-status="'+waiting.id+'"] .task')
  const moved=(await call('GET',path+'/tasks')).items.find((b: {id: unknown})=>b.id===waiting.id)
  assert.equal(moved.tasks[0].id,t.id)
  await browser('click','[data-status="'+waiting.id+'"] .task')
  await browser('upload','.attachments input',new URL('../docs/boundaries.md',import.meta.url).pathname)
  await browser('wait','[data-download]')
  assert.equal((await call('GET','/tasks/'+t.id+'/attachments')).items[0].file.name,'boundaries.md')
  await browser('press','Escape')
  await browser('find','role','radio','click','--name','リスト','--exact')
  await browser('wait', list + ' [data-task="'+t.id+'"]')
  await browser('click', list + ' [data-task="'+t.id+'"]')
  await browser('select','#schedule-repeat','weekly')
  await browser('click','#schedule-add-reminder')
  await browser('select','[data-reminder-kind]','relative')
  await browser('click','#editor .actions .primary')
  await browser('wait','--text','毎週')
  const scheduled=await call('GET','/tasks/'+t.id)
  assert.equal(scheduled.repeat_after,604800)
  assert.equal(scheduled.reminders[0].relative_period,-3600)
  await browser('click','[data-page=repeating]')
  await browser('click','[data-check="'+t.id+'"]')
  await browser('wait','--text','次の期限')
  const next=await call('GET','/tasks/'+t.id)
  assert.equal(next.done,false)
  assert.ok(Date.parse(next.due_date)>Date.parse(scheduled.due_date))
  await browser('click','[data-page="'+p.id+'"]')
  await browser('find','role','radio','click','--name','カンバン','--exact')
  await browser('wait','[data-move="'+t.id+'"]')
  let bucketReads=0
  server.on('request',request=>{
    if(request.method==='GET' && request.url.startsWith('/api/v2'+path+'/tasks?')) bucketReads++
  })
  const alertTask=await call('POST','/projects/'+p.id+'/tasks',{title:'Inbox alert',reminders:[{reminder:'2021-01-01T10:00:00Z'}]})
  await browser('click','#bell')
  await browser('wait','--fn',`Array.from(document.querySelectorAll('#alerts [data-alert]')).some(el=>el.textContent.includes('Inbox alert'))`)
  await browser('wait','#bell.has-unread')
  await browser('click','#readAll')
  await browser('wait','#readAll:disabled')
  assert.ok((await call('GET','/notifications')).items.every((n: {read_at: string})=>Date.parse(n.read_at)>0))
  assert.equal(bucketReads,0,'inbox updates must not refetch board columns')
  const alert=(await call('GET','/notifications')).items.find((n: {notification: {task: {id: unknown}}})=>n.notification.task.id===alertTask.id)
  await call('PATCH','/tasks/'+alertTask.id,{title:'Updated after reminder'})
  // A second refresh starts while the first notification lookup is in flight.
  await browser('eval',`(() => {
    const original = window.fetch
    window.taskReads = []
    window.fetch = async (...args) => {
      const response = await original(...args)
      if (args[0].startsWith('/api/v2/tasks?') && window.taskReads.length < 2) {
        await new Promise(resolve=>window.taskReads.push(resolve))
      }
      return response
    }
  })()`)
  await browser('click','[data-alert="'+alert.id+'"]')
  await browser('wait','--fn','window.taskReads.length===1','--timeout','3000')
  await call('PATCH','/tasks/'+alertTask.id,{title:'Latest during notification'})
  await browser('click','[data-star="'+t.id+'"]')
  await browser('wait','--fn','window.taskReads.length===2','--timeout','3000')
  await browser('eval','window.taskReads[0]()')
  await browser('eval','window.taskReads[1]()')
  await browser('wait','--fn',`document.querySelector('#editor [name=title]')?.value === 'Latest during notification'`,'--timeout','3000')
  await browser('wait','--fn',`!!document.querySelector('[data-move="${alertTask.id}"]')`,'--timeout','3000')
  console.log('PASS isolated inbox updates and fresh task on notification click')
  console.log('PASS weekly rollover, relative reminder and notification inbox')
  console.log('PASS custom column, persisted board move, file upload')
  console.log('PASS edit preservation, concurrent priority update and archived Inbox routing')

  // Sign-out from the page revokes the Bearer token on the server (specs/019-better-auth).
  const {stdout:held}=await browser('eval','sessionStorage.getItem("token")')
  const pageToken=JSON.parse(held.trim())
  assert.equal((await fetch(origin+'/api/v2/user',{headers:{Authorization:'Bearer '+pageToken}})).status,200)
  await browser('press','Escape')
  await browser('wait','--fn','!document.querySelector("dialog[open]")','--timeout','3000')
  await browser('click','#logout')
  await browser('wait','#login [name=username]')
  assert.equal((await fetch(origin+'/api/v2/user',{headers:{Authorization:'Bearer '+pageToken}})).status,401)
  console.log('PASS sign-out from the page revokes the token')

  const newcomer='new'+randomUUID().slice(0,8)
  await browser('click','#switch')
  await browser('fill','[name=username]',newcomer)
  await browser('fill','[name=email]',newcomer+'@example.org')
  await browser('fill','[name=password]',password)
  await browser('click','#login .primary')
  await browser('wait','--fn',`document.querySelector('#account')?.textContent === ${JSON.stringify(newcomer)}`,'--timeout','5000')
  await browser('click','#logout')
  await browser('wait','#login [name=username]')
  console.log('PASS registration from the page signs the new account in')

  const guarded='totp'+randomUUID().slice(0,8)
  const guardedToken=(await auth('/sign-up/email',{username:guarded,name:guarded,password,email:guarded+'@example.org'})).token
  const enabled=await auth('/two-factor/enable',{password},guardedToken)
  await auth('/two-factor/verify-totp',{code:totp(enabled.data.totpURI)},guardedToken)
  await browser('fill','[name=username]',guarded)
  await browser('fill','[name=password]',password)
  await browser('click','#login .primary')
  await browser('wait','#code')
  await browser('fill','#code',totp(enabled.data.totpURI))
  await browser('click','#login .primary')
  await browser('wait','--fn',`document.querySelector('#account')?.textContent === ${JSON.stringify(guarded)}`,'--timeout','5000')
  console.log('PASS two-factor sign-in asks for the authenticator code after the password')
}finally{
  await browser('close').catch(()=>{})
  server.close()
}
