// Requires agent-browser and an isolated, short-lived server.
// Why: specs/019-better-auth lets a user change their password, sign out one or all of
// their other sessions, and turn TOTP two-factor sign-in on and off from the page. Production
// rate limits apply: this run uses 3 sign-ins, so it fits in one 10 s window.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { promisify } from 'node:util'
import { createApp } from '../server.mts'
import { authClient, testAuthSecret, totp } from './fixtures/session.mts'

const server = createApp({dbPath: ':memory:', authSecret: testAuthSecret})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
const auth = authClient(origin)
const username = 'account' + randomUUID().slice(0, 8)
const password = 'first-' + randomUUID()
const newPassword = 'second-' + randomUUID()

const run = promisify(execFile)
const browser = (...args: string[]) => run('agent-browser', ['--session', username, ...args], {timeout: 20000})
const evaluate = async (script: string) => JSON.parse((await browser('eval', script)).stdout.trim())
const until = (condition: string) => browser('wait', '--fn', condition, '--timeout', '5000')
const text = (selector: string) => `document.querySelector(${JSON.stringify(selector)})?.textContent`
const userStatus = async (token: string) =>
  (await fetch(origin + '/api/v2/user', {headers: {Authorization: 'Bearer ' + token}})).status
const pageToken = async () => evaluate('sessionStorage.getItem("token")') as Promise<string>

async function signInFromPage(secret: string) {
  await browser('fill', '#login [name=username]', username)
  await browser('fill', '#login [name=password]', secret)
  await browser('click', '#login .primary')
}
async function openSettings() {
  await browser('click', '#account-settings')
  await browser('wait', '#settings-dialog[open]')
  await until(`!document.querySelector('#password-form .primary').disabled && ${text('#two-factor-state')} !== '確認中…'`)
}
async function checkLoadingLock() {
  await evaluate(`(() => {
    const send = window.fetch
    const pending = new Promise(resolve => { window.releaseList = () => { window.fetch = send; resolve() } })
    window.fetch = async (url, init) => {
      if (String(url).endsWith('/list-sessions')) await pending
      return send(url, init)
    }
    return true
  })()`)
  await browser('click', '#account-settings')
  await browser('wait', '#settings-dialog[open]')
  assert.equal(await evaluate(`document.querySelector('#password-form .primary').disabled`), true)
  assert.equal(await evaluate(`document.querySelectorAll('#sessions button:enabled, #two-factor-enable button:enabled').length`), 0)
  await evaluate('(window.releaseList(), true)')
  await until(`!document.querySelector('#password-form .primary').disabled`)
}
/** Selectors whose box overlaps the sign-out warning. */
async function coveredByWarning(selectors: string[]) {
  return await evaluate(`(() => {
    const warning = document.querySelector('#sign-out-warning').getBoundingClientRect()
    return ${JSON.stringify(selectors)}.filter(selector => {
      const box = document.querySelector(selector).getBoundingClientRect()
      return box.left < warning.right && warning.left < box.right && box.top < warning.bottom && warning.top < box.bottom
    })
  })()`) as string[]
}
async function notice(message: string) {
  await until(`[...document.querySelectorAll('#notice')].some(n => n.textContent === ${JSON.stringify(message)})`)
}

