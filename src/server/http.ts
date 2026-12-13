import type { z } from 'zod'
import type { Context, MiddlewareHandler, TypedResponse } from 'hono'
import type { JSONParsed } from 'hono/utils/types'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import { bodyLimit } from 'hono/body-limit'
import type { Env, Input, Page } from './context.js'

export class RequestError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export function reject(status: number, message: string): never {
  throw new RequestError(status, message)
}

// Describe the wire input for hc. Runtime validation stays with readJson and
// the endpoint, including headerless JSON and ownership-before-field errors.
function wireInput<I extends object>(): MiddlewareHandler<Env, string, {in: I}> {
  return async (_c, next) => next()
}

export const rpcInput = <S extends z.ZodObject>(_schema: S) => wireInput<{json: z.input<S>}>()
export const rpcQuery = wireInput<{query: {page?: string, per_page?: string}}>()
export const rpcFiles = wireInput<{form: {files: File[]}}>()

export function json<S extends 204 | 304>(c: Context, status: S): Response & TypedResponse<null, S, 'body'>
export function json<S extends ContentfulStatusCode, T>(c: Context, status: S, value: T): Response & TypedResponse<JSONParsed<T>, S, 'json'>
export function json(c: Context, status: number, value: unknown): Response
export function json(c: Context, status: number, value?: unknown): Response {
  c.header('Cache-Control', 'no-store')
  if (status === 204 || status === 304) return c.body(null, status)
  return c.json(value, status as ContentfulStatusCode, {'Content-Type': 'application/json; charset=utf-8'})
}

export const jsonLimit = bodyLimit({
  maxSize: 64 * 1024,
  onError: c => json(c, 413, {message: 'Request body is too large'}),
})

// Existing API clients can omit Content-Type. Validate the decoded value explicitly.
export async function readJson(c: Context): Promise<Input> {
  let body: unknown
  try {
    body = await c.req.json()
  } catch {
    reject(400, 'Request body must be valid JSON')
  }
  if (!body || Array.isArray(body) || typeof body !== 'object') {
    reject(400, 'Expected a JSON object')
  }
  return body as Input
}

function integerField(value: unknown, field: string, min: number, max = Number.MAX_SAFE_INTEGER) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) {
    reject(400, `${field} must be an integer between ${min} and ${max}`)
  }
  return value
}

export function pagination<T>(rows: T[], query: URLSearchParams): Page<T> {
  const search = query.get('q')?.toLowerCase()
  if (search) rows = rows.filter(row => typeof row === 'object' && row !== null &&
    'title' in row && typeof row.title === 'string' && row.title.toLowerCase().includes(search))
  const page = integerField(Number(query.get('page') ?? 1), 'page', 1)
  const perPage = integerField(Number(query.get('per_page') ?? 50), 'per_page', 1, 500)
  const offset = (page - 1) * perPage
  return {
    items: rows.slice(offset, offset + perPage),
    page,
    per_page: perPage,
    total: rows.length,
    total_pages: Math.ceil(rows.length / perPage),
  }
}

