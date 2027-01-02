/** 防回归：根级搜索直达深层项、下级不越界、稳定身份 / 分页以及慢源隔离。 */
import { describe, expect, it, vi } from 'vitest'
import type { PluginPaletteDeclaration } from '@fizz/plugin/plugin-palette'
import { PaletteSearchQueue, paletteItemKey, searchPaletteTree } from './palette-data'
import { localizePaletteProvider, pluginPaletteProvider } from './palette-plugin-provider'
import type { AgentApi } from '@fizz/agent-client/api'

const provider: PluginPaletteDeclaration = { id: 'tools', title: '工具箱', items: [
  { id: 'text', title: '文本工具', kind: 'page', children: [{ id: 'json', title: '格式化', keywords: ['json', 'format'], kind: 'action', action: { type: 'surface', surfaceId: 'tool' } }] },
  { id: 'encode', title: '编码工具', kind: 'page', children: [{ id: 'json', title: 'JSON 编码', kind: 'action', action: { type: 'rpc', method: 'encode' } }] }
] }
const query = { providerId: 'tools', query: 'json', path: [], limit: 30 }
describe('palette static provider', () => {
  it('根级能搜到所有层级，进入下级只搜索其后代', () => {
    expect(searchPaletteTree(provider, query).items.map(i => i.path)).toEqual([['text', 'json'], ['encode', 'json']])
    expect(searchPaletteTree(provider, { ...query, path: ['text'] }).items.map(i => i.path)).toEqual([['text', 'json']])
    expect(searchPaletteTree(provider, { ...query, path: ['missing'] }).items).toEqual([])
  })
  it('空词列直接子项，父级名称和描述 / 关键词可命中', () => {
    expect(searchPaletteTree(provider, { ...query, query: '' }).items.map(i => i.id)).toEqual(['text', 'encode'])
    expect(searchPaletteTree(provider, { ...query, query: '文本 format' }).items[0].breadcrumb).toEqual(['文本工具'])
  })
  it('分页不丢结果，同名节点和跨插件身份不冲突', () => {
    const first = searchPaletteTree(provider, { ...query, limit: 1 })
    const second = searchPaletteTree(provider, { ...query, limit: 1, cursor: first.nextCursor })
    expect(second.items[0].path).toEqual(['encode', 'json'])
    expect(second.nextCursor).toBeUndefined()
    expect(paletteItemKey('one', first.items[0].path)).not.toBe(paletteItemKey('one', second.items[0].path))
    expect(paletteItemKey('one', ['json'])).not.toBe(paletteItemKey('two', ['json']))
  })
  it('清单本地化后仍按稳定路径识别，并能按插件名搜索', () => {
    const localized = localizePaletteProvider({ ...provider, pluginId: '/plugin', pluginName: '工具箱', revision: '1', pluginI18n: { en: { name: 'Toolbox', 'palette.tools.title': 'Tools', 'palette.tools.item.text/json.title': 'Formatter' } } }, 'en')
    expect(localized.title).toBe('Tools')
    expect(searchPaletteTree(localized, { ...query, query: 'toolbox formatter' }).items[0].path).toEqual(['text', 'json'])
  })
  it('动态查询保留服务端的正文命中，不作标题过滤，走相同鉴权 RPC 并带作用域', async () => {
    const rpc = vi.fn(async () => ({ ok: true, data: { items: [{ id: 'json', title: '格式化', kind: 'action', path: ['text', 'json'], action: { type: 'surface', surfaceId: 'tool' } }] } }))
    const p = pluginPaletteProvider({ id: 'tools', title: 'Tools', rpc: 'palette.search', pluginId: '/plugin', pluginName: 'Toolbox', revision: '1' }, { pluginRpc: rpc } as unknown as AgentApi, 'workspace', vi.fn())
    expect((await p.load!({ ...query, path: ['text'] })).items[0].title).toBe('格式化')
    expect(rpc).toHaveBeenCalledWith(expect.objectContaining({ method: 'palette.search', paletteSearch: true, workspaceId: 'workspace', payload: expect.objectContaining({ path: ['text'] }) }))
  })
})

describe('palette query queue', () => {
  it('一个慢源不会挡住另一个源，同源查询不并行', async () => {
    const queue = new PaletteSearchQueue(2)
    let finish!: (value: string) => void
    const first = queue.run('slow', () => new Promise<string>(resolve => { finish = resolve }), new AbortController().signal)
    const next = vi.fn(async () => 'next')
    const second = queue.run('slow', next, new AbortController().signal)
    expect(await queue.run('fast', async () => 'fast', new AbortController().signal)).toBe('fast')
    expect(next).not.toHaveBeenCalled()
    finish('done')
    expect(await first).toBe('done')
    expect(await second).toBe('next')
  })
  it('离开页面取消排队项；在飞 IPC 没有结束时不谎报停止或释放槽位', async () => {
    const queue = new PaletteSearchQueue(1)
    const controller = new AbortController()
    let finish!: () => void
    const running = queue.run('slow', () => new Promise<void>(resolve => { finish = resolve }), controller.signal)
    const rejected = expect(running).rejects.toThrow('cancelled')
    await Promise.resolve()
    controller.abort()
    await rejected
    const pendingController = new AbortController()
    const task = vi.fn(async () => 'not run')
    const pending = queue.run('pending', task, pendingController.signal)
    const rejection = expect(pending).rejects.toThrow('cancelled')
    pendingController.abort()
    await rejection
    expect(task).not.toHaveBeenCalled()
    finish()
    expect(await queue.run('new', async () => 'new', new AbortController().signal)).toBe('new')
  })
  it('异常释放槽位，后续数据源仍可执行', async () => {
    const queue = new PaletteSearchQueue(1)
    await expect(queue.run('bad', async () => { throw new Error('bad') }, new AbortController().signal)).rejects.toThrow('bad')
    expect(await queue.run('good', async () => 'ok', new AbortController().signal)).toBe('ok')
  })
})
