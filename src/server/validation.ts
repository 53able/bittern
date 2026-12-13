import { z } from 'zod'
import { reject } from './http.js'

// Validate at the point where the route can disclose a field error.
export function checked<S extends z.ZodType>(schema: S, value: unknown, status: number, message: string): z.output<S> {
  const result = schema.safeParse(value)
  if (!result.success) reject(status, message)
  return result.data
}

export const title = z.string().trim().min(1).max(250)
export const description = z.string().max(32000)
export const bucketIdSchema = z.int()
export const flag = z.boolean()

export function parseTitle(value: unknown) {
  return checked(title, value, 422, 'title must be between 1 and 250 characters')
}

export function parseDescription(value: unknown) {
  return checked(description, value, 400, 'description must be a string with at most 32000 characters')
}

export function parseFlag(value: unknown, field: string) {
  return checked(flag, value, 400, `${field} must be a boolean`)
}
