const fields = [
  'id', 'title', 'description', 'done', 'done_at', 'due_date', 'start_date',
  'end_date', 'priority', 'created', 'updated', 'project_id', 'is_favorite',
] as const

type TaskField = typeof fields[number]
type FilterValue = string | number | boolean
type FilterTask = Record<TaskField, FilterValue | null | undefined> & { relevance?: FilterValue | null }
type Predicate = (task: FilterTask) => boolean
type RejectFilter = (status: number, message: string) => never
const taskFields = new Set<string>(fields)

function isTaskField(field: string): field is TaskField {
  return taskFields.has(field)
}

function filterDate(value: string, now: number) {
  const match = /^(now|today)(?:([+-])(\d+)([mhdw]))?$/.exec(value)
  if (!match) return value
  const base = new Date(now)
  if (match[1] === 'today') base.setUTCHours(0, 0, 0, 0)
  const unit: Record<string, number> = { m: 60000, h: 3600000, d: 86400000, w: 604800000 }
  return new Date(+base + (match[2] === '-' ? -1 : 1) * (+match[3] || 0) * (unit[match[4]] || 0)).toISOString()
}

export function taskFilter(
  expression: string | null | undefined,
  includeNulls: boolean,
  reject: RejectFilter,
  now = Date.now(),
): Predicate {
  if (!expression) return () => true
  if (expression.length > 4096) reject(400, 'Task filter is too long')
  const tokens = expression.match(/"(?:[^"\\]|\\.)*"|'[^']*'|!=|>=|<=|&&|\|\||[()=><,]|[^\s()=><,!&|"']+|[^\s]/g) ?? []
  let index = 0
  const invalid = (): never => reject(400, 'Invalid or unsupported task filter')
  function compare(): Predicate {
    const field = tokens[index++]
    if (!isTaskField(field)) return invalid()
    let op = tokens[index++]
    if (op === 'not' && tokens[index++] === 'in') op = 'not in'
    if (!['=', '!=', '>', '>=', '<', '<=', 'like', 'in', 'not in'].includes(op)) invalid()
    const values: FilterValue[] = []
    do {
      const token = tokens[index++]
      if (!token || ['&&', '||', ')', '(', ','].includes(token)) invalid()
      let value: FilterValue = token
      if (token.startsWith("'")) value = token.slice(1, -1)
      else if (token.startsWith('"')) {
        try {
          const decoded: unknown = JSON.parse(token)
          if (typeof decoded !== 'string') return invalid()
          value = decoded
        } catch { return invalid() }
      }
      if (field.endsWith('_date') || ['done_at', 'created', 'updated'].includes(field)) value = filterDate(value, now)
      if (['done', 'is_favorite'].includes(field) && value !== 'true' && value !== 'false') invalid()
      if (['done', 'is_favorite'].includes(field)) value = value === 'true'
      if (['priority', 'id', 'project_id'].includes(field)) {
        value = Number(value)
        if (!Number.isSafeInteger(value)) invalid()
      }
      values.push(value)
      if (!['in', 'not in'].includes(op) || tokens[index] !== ',') break
      index++
    } while (true)
    const [expected] = values
    return task => {
      const actual = task[field]
      if (actual == null) return includeNulls
      switch (op) {
        case '=': return actual === expected
        case '!=': return actual !== expected
        case '>': return actual > expected
        case '>=': return actual >= expected
        case '<': return actual < expected
        case '<=': return actual <= expected
        case 'like': return String(actual).toLowerCase().includes(String(expected).toLowerCase())
        case 'in': return values.includes(actual)
        case 'not in': return !values.includes(actual)
        default: return invalid()
      }
    }
  }
  function primary(): Predicate {
    if (tokens[index] !== '(') return compare()
    index++
    const test = disjunction()
    if (tokens[index++] !== ')') invalid()
    return test
  }
  function conjunction(): Predicate {
    const operands = [primary()]
    while (tokens[index] === '&&') {
      index++
      operands.push(primary())
    }
    return task => operands.every(test => test(task))
  }
  function disjunction(): Predicate {
    const operands = [conjunction()]
    while (tokens[index] === '||') {
      index++
      operands.push(conjunction())
    }
    return task => operands.some(test => test(task))
  }
  const compiled = disjunction()
  if (index !== tokens.length) invalid()
  return compiled
}

export function sortTasks<T extends FilterTask & { id: number }>(
  tasks: T[], sort: string[], order: string[], reject: RejectFilter,
): T[] {
  if (sort.some(field => !taskFields.has(field) && field !== 'relevance') ||
      order.some(value => !['asc', 'desc'].includes(value))) reject(400, 'Invalid task sort')
  if (!sort.length) return tasks
  return tasks.sort((a, b) => {
    for (const [index, key] of sort.entries()) {
      const av = isTaskField(key) ? a[key] : a.relevance
      const bv = isTaskField(key) ? b[key] : b.relevance
      if (av === bv) continue
      const sign = av == null || (bv != null && av < bv) ? -1 : 1
      return order[index] === 'desc' ? -sign : sign
    }
    return a.id - b.id
  })
}