try {
  const other = await auth.signUp({username, password})
  const another = await auth.signIn({username, password})
  await browser('open', origin)
  await browser('wait', '#login')
  await signInFromPage(password)
  await until(`${text('#account')} === ${JSON.stringify(username)}`)

  await checkLoadingLock()
  await browser('click', '#settings-close')
  await checkLoadingLock()
  console.log('PASS settings stay locked during the initial load and on reopening')
  await until(`document.querySelectorAll('#sessions li').length === 3`)
  assert.equal(await evaluate(`document.querySelectorAll('#sessions li[data-current]').length`), 1)
  // Neither the text nor the markup (attributes included) carries any session token.
  for (const token of [await pageToken(), other, another]) {
    assert.equal(await evaluate(`document.querySelector('#settings-dialog').outerHTML.includes(${JSON.stringify(token.split('.')[0])})`), false,
      'the page never shows session tokens')
  }
  assert.equal(await evaluate(`document.querySelectorAll('#sessions li[data-current] .revoke').length`), 0,
    'this device is signed out from the account menu, not from the list')
  await browser('click', '#sessions li:not([data-current]) .revoke')
  await notice('その端末をログアウトしました')
  await until(`document.querySelectorAll('#sessions li').length === 2`)
  assert.deepEqual([await userStatus(other), await userStatus(another)].toSorted(), [200, 401], 'exactly one other device was signed out')
  assert.equal(await userStatus(await pageToken()), 200)
  // The list cannot be read back: the page still says the sign-out happened.
  await evaluate(`(() => { const send = window.fetch; window.restoreFetch = () => { window.fetch = send };
    window.fetch = (url, init) => String(url).includes('list-sessions') ? Promise.reject(new TypeError('offline')) : send(url, init)
    return true })()`)
  await browser('click', '#revoke-others')
  await until(`[...document.querySelectorAll('#notice')].some(n => n.textContent.startsWith('ほかの端末をログアウトしました。一覧を更新できませんでした'))`)
  // Until the settings are read back, what is shown may be out of date: nothing can be changed.
  await browser('wait', '#settings-reload')
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('#password-form .primary, #two-factor-enable .primary')].map(b => b.disabled)`),
    [true, true])
  await evaluate('(window.restoreFetch(), true)')
  await browser('click', '#settings-reload')
  await until(`!document.querySelector('#settings-reload') && document.querySelectorAll('#sessions li').length === 1`)
  assert.equal(await evaluate(`document.querySelector('#password-form .primary').disabled`), false)
  assert.deepEqual([await userStatus(other), await userStatus(another), await userStatus(await pageToken())], [401, 401, 200])
  console.log('PASS the session list marks this device, signs out one other device, and signing out the others revokes their tokens even when the list cannot be reloaded, which locks the settings until they are read again')

  const beforeChange = await pageToken()
  await browser('fill', '#password-form [name=current]', 'not-the-password')
  await browser('fill', '#password-form [name=next]', newPassword)
  await browser('click', '#password-form .primary')
  await notice('パスワードが違います')
  assert.equal(await pageToken(), beforeChange)
  await browser('fill', '#password-form [name=current]', password)
  await browser('fill', '#password-form [name=next]', newPassword)
  await browser('click', '#password-form .primary')
  await notice('パスワードを変更しました')
  const afterChange = await pageToken()
  assert.notEqual(afterChange, beforeChange, 'the page switched to the new token')
  assert.deepEqual([await userStatus(beforeChange), await userStatus(afterChange)], [401, 200])
  console.log('PASS a wrong current password changes nothing, and a change keeps this page signed in')

  await browser('fill', '#two-factor-enable [name=password]', newPassword)
  await browser('click', '#two-factor-enable .primary')
  await browser('wait', '#totp-uri')
  const uri = await evaluate(text('#totp-uri')) as string
  assert.match(uri, /^otpauth:\/\/totp\/.*[?&]secret=/)
  assert.equal(await evaluate(text('#totp-secret')), new URL(uri).searchParams.get('secret'))
  assert.equal(await evaluate(`document.querySelectorAll('#backup-codes li').length`), 10)
  // A mistyped code keeps the enrolment and the session.
  await browser('fill', '#totp-code', String((Number(totp(uri)) + 500_000) % 1_000_000).padStart(6, '0'))
  await browser('click', '#two-factor-confirm .primary')
  await notice('確認コードが違います')
  assert.equal(await evaluate(text('#totp-uri')), uri)
  assert.equal(await userStatus(await pageToken()), 200)
  await browser('fill', '#totp-code', totp(uri))
  await browser('click', '#two-factor-confirm .primary')
  await notice('二要素認証を有効にしました')
  await until(`${text('#two-factor-state')} === '有効です'`)
  assert.equal(await userStatus(await pageToken()), 200, 'the page uses the token issued on enabling')

  await browser('click', '#settings-close')
  const offlineToken = await pageToken()
  await evaluate(`(() => {
    const send = window.fetch
    window.fetch = (url, init) => String(url).endsWith('/sign-out') ? Promise.reject(new TypeError('offline')) : send(url, init)
    window.restoreFetch = () => { window.fetch = send }
    // localStorage is unreachable too: the shared token cannot be checked or removed.
    const storage = Object.getOwnPropertyDescriptor(window, 'localStorage')
    Object.defineProperty(window, 'localStorage', {configurable: true, get() { throw new DOMException('denied', 'SecurityError') }})
    window.restoreStorage = () => Object.defineProperty(window, 'localStorage', storage)
    return true
  })()`)
  await browser('click', '#logout')
  await browser('wait', '#sign-out-warning')
  // Both failures stay on screen: the later one does not replace the earlier one.
  assert.match(await evaluate(text('#sign-out-warning')) as string, /新しいタブに引き継ぐログイン情報を更新できませんでした/)
  assert.match(await evaluate(text('#sign-out-warning')) as string, /サーバーでセッションを終了できませんでした.*ログイン中の端末/)
  await evaluate('(window.restoreStorage(), true)')
  assert.equal(await pageToken(), null)
  assert.equal(await userStatus(offlineToken), 200)
  await evaluate('(window.restoreFetch(), true)')
  // Notices go after 4 s; this warning stays until the user closes it.
  await new Promise(resolve => setTimeout(resolve, 4500))
  assert.equal(await evaluate(`Boolean(document.querySelector('#sign-out-warning'))`), true, 'still shown after 4 s')
  await auth.signOut(offlineToken)
  console.log('PASS failed server sign-out and an unreachable localStorage clear the local token and leave both warnings until closed')
  await browser('wait', '#login [name=username]')
  // The warning covers none of the sign-in controls, on phones as on desktops.
  for (const [width, height] of [['320', '568'], ['390', '844'], ['1280', '844']]) {
    await browser('set', 'viewport', width, height)
    assert.deepEqual(await coveredByWarning(['#login [name=username]', '#login [name=password]', '#login .primary', '#switch']), [],
      `${width}px: the warning covers sign-in controls`)
  }
  await signInFromPage(newPassword)
  await browser('wait', '#code')
  await browser('fill', '#code', totp(uri))
  await browser('click', '#login .primary')
  await until(`${text('#account')} === ${JSON.stringify(username)}`)
  // Still shown once signed in, next to the controls it points to.
  assert.equal(await evaluate(`Boolean(document.querySelector('#sign-out-warning'))`), true, 'kept after signing in')
  assert.deepEqual(await coveredByWarning(['#account-settings', '#logout']), [])
  await browser('click', '#dismiss-warning')
  assert.equal(await evaluate(`Boolean(document.querySelector('#sign-out-warning'))`), false)
  console.log('PASS a mistyped enrolment code keeps the session, and two-factor turned on asks for a code at the next sign-in')

  await openSettings()
  assert.equal(await evaluate(text('#two-factor-state')), '有効です')
  await browser('fill', '#two-factor-disable [name=password]', newPassword)
  await browser('click', '#two-factor-disable .danger')
  await notice('二要素認証を無効にしました')
  await until(`${text('#two-factor-state')} === '無効です'`)
  const session = await fetch(origin + '/api/auth/get-session', {headers: {Authorization: 'Bearer ' + await pageToken(), Origin: origin}})
  assert.equal((await session.json()).user.twoFactorEnabled, false)
  console.log('PASS two-factor turned off from the page')

  // A session revoked elsewhere: opening the settings returns to the sign-in screen,
  // as an expired token does for /api/v2.
  await browser('click', '#settings-close')
  await auth.signOut(await pageToken())
  await browser('click', '#account-settings')
  await browser('wait', '#login [name=username]')
  await notice('ログインの有効期限が切れました。もう一度ログインしてください')
  assert.equal(await pageToken(), null)
  console.log('PASS a session revoked elsewhere sends the settings back to the sign-in screen')
} finally {
  await browser('close').catch(() => {})
  server.close()
}
