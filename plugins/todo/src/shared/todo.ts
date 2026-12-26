/**
 * 待办事项的纯数据逻辑（服务端与测试共用，零 DOM / Node 依赖）。
 *
 * 页面标签页与桌面挂件是不同窗口，各自通过 RPC 发指令、订阅服务端广播同步；
 * 状态的真源在服务端 `todos.json`，这里只负责把一条指令应用到状态上。
 */

export const TODO_MAX_ITEMS = 300
export const TODO_MAX_TEXT = 500

export interface TodoItem {
  id: string
  text: string
  done: boolean
  createdAt: number
  doneAt?: number
}

export interface TodoState {
  revision: number
  items: TodoItem[]
}

export type TodoAction =
  | { type: 'sync' }
  | { type: 'add'; text: string }
  | { type: 'toggle'; id: string }
  | { type: 'edit'; id: string; text: string }
  | { type: 'remove'; id: string }
  | { type: 'clearCompleted' }

export type TodoResult = 'ok' | 'empty' | 'long' | 'full' | 'missing' | 'invalid'

export interface TodoChange {
  state: TodoState
  result: TodoResult
  changed: boolean
}

export interface TodoEnv {
  now: number
  id: string
}

export function initialTodoState(): TodoState {
  return { revision: 0, items: [] }
}

/** 待办是单行文本：换行与连续空白压成一个空格，首尾去空 */
export function cleanText(value: unknown): string | null {
  if (typeof value !== 'string') return null
  return value.replace(/\s+/g, ' ').trim()
}

function validId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 128
}

export function applyTodoAction(previous: TodoState, action: TodoAction, env: TodoEnv): TodoChange {
  const fail = (result: TodoResult): TodoChange => ({ state: previous, result, changed: false })
  if (!action || typeof action !== 'object' || Array.isArray(action)) return fail('invalid')
  switch (action.type) {
    case 'sync':
      return { state: previous, result: 'ok', changed: false }
    case 'add': {
      const text = cleanText(action.text)
      if (!text) return fail('empty')
      if (text.length > TODO_MAX_TEXT) return fail('long')
      if (previous.items.length >= TODO_MAX_ITEMS) return fail('full')
      const item: TodoItem = { id: env.id, text, done: false, createdAt: env.now }
      // 新条目放最前：桌面挂件高度有限，新加的那条始终立即可见。
      return {
        state: { revision: previous.revision + 1, items: [item, ...previous.items] },
        result: 'ok',
        changed: true
      }
    }
    case 'toggle': {
      if (!validId(action.id)) return fail('missing')
      const index = previous.items.findIndex(item => item.id === action.id)
      if (index < 0) return fail('missing')
      const target = previous.items[index]
      const done = !target.done
      const next: TodoItem = { ...target, done }
      if (done) next.doneAt = env.now
      else delete next.doneAt
      const items = previous.items.slice()
      items[index] = next
      return { state: { revision: previous.revision + 1, items }, result: 'ok', changed: true }
    }
    case 'edit': {
      if (!validId(action.id)) return fail('missing')
      const text = cleanText(action.text)
      if (!text) return fail('empty')
      if (text.length > TODO_MAX_TEXT) return fail('long')
      const index = previous.items.findIndex(item => item.id === action.id)
      if (index < 0) return fail('missing')
      const target = previous.items[index]
      if (target.text === text) return { state: previous, result: 'ok', changed: false }
      const items = previous.items.slice()
      items[index] = { ...target, text }
      return { state: { revision: previous.revision + 1, items }, result: 'ok', changed: true }
    }
    case 'remove': {
      if (!validId(action.id)) return fail('missing')
      const items = previous.items.filter(item => item.id !== action.id)
      if (items.length === previous.items.length) return fail('missing')
      return { state: { revision: previous.revision + 1, items }, result: 'ok', changed: true }
    }
    case 'clearCompleted': {
      const items = previous.items.filter(item => !item.done)
      if (items.length === previous.items.length) return { state: previous, result: 'ok', changed: false }
      return { state: { revision: previous.revision + 1, items }, result: 'ok', changed: true }
    }
    default:
      return fail('invalid')
  }
}

/** 读取落盘数据时逐条收敛；损坏字段直接丢弃，不让一条坏数据拖垮整个清单 */
export function sanitizeState(raw: unknown): TodoState {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return initialTodoState()
  const source = raw as { revision?: unknown; items?: unknown }
  const items: TodoItem[] = []
  const ids = new Set<string>()
  if (Array.isArray(source.items)) {
    for (const entry of source.items) {
      if (items.length >= TODO_MAX_ITEMS) break
      if (!entry || typeof entry !== 'object') continue
      const item = entry as Record<string, unknown>
      if (!validId(item.id) || ids.has(item.id)) continue
      const text = cleanText(item.text)
      if (!text || text.length > TODO_MAX_TEXT) continue
      ids.add(item.id)
      const createdAt =
        typeof item.createdAt === 'number' && Number.isFinite(item.createdAt) ? item.createdAt : 0
      const done = item.done === true
      const doneAt =
        done && typeof item.doneAt === 'number' && Number.isFinite(item.doneAt) ? item.doneAt : undefined
      items.push({ id: item.id, text, done, createdAt, ...(doneAt === undefined ? {} : { doneAt }) })
    }
  }
  const revision =
    typeof source.revision === 'number' &&
    Number.isSafeInteger(source.revision) &&
    source.revision >= 0
      ? source.revision
      : 0
  return { revision, items }
}
