import { hc } from 'hono/client'
import type { ApiType } from '#server/app.js'
import type { Page } from './models.js'

export const session = {
  token: () => sessionStorage.getItem('token'),
  start: (token: string) => sessionStorage.setItem('token', token),
  end: () => sessionStorage.removeItem('token'),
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
