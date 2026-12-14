import { hc } from 'hono/client'
import type { ApiType } from '#server/app.js'
import type { Page } from './models.js'

// Each tab keeps its own account in sessionStorage. localStorage holds the last sign-in,
// so a newly opened tab starts with it instead of asking to sign in again.
const signedOut = 'signed-out'
let onStale: (() => void) | undefined

/**
 * Changes the shared token. If that fails, it is removed; if that fails too, or localStorage
 * cannot be reached (it may come back later with an earlier account's token), onStale reports it.
 */
function share(change: (shared: Storage) => void) {
  let shared: Storage
  try { shared = localStorage } catch { onStale?.(); return }
  try { change(shared) } catch {
    try { shared.removeItem('token') } catch { onStale?.() }
  }
}

export const session = {
  token: () => sessionStorage.getItem('token'),
  /** A new sign-in: tabs opened from now on take it over. */
  start(token: string) {
    sessionStorage.removeItem(signedOut)
    sessionStorage.setItem('token', token)
    share(shared => shared.setItem('token', token))
  },
  /** The same session under a new token. A later sign-in from another tab stays shared. */
  renew(token: string) {
    const previous = sessionStorage.getItem('token')
    sessionStorage.setItem('token', token)
    share(shared => { if (shared.getItem('token') === previous) shared.setItem('token', token) })
  },
  /** Signed out, or the server rejected the token. Reloading this tab then asks to sign in. */
  end() {
    const token = sessionStorage.getItem('token')
    sessionStorage.removeItem('token')
    // Without the mark a reload may take over the last sign-in, but signing out must go on.
    try { sessionStorage.setItem(signedOut, '1') } catch { /* see above */ }
    // A later sign-in from another tab stays for the next new tab.
    if (token) share(shared => { if (shared.getItem('token') === token) shared.removeItem('token') })
  },
  /** Called once when the page loads: only a tab that never signed in or out takes over the last sign-in. */
  restore() {
    try {
      if (sessionStorage.getItem('token') || sessionStorage.getItem(signedOut)) return
      const token = localStorage.getItem('token')
      if (token) sessionStorage.setItem('token', token)
    } catch { /* Without storage, the tab asks to sign in as before. */ }
  },
  /** Called when a token of an earlier sign-in may remain for new tabs. */
  watch(listener: () => void) { onStale = listener },
}

function responseError(data: unknown) {
  if (data && typeof data === 'object') {
    if ('message' in data && typeof data.message === 'string' && data.message) return data.message
    if ('detail' in data && typeof data.detail === 'string' && data.detail) return data.detail
  }
  return '保存できませんでした'
}

function assertSession(token: string | null) {
  if (token !== session.token()) throw Error('ログイン状態が変わりました')
}

export function createRpc(onUnauthorized: () => void, onWrite: () => void) {
  const base = '/api/v2'
  const send: typeof fetch = async (input, options) => {
    const token = session.token()
    const headers = new Headers(options?.headers)
    headers.set('Authorization', 'Bearer ' + (token || ''))
    const response = await fetch(input, {...options, headers})
    assertSession(token)
    if (response.status === 304) return response
    if (!response.ok) {
      const data: unknown = await response.json().catch(() => null)
      assertSession(token)
      if (response.status === 401) onUnauthorized()
      throw Error(responseError(data))
    }
    if (options?.method !== 'GET' && input !== base + '/logout') onWrite()
    return response
  }
  return hc<ApiType>(base, {fetch: send})
}

export type RpcClient = ReturnType<typeof createRpc>

// /api/auth is served by better-auth and is outside ApiType, so it cannot go through hc.
// It still belongs to this module: rpc.ts is the only web module allowed to call fetch.
// Same-origin fetch adds the Origin header that better-auth's CSRF check requires.
export class AuthRequestError extends Error {
  readonly status: number
  readonly code: string | undefined
  constructor(message: string, status: number, code: string | undefined) {
    super(message)
    this.status = status
    this.code = code
  }
}

// body undefined sends a GET (list-sessions, get-session); otherwise a JSON POST.
export async function authRequest(path: string, body: unknown, token?: string | null) {
  const headers = new Headers()
  if (body !== undefined) headers.set('Content-Type', 'application/json')
  if (token) headers.set('Authorization', 'Bearer ' + token)
  const init = body === undefined ? {headers} : {method: 'POST', headers, body: JSON.stringify(body)}
  const response = await fetch('/api/auth' + path, init)
  const data: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    const code = data && typeof data === 'object' && 'code' in data && typeof data.code === 'string' ? data.code : undefined
    throw new AuthRequestError(responseError(data), response.status, code)
  }
  return {data, token: response.headers.get('set-auth-token')}
}

interface Reply {status: number, json(): Promise<unknown>}
type Payload<R extends Reply> = R extends {status: 204 | 304} ? undefined : Awaited<ReturnType<R['json']>>

export function read<R extends Reply>(request: Promise<R>): Promise<Payload<R>>
export async function read(request: Promise<Reply>) {
  const token = session.token()
  const response = await request
  const data = response.status === 204 || response.status === 304 ? undefined : await response.json()
  assertSession(token)
  return data
}

export async function readFile(request: Promise<{blob(): Promise<Blob>}>) {
  const token = session.token()
  const file = await (await request).blob()
  assertSession(token)
  return file
}

export async function collectPages<T>(
  load: (query: {page: string, per_page: string}) => Promise<Page<T>>, perPage = 100,
) {
  const result: T[] = []
  for (let page = 1; ; page++) {
    const response = await load({per_page: String(perPage), page: String(page)})
    result.push(...response.items)
    if (page >= (response.total_pages ?? 1) || !response.items.length) return result
  }
}
