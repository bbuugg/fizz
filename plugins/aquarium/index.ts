import { applyAction, initial, type Change, type Command, type Reward, type Tank } from './tank'

interface Context {
  inject(keys: string[], run: (ctx: Context) => void): unknown
  hooks: { on(name: string, fn: (event: { requestId: string; finishReason: string }) => void): unknown }
  storage: { readText(path: string): Promise<string | null>; writeJson(path: string, data: unknown): Promise<void> }
  stream: { emit(event: string, data: unknown): void }
  rpc: { handle(name: string, fn: (payload: Command) => Promise<Change>): unknown }
  logger: { warn(message: string): void }
}
interface Save { state: Tank; recent: string[] }

/** 同一插件运行时只写一个存档。串行处理多个窗口的指令，落盘成功后才通知各视图。 */
export function register(c: Context) {
  let saved: Save | undefined
  let chain = Promise.resolve()
  async function run(action: Command | Reward): Promise<Change> {
    if (!saved) {
      const raw = await c.storage.readText('reef.json')
      const loaded: Save = raw === null ? { state: initial(), recent: [] } : JSON.parse(raw)
      loaded.state.glass ??= true
      loaded.state.threeD ??= true
      saved = loaded
    }
    const { state, recent } = saved
    const key = action.type === 'focus' || action.type === 'task' ? `${action.type}:${action.id}` : ''
    if (key && recent.includes(key)) return { state, result: 'ok' }
    const change = applyAction(state, action, Date.now())
    if (JSON.stringify(change.state) === JSON.stringify(state)) return change
    change.state.revision++
    const next = { state: change.state, recent: key ? [...recent.slice(-127), key] : recent }
    await c.storage.writeJson('reef.json', next)
    saved = next
    c.stream.emit('reef', change)
    return change
  }
  function dispatch(action: Command | Reward) {
    const result = chain.then(() => run(action))
    chain = result.then(() => {}, () => {})
    return result
  }
  c.rpc.handle('tank', async action => {
    if (!action || typeof action !== 'object' || !['visit', 'feed', 'fish', 'remove', 'claim', 'decor', 'toggle', 'theme', 'focus'].includes(action.type)) throw new Error('Invalid aquarium action')
    if (action.type === 'focus' && (typeof action.id !== 'string' || !action.id || action.id.length > 180)) throw new Error('Invalid focus event')
    return dispatch(action)
  })
  c.hooks.on('conversation:finished', ({ requestId, finishReason }) => {
    if (finishReason === 'error') c.stream.emit('ink', {})
    if (finishReason === 'done' && requestId) {
      void dispatch({ type: 'task', id: requestId }).catch(() => c.logger.warn('Aquarium reward could not be saved'))
    }
  })
}

export default {
  name: 'aquarium',
  apply(ctx: Context) { ctx.inject(['hooks', 'storage', 'stream', 'rpc'], register) }
}
