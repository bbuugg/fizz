/**
 * 防回归：服务端待办存档必须串行落盘、成功后广播状态，读损坏文件不崩溃，
 * 非法 RPC 负载直接拒绝（不静默当成功）。
 */
import { describe, expect, it, vi } from 'vitest'
import { register } from './index'

function setup(initial: string | null = null) {
  let saved: string | null = initial
  let handler: ((payload: unknown) => unknown) | undefined
  const emitted: unknown[] = []
  const writes: string[] = []
  const warn = vi.fn()
  const services = {
    storage: {
      readText: async () => saved,
      writeJson: async (_path: string, data: unknown) => {
        saved = JSON.stringify(data)
        writes.push(saved)
      }
    },
    stream: {
      emit: (_event: string, data: unknown) => {
        emitted.push(data)
      }
    },
    rpc: {
      handle: (_name: string, fn: (payload: unknown) => unknown) => {
        handler = fn
      }
    },
    logger: { warn }
  }
  // inject 回调里拿到的就是带完整服务的 ctx（与运行时一致）
  const ctx = {
    ...services,
    inject: (_keys: string[], run: (c: typeof services & { inject: unknown }) => void) =>
      run({ ...services, inject: ctx.inject })
  }
  register(ctx as unknown as Parameters<typeof register>[0])
  return {
    call: (payload: unknown) => handler!(payload),
    emitted,
    writes,
    warn,
    get saved() {
      return saved
    }
  }
}

describe('todo server', () => {
  it('persists a new item and broadcasts the new state', async () => {
    const app = setup()
    const change = (await app.call({ type: 'add', text: '  买牛奶  ' })) as {
      result: string
      state: { revision: number; items: Array<{ text: string; done: boolean }> }
    }
    expect(change.result).toBe('ok')
    expect(change.state.revision).toBe(1)
    expect(change.state.items[0]).toMatchObject({ text: '买牛奶', done: false })
    expect(app.emitted).toEqual([change.state])
    expect(JSON.parse(app.saved!)).toEqual(change.state)
  })

  it('sync does not write or broadcast', async () => {
    const app = setup()
    const change = (await app.call({ type: 'sync' })) as { result: string; state: { items: unknown[] } }
    expect(change.result).toBe('ok')
    expect(change.state.items).toEqual([])
    expect(app.writes).toEqual([])
    expect(app.emitted).toEqual([])
  })

  it('serializes concurrent commands without losing updates', async () => {
    const app = setup()
    await Promise.all([
      app.call({ type: 'add', text: 'first' }),
      app.call({ type: 'add', text: 'second' }),
      app.call({ type: 'add', text: 'third' })
    ])
    const saved = JSON.parse(app.saved!) as { revision: number; items: Array<{ text: string }> }
    expect(saved.revision).toBe(3)
    expect(saved.items.map(item => item.text).sort()).toEqual(['first', 'second', 'third'])
    expect(app.emitted).toHaveLength(3)
  })

  it('rejects malformed payloads and unknown action types', async () => {
    const app = setup()
    expect(() => app.call(null)).toThrow('Invalid todo action')
    expect(() => app.call({ type: 'dropTable' })).toThrow('Invalid todo action')
    expect(app.writes).toEqual([])
  })

  it('recovers from corrupt storage and sanitizes saved data', async () => {
    const broken = setup('{not json')
    const state = (await broken.call({ type: 'sync' })) as { state: { items: unknown[] } }
    expect(state.state.items).toEqual([])
    expect(broken.warn).toHaveBeenCalledTimes(1)

    const dirty = setup(
      JSON.stringify({
        revision: 4,
        items: [
          { id: 'a', text: 'A', done: true, createdAt: 1 },
          { id: 'a', text: 'dup', done: false, createdAt: 1 }
        ]
      })
    )
    const loaded = (await dirty.call({ type: 'sync' })) as { state: { revision: number; items: unknown[] } }
    expect(loaded.state.revision).toBe(4)
    expect(loaded.state.items).toHaveLength(1)
  })
})
