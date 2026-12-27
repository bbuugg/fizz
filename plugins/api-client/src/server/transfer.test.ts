/** 防回归：接口调试数据导入导出按 id 合并、清理悬挂引用 / 文件内容并保留历史上限。 */
import { describe, expect, it, vi } from 'vitest'
import plugin from './index'
import { registerApiTransfer, type ApiTransferDeps } from './transfer'
import type { ApiData } from '../shared/types'

function runPlugin(initial: ApiData = { groups: [], requests: [], history: [] }) {
  let stored = structuredClone(initial)
  const transfer: Record<string, any> = {}
  const writeJson = vi.fn(async (_name: string, value: unknown) => {
    stored = structuredClone(value)
  })
  const emit = vi.fn()
  plugin.apply({
    storage: { readJson: vi.fn(async () => structuredClone(initial)), writeJson },
    rpc: { handle: vi.fn() },
    ws: { handle: vi.fn() },
    stream: { emit },
    dataTransfer: { provide: (id: string, handler: unknown) => { transfer[id] = handler } }
  })
  return { transfer, writeJson, emit, stored: () => stored }
}

describe('api-client dataTransfer', () => {
  it('导出分组与请求时剥离文件字段的 base64，并给出计数', async () => {
    const { transfer } = runPlugin({
      groups: [{ id: 'g1', name: 'Group', createdAt: 1, updatedAt: 1 }],
      requests: [{
        id: 'r1', name: 'Req', method: 'GET', url: 'http://example.com', headers: [], body: '',
        groupId: 'g1', createdAt: 1, updatedAt: 1,
        bodyFormFields: [{ key: 'file', value: '', isFile: true, fileName: 'a.txt', dataBase64: 'SECRET' }]
      }],
      history: [{
        id: 'h1', method: 'GET', url: 'http://example.com', headers: [], body: '',
        status: 200, statusText: 'OK', timeMs: 10, at: 5,
        bodyFormFields: [{ key: 'file', value: '', isFile: true, fileName: 'a.txt', dataBase64: 'SECRET' }]
      }]
    })
    const collections = await transfer.collections.export()
    expect(collections.itemCount).toBe(2)
    expect(collections.data.requests[0].bodyFormFields[0].dataBase64).toBeUndefined()
    const history = await transfer.history.export()
    expect(history.itemCount).toBe(1)
    expect(history.data.history[0].bodyFormFields[0].dataBase64).toBeUndefined()
  })

  it('按 id 合并分组与请求，剥掉悬挂引用与文件内容，并统计新增/覆盖/跳过', async () => {
    const initial: ApiData = {
      groups: [{ id: 'g1', name: 'Old', createdAt: 1, updatedAt: 1 }],
      requests: [{
        id: 'r1', name: 'Req', method: 'GET', url: 'http://a', headers: [], body: '',
        groupId: 'g1', createdAt: 1, updatedAt: 1
      }],
      history: []
    }
    const { transfer, tracked, emit } = (() => {
      const state = runPlugin(initial)
      return { ...state, tracked: state }
    })()
    const result = await transfer.collections.import({
      groups: [
        { id: 'g1', name: 'Renamed', createdAt: 1, updatedAt: 1 },
        { id: 'g2', name: 'Child', parentId: 'g1', createdAt: 2, updatedAt: 2 },
        { id: 'cyc1', name: 'A', parentId: 'cyc2' },
        { id: 'cyc2', name: 'B', parentId: 'cyc1' },
        { name: 'missing id' }
      ],
      requests: [
        {
          id: 'r1', name: 'Req', method: 'post', url: 'http://a/v2', groupId: 'g1',
          headers: [], body: '',
          bodyFormFields: [{ key: 'file', value: '', isFile: true, fileName: 'x.txt', dataBase64: 'SECRET' }]
        },
        { id: 'r2', name: 'New', url: 'http://b', groupId: 'g2' },
        { id: 'r3', name: 'Loose', url: 'http://c', groupId: 'missing-group' },
        { url: 'missing id' }
      ]
    })
    expect(result).toMatchObject({ added: 5, updated: 2, skipped: 2 })
    const stored = tracked.stored()
    expect(stored.groups.find((g) => g.id === 'g1')).toMatchObject({ name: 'Renamed' })
    expect(stored.groups.find((g) => g.id === 'g2')).toMatchObject({ parentId: 'g1' })
    const cyc1 = stored.groups.find((g) => g.id === 'cyc1')!
    const cyc2 = stored.groups.find((g) => g.id === 'cyc2')!
    expect(cyc1.parentId && cyc2.parentId).toBeFalsy()
    expect(stored.requests.find((r) => r.id === 'r1')).toMatchObject({
      method: 'POST', url: 'http://a/v2',
      bodyFormFields: [{ key: 'file', value: '', isFile: true, fileName: 'x.txt' }]
    })
    expect(stored.requests.find((r) => r.id === 'r1')?.bodyFormFields?.[0]).not.toHaveProperty('dataBase64')
    expect(stored.requests.find((r) => r.id === 'r2')).toMatchObject({ groupId: 'g2' })
    expect(stored.requests.find((r) => r.id === 'r3')?.groupId).toBeUndefined()
    expect(tracked.writeJson).toHaveBeenCalledTimes(1)
    expect(emit).toHaveBeenCalledWith('data-changed', expect.any(Object))
    await expect(transfer.collections.import(null)).rejects.toThrow('数据格式无效')
  })

  it('历史按 id 去重并按时间倒序裁剪到上限', async () => {
    const current: ApiData = {
      groups: [],
      requests: [],
      history: [
        { id: 'h1', method: 'GET', url: 'u1', headers: [], body: '', status: 200, statusText: 'OK', timeMs: 1, at: 100 },
        { id: 'h2', method: 'GET', url: 'u2', headers: [], body: '', status: 200, statusText: 'OK', timeMs: 1, at: 200 }
      ]
    }
    const handlers: Record<string, any> = {}
    const persist = vi.fn()
    const emit = vi.fn()
    const deps: ApiTransferDeps = {
      load: async () => current,
      persist,
      emitChanged: emit,
      historyLimit: 2
    }
    registerApiTransfer({ dataTransfer: { provide: (id: string, handler: unknown) => { handlers[id] = handler } } }, deps)
    const result = await handlers.history.import({
      history: [
        { id: 'h2', at: 200 },
        { id: 'h3', at: 300 },
        { id: 'h1', at: 50 },
        { at: 1 }
      ]
    })
    expect(result).toMatchObject({ added: 1, skipped: 3 })
    expect(current.history.map((h) => h.id)).toEqual(['h3', 'h2'])
    expect(persist).toHaveBeenCalledOnce()
    await expect(handlers.history.import({})).rejects.toThrow('数据格式无效')
  })
})
