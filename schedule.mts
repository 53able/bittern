// Compatibility entry for callers using the original rejection and clock callbacks.
import type { TaskValue } from '#dist/tasks/model.js'
import { applySchedule as apply, ScheduleError } from '#dist/tasks/schedule.js'
import type { ScheduleChanges } from '#dist/tasks/schedule.js'

export function applySchedule<Rejected>(value: TaskValue, input: ScheduleChanges, existing: TaskValue | undefined,
                                        replace: boolean, reject: (status: number, message: string) => Rejected,
                                        now: () => string): boolean | Rejected {
  try {
    return apply(value, input, existing, replace, now())
  } catch (error) {
    if (error instanceof ScheduleError) return reject(error.reason === 'missing-anchor' ? 400 : 422, error.message)
    throw error
  }
}
