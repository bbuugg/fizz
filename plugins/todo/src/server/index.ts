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
  initialTodoState,
  sanitizeState,
  type TodoAction,
  type TodoChange,
  type TodoState
} from '../shared/todo'

interface Context {
  inject(keys: string[], run: (ctx: Context) => void): unknown
  storage: {
    readText(path: string): Promise<string | null>
    writeJson(path: string, data: unknown): Promise<void>
  }
  stream: { emit(event: string, data: unknown): void }
  rpc: { handle(name: string, fn: (payload: unknown) => Promise<TodoChange> | TodoChange): unknown }
  logger: { warn(message: string): void }
}

const FILE = 'todos.json'
const ACTIONS = new Set(['sync', 'add', 'toggle', 'edit', 'remove', 'clearCompleted'])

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

  function dispatch(action: TodoAction) {
    const result = chain.then(() => run(action))
    chain = result.then(() => {}, () => {})
    return result
  }

  c.rpc.handle('todo', payload => {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new Error('Invalid todo action')
    }
    const action = payload as TodoAction
    if (!ACTIONS.has(action.type)) throw new Error('Invalid todo action')
    return dispatch(action)
  })
}

export default {
  name: 'todo',
  apply(ctx: Context) {
    ctx.inject(['storage', 'stream', 'rpc'], register)
  }
}
