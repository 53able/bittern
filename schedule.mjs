// Compatibility entry for callers using the original rejection and clock callbacks.
import { applySchedule as apply, ScheduleError } from './dist/tasks/schedule.js'

export function applySchedule(value, input, existing, replace, reject, now) {
  try {
    return apply(value, input, existing, replace, now())
  } catch (error) {
    if (error instanceof ScheduleError) return reject(error.reason === 'missing-anchor' ? 400 : 422, error.message)
    throw error
  }
}
