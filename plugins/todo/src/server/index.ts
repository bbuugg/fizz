/**
 * 待办事项插件的服务端半：所有窗口共用一份 `todos.json`。
 *
 * 页面标签页和桌面挂件都是独立窗口，数据真源放在这里：前端经 `ctx.rpc('todo', action)`
 * 发指令，落盘成功后用 `ctx.stream.emit('todo', state)` 广播给所有已打开的视图。
 * 指令串行执行，避免两个窗口同时勾选时后写覆盖先写。
 */
import { randomUUID } from 'node:crypto'
import {
  applyTodoAction,
  cleanText,
  initialTodoState,
  sanitizeState,
  TODO_MAX_ITEMS,
  TODO_MAX_TEXT,
  type TodoAction,
  type TodoChange,
  type TodoItem,
  type TodoState
} from '../shared/todo'

interface TransferHandler {
  export?: () => Promise<{ data: unknown; itemCount?: number; summary?: string }> | { data: unknown; itemCount?: number; summary?: string }
  import?: (data: unknown) => Promise<{ added?: number; updated?: number; skipped?: number; message?: string }> | { added?: number; updated?: number; skipped?: number; message?: string }
}

interface Context {
  inject(keys: string[], run: (ctx: Context) => void): unknown
  storage: {
    readText(path: string): Promise<string | null>
    writeJson(path: string, data: unknown): Promise<void>
  }
  stream: { emit(event: string, data: unknown): void }
  rpc: { handle(name: string, fn: (payload: unknown) => Promise<TodoChange> | TodoChange): unknown }
  dataTransfer: { provide(id: string, handler: TransferHandler): unknown }
  logger: { warn(message: string): void }
}

const FILE = 'todos.json'
const ACTIONS = new Set(['sync', 'add', 'toggle', 'edit', 'remove', 'clearCompleted'])

function sanitizeTodoItem(raw: unknown, now: number): TodoItem | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const item = raw as Record<string, unknown>
  if (typeof item.id !== 'string' || !item.id || item.id.length > 128) return null
  const text = cleanText(item.text)
  if (!text || text.length > TODO_MAX_TEXT) return null
  const done = item.done === true
  const createdAt = typeof item.createdAt === 'number' && Number.isFinite(item.createdAt) ? item.createdAt : now
  const doneAt = done && typeof item.doneAt === 'number' && Number.isFinite(item.doneAt) ? item.doneAt : undefined
  return { id: item.id, text, done, createdAt, ...(doneAt === undefined ? {} : { doneAt }) }
}

export function register(c: Context) {
  let state: TodoState | undefined
  let chain: Promise<unknown> = Promise.resolve()

  async function load(): Promise<TodoState> {
    try {
      const raw = await c.storage.readText(FILE)
      if (raw === null) return initialTodoState()
      return sanitizeState(JSON.parse(raw))
    } catch (error) {
      c.logger.warn(`Todo storage could not be read: ${error instanceof Error ? error.message : String(error)}`)
      return initialTodoState()
    }
  }

  async function run(action: TodoAction): Promise<TodoChange> {
    state ??= await load()
    const change = applyTodoAction(state, action, { now: Date.now(), id: randomUUID() })
    if (!change.changed) return change
    await c.storage.writeJson(FILE, change.state)
    state = change.state
    c.stream.emit('todo', change.state)
    return change
  }

  function enqueue<T>(task: () => Promise<T>): Promise<T> {
    const result = chain.then(task)
    chain = result.then(() => {}, () => {})
    return result
  }

  function dispatch(action: TodoAction) {
    return enqueue(() => run(action))
  }

  c.rpc.handle('todo', payload => {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new Error('Invalid todo action')
    }
    const action = payload as TodoAction
    if (!ACTIONS.has(action.type)) throw new Error('Invalid todo action')
    return dispatch(action)
  })

  c.dataTransfer.provide('todos', {
    export: () => enqueue(async () => {
      const current = await load()
      const done = current.items.filter(item => item.done).length
      return {
        data: { items: current.items.map(item => ({ ...item })) },
        itemCount: current.items.length,
        summary: current.items.length ? `${current.items.length} 项 · ${done} 项已完成` : '暂无待办'
      }
    }),
    import: async (raw: unknown) => {
      const payload = raw && typeof raw === 'object' && !Array.isArray(raw)
        ? (raw as { items?: unknown })
        : null
      if (!payload || !Array.isArray(payload.items)) throw new Error('数据格式无效：需要 items 数组')
      const rawItems = payload.items
      return enqueue(async () => {
        const current = state ?? await load()
        const items = current.items.slice()
        const now = Date.now()
        const seen = new Set<string>()
        let added = 0
        let updated = 0
        let skipped = 0
        for (const rawItem of rawItems) {
          const item = sanitizeTodoItem(rawItem, now)
          if (!item || seen.has(item.id)) {
            skipped++
            continue
          }
          seen.add(item.id)
          const index = items.findIndex(entry => entry.id === item.id)
          if (index >= 0) {
            const existing = items[index]
            if (existing.text === item.text && existing.done === item.done &&
                existing.createdAt === item.createdAt && existing.doneAt === item.doneAt) {
              skipped++
              continue
            }
            items[index] = item
            updated++
          } else {
            if (items.length >= TODO_MAX_ITEMS) {
              skipped++
              continue
            }
            items.push(item)
            added++
          }
        }
        if (added || updated) {
          const next: TodoState = { revision: current.revision + 1, items }
          await c.storage.writeJson(FILE, next)
          state = next
          c.stream.emit('todo', state)
        }
        return { added, updated, skipped, ...(added + updated === 0 ? { message: '没有可导入的新待办' } : {}) }
      })
    }
  })
}

export default {
  name: 'todo',
  apply(ctx: Context) {
    ctx.inject(['storage', 'stream', 'rpc', 'dataTransfer'], register)
  }
}
