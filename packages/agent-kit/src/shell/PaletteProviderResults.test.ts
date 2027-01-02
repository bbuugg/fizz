/** 防回归：异步搜索隔离与防抖；多来源结果保留来源图标，不统一显示播放图标。 */
import { Children, isValidElement, type ReactElement, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
const hooks = vi.hoisted(() => ({
  cursor: 0, values: [] as unknown[],
  effects: [] as Array<{ deps?: unknown[]; cleanup?: () => void }>,
  pending: [] as Array<() => void>,
}))
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useState: (initial: unknown) => {
    const index = hooks.cursor++
    if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial
    return [hooks.values[index], (next: unknown) => { hooks.values[index] = typeof next === 'function' ? next(hooks.values[index]) : next }]
  },
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ??= { current: initial } },
  useEffect: (effect: () => (() => void) | void, deps?: unknown[]) => {
    const index = hooks.cursor++
    const old = hooks.effects[index]
    if (!old || !deps || deps.some((value, i) => !Object.is(value, old.deps?.[i]))) {
      hooks.pending.push(() => { old?.cleanup?.(); hooks.effects[index] = { deps, cleanup: effect() || undefined } })
    }
  },
}))
vi.mock('@fizz/agent-kit/shared/lib/language', () => ({ useT: () => (text: string) => text }))
vi.mock('@fizz/agent-kit/shared/lib/palette-data', async original => ({
  ...await original<typeof import('@fizz/agent-kit/shared/lib/palette-data')>(),
  // 调度器的串行 / 取消另有纯函数测试；这里故意让请求不可取消，以验证迟到结果的隔离。
  paletteSearchQueue: { run: (_key: string, task: () => Promise<unknown>) => task() },
}))
import { Cloud, FileCode2, Folder, MessageSquare, SquareTerminal } from 'lucide-react'
import { hostSearchProvider, scriptSearchProvider } from '@fizz/agent-kit/shared/lib/palette-builtin-providers'
import { PaletteProviderResults } from './PaletteProviderResults'
import type { PaletteResult } from '@fizz/plugin/plugin-palette'
import type { PaletteProvider } from '@fizz/agent-kit/shared/lib/palette-data'

type Element = ReactElement<Record<string, unknown>>
function elements(node: ReactNode): Element[] {
  return Children.toArray(node).flatMap(child => isValidElement<Record<string, unknown>>(child) ? [child, ...elements(child.props.children as ReactNode)] : [])
}
function deferred() {
  let resolve!: (value: PaletteResult) => void
  const promise = new Promise<PaletteResult>(done => { resolve = done })
  return { promise, resolve }
}
function result(title: string): PaletteResult {
  return { items: [{ id: 'item', path: ['item'], title, kind: 'action', action: { type: 'rpc', method: 'open' } }] }
}
function fixture(load: NonNullable<PaletteProvider['load']>) {
  const provider: PaletteProvider = { key: 'test', definition: { id: 'tools', title: 'Tools', rpc: 'search' }, load, execute: vi.fn() }
  const props: Parameters<typeof PaletteProviderResults>[0] = { providers: [provider], query: 'json', active: true, root: true, onPage: vi.fn() }
  const render = () => {
    hooks.cursor = 0
    hooks.pending = []
    const root = PaletteProviderResults(props)
    const child = Children.toArray(root.props.children)[0] as ReactElement
    return (child.type as (props: unknown) => ReactNode)(child.props)
  }
  const commit = () => hooks.pending.forEach(effect => effect())
  return { provider, props, render, commit }
}
beforeEach(() => { hooks.values = []; hooks.effects = []; vi.useFakeTimers() })
afterEach(() => { hooks.effects.forEach(effect => effect?.cleanup?.()); vi.clearAllTimers(); vi.useRealTimers() })
describe('palette result icons', () => {
  function renderProvider(provider: PaletteProvider) {
    const f = fixture(async () => result('命中'))
    f.props.providers = [provider]
    f.props.query = ''
    f.props.root = false
    return elements(f.render())
  }
  function actionProvider(): PaletteProvider {
    return { key: 'plugin:tools', definition: { id: 'tools', title: 'Tools', items: [{ id: 'item', title: '命中', kind: 'action', action: { type: 'rpc', method: 'open' } }] }, execute: vi.fn() }
  }
  it('条目图标优先于插件图标，且不重复朗读命令标题', () => {
    const provider = actionProvider()
    provider.definition.icon = 'data:image/png;base64,cGx1Z2lu'
    Object.assign(provider.definition.items![0]!, { icon: 'data:image/svg+xml,%3Csvg%2F%3E' })
    const image = renderProvider(provider).find(el => el.type === 'img')
    expect(image?.props.src).toBe('data:image/svg+xml,%3Csvg%2F%3E')
    expect(image?.props.alt).toBe('')
  })
  it('目录也可以声明自己的图标', () => {
    const provider = actionProvider()
    provider.definition.items = [{ id: 'page', title: '目录', kind: 'page', children: [] }]
    Object.assign(provider.definition.items[0]!, { icon: 'data:image/png;base64,Zm9sZGVy' })
    expect(renderProvider(provider).find(el => el.type === 'img')?.props.src).toBe('data:image/png;base64,Zm9sZGVy')
  })
  it('动态搜索结果使用条目图标', async () => {
    const f = fixture(async () => ({ items: [{ ...result('命中').items[0]!, icon: 'data:image/png;base64,c2VhcmNo' }] }))
    f.render(); f.commit(); await vi.advanceTimersByTimeAsync(250)
    expect(elements(f.render()).find(el => el.type === 'img')?.props.src).toBe('data:image/png;base64,c2VhcmNo')
  })
  it('插件动作使用模块声明的图标', () => {
    const provider = actionProvider()
    provider.definition.icon = 'data:image/png;base64,aGVsbG8='
    const image = renderProvider(provider).find(el => el.type === 'img')
    expect(image?.props.src).toBe(provider.definition.icon)
    expect(image?.props.alt).toBe('')
  })
  it('无图标的普通命令使用通用命令图标', () => {
    expect(renderProvider(actionProvider()).some(el => el.type === SquareTerminal)).toBe(true)
  })
  it('目录仍然显示文件夹，不被模块图标覆盖', () => {
    const provider = actionProvider()
    provider.definition.icon = 'data:image/png;base64,aGVsbG8='
    provider.definition.items = [{ id: 'page', title: '目录', kind: 'page', children: [] }]
    expect(renderProvider(provider).some(el => el.type === Folder)).toBe(true)
  })
  it('SSH 主机搜索使用云端主机图标', () => {
    const provider = hostSearchProvider([{ id: 'remote', name: '远端', kind: 'ssh', host: 'example.test', port: 22, username: 'user', authType: 'password', createdAt: 0, updatedAt: 0 }], [], '主机', '未分组', vi.fn())
    const f = fixture(async () => result('unused'))
    f.props.providers = [provider]; f.props.query = '远端'
    expect(elements(f.render()).some(el => el.type === Cloud)).toBe(true)
  })
  it('本地主机搜索使用终端图标', () => {
    const provider = hostSearchProvider([{ id: 'local', name: '本地', kind: 'local', createdAt: 0, updatedAt: 0 }], [], '主机', '未分组', vi.fn())
    const f = fixture(async () => result('unused'))
    f.props.providers = [provider]; f.props.query = '本地'
    expect(elements(f.render()).some(el => el.type === SquareTerminal)).toBe(true)
  })
  it('脚本搜索沿用脚本文件图标', () => {
    const provider = scriptSearchProvider([{ id: 'script', name: '部署', content: 'echo ok', createdAt: 0, updatedAt: 0 }], [], '脚本', '未分组', vi.fn())
    const f = fixture(async () => result('unused'))
    f.props.providers = [provider]; f.props.query = '部署'
    expect(elements(f.render()).some(el => el.type === FileCode2)).toBe(true)
  })
  it('会话搜索使用消息图标', async () => {
    const f = fixture(async () => result('会话'))
    f.provider.itemIcon = () => 'conversation'
    f.render(); f.commit(); await vi.advanceTimersByTimeAsync(250)
    expect(elements(f.render()).some(el => el.type === MessageSquare)).toBe(true)
  })
})
describe('palette async provider state', () => {
  it('250ms 防抖，换包装对象 / 回调不因流式重渲染反复请求', async () => {
    const load = vi.fn(async (_query: unknown) => result('格式化'))
    const f = fixture(load)
    f.render(); f.commit()
    await vi.advanceTimersByTimeAsync(200)
    expect(load).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(50)
    expect(load).toHaveBeenCalledTimes(1)
    f.props.providers = [{ ...f.provider, definition: { ...f.provider.definition }, load: query => load(query) }]
    f.render(); f.commit()
    await vi.advanceTimersByTimeAsync(300)
    expect(load).toHaveBeenCalledTimes(1)
    expect(elements(f.render()).some(el => el.props.children === '格式化')).toBe(true)
  })
  it('本地预览不等防抖或正文，随后合并远程结果并去重', async () => {
    const pending = deferred()
    const load = vi.fn(() => pending.promise)
    const f = fixture(load)
    f.provider.preview = () => result('即时标题')
    expect(elements(f.render()).some(el => el.props.children === '即时标题')).toBe(true)
    f.commit()
    expect(load).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(250)
    pending.resolve({ items: [...result('重复标题').items, { ...result('正文命中').items[0]!, id: 'body', path: ['body'] }] })
    await vi.advanceTimersByTimeAsync(0)
    const rows = elements(f.render())
    expect(rows.some(el => el.props.children === '即时标题')).toBe(true)
    expect(rows.some(el => el.props.children === '正文命中')).toBe(true)
    expect(rows.some(el => el.props.children === '重复标题')).toBe(false)
  })
  it('改词和关闭时把真实取消信号传给在飞加载器', async () => {
    const signals: AbortSignal[] = []
    const f = fixture((_query, signal) => {
      signals.push(signal!)
      return new Promise<PaletteResult>(resolve => signal?.addEventListener('abort', () => resolve({ items: [] }), { once: true }))
    })
    f.render(); f.commit(); await vi.advanceTimersByTimeAsync(250)
    expect(signals[0]).toBeInstanceOf(AbortSignal)
    f.props.query = 'yaml'
    f.render(); f.commit()
    expect(signals[0]!.aborted).toBe(true)
    await vi.advanceTimersByTimeAsync(250)
    f.props.active = false
    f.render(); f.commit()
    expect(signals[1]!.aborted).toBe(true)
  })
  it('模块注销立即取消在飞加载，并阻止迟到响应污染缓存', async () => {
    const lifetime = new AbortController()
    const pending = deferred()
    let signal: AbortSignal | undefined
    const f = fixture((_query, currentSignal) => { signal = currentSignal; return pending.promise })
    f.provider.lifetime = lifetime.signal
    f.props.cache = new Map()
    f.render(); f.commit(); await vi.advanceTimersByTimeAsync(250)
    expect(signal?.aborted).toBe(false)
    lifetime.abort()
    expect(signal?.aborted).toBe(true)
    pending.resolve(result('已卸载模块的迟到响应'))
    await vi.advanceTimersByTimeAsync(0)
    expect(f.props.cache.size).toBe(0)
  })
  it('模块在防抖期间注销，不再启动加载器', async () => {
    const lifetime = new AbortController()
    const load = vi.fn(async () => result('不应请求'))
    const f = fixture(load)
    f.provider.lifetime = lifetime.signal
    f.render(); f.commit()
    lifetime.abort()
    await vi.advanceTimersByTimeAsync(1000)
    expect(load).not.toHaveBeenCalled()
  })
  it('不可取消的旧请求晚到，也不能覆盖新词的结果', async () => {
    const old = deferred(), next = deferred()
    const load = vi.fn().mockReturnValueOnce(old.promise).mockReturnValueOnce(next.promise)
    const f = fixture(load)
    f.render(); f.commit(); await vi.advanceTimersByTimeAsync(250)
    f.props.query = 'yaml'
    f.render(); f.commit(); await vi.advanceTimersByTimeAsync(250)
    next.resolve(result('YAML 新结果'))
    await vi.advanceTimersByTimeAsync(0)
    old.resolve(result('JSON 旧结果'))
    await vi.advanceTimersByTimeAsync(0)
    const rows = elements(f.render())
    expect(rows.some(el => el.props.children === 'YAML 新结果')).toBe(true)
    expect(rows.some(el => el.props.children === 'JSON 旧结果')).toBe(false)
  })
  it('搜索词未变但工作区上下文变化，丢弃旧上下文结果', async () => {
    const old = deferred(), next = deferred()
    const load = vi.fn().mockReturnValueOnce(old.promise).mockReturnValueOnce(next.promise)
    const f = fixture(load)
    f.provider.contextKey = 'workspace-one'
    f.render(); f.commit(); await vi.advanceTimersByTimeAsync(250)
    f.provider.contextKey = 'workspace-two'
    f.render(); f.commit(); await vi.advanceTimersByTimeAsync(250)
    old.resolve(result('旧工作区数据')); next.resolve(result('新工作区数据'))
    await vi.advanceTimersByTimeAsync(0)
    expect(elements(f.render()).some(el => el.props.children === '旧工作区数据')).toBe(false)
    expect(elements(f.render()).some(el => el.props.children === '新工作区数据')).toBe(true)
  })
  it('返回多级页时保留已加载分页，不重查，也不丢掉后续页的选中位置', async () => {
    const first = { ...result('第一页'), nextCursor: 'page-two' }
    const second = { items: [{ ...result('第二页').items[0]!, id: 'second', path: ['second'] }] }
    const load = vi.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(second)
    const f = fixture(load)
    f.props.cache = new Map()
    f.render(); f.commit(); await vi.advanceTimersByTimeAsync(250)
    let tree = f.render(); f.commit()
    const more = elements(tree).find(el => el.props.children === '加载更多')!
    ;(more.props.onSelect as () => void)()
    f.render(); f.commit(); await vi.advanceTimersByTimeAsync(250)
    tree = f.render(); f.commit()
    expect(elements(tree).some(el => el.props.children === '第二页')).toBe(true)
    hooks.effects.forEach(effect => effect?.cleanup?.())
    hooks.values = []; hooks.effects = [] // 模拟从下级返回时列表重新挂载；页面缓存仍在宿主。
    tree = f.render(); f.commit(); await vi.advanceTimersByTimeAsync(1000)
    expect(elements(tree).some(el => el.props.children === '第一页')).toBe(true)
    expect(elements(tree).some(el => el.props.children === '第二页')).toBe(true)
    expect(load).toHaveBeenCalledTimes(2)
  })
  it('根级空词不启动动态源；关闭面板清理防抖任务', async () => {
    const load = vi.fn(async () => result('hidden'))
    const f = fixture(load)
    f.props.query = ''
    f.render(); f.commit(); await vi.advanceTimersByTimeAsync(1000)
    expect(load).not.toHaveBeenCalled()
    f.props.query = 'json'
    f.render(); f.commit()
    f.props.active = false
    f.render(); f.commit(); await vi.advanceTimersByTimeAsync(1000)
    expect(load).not.toHaveBeenCalled()
  })
  it('超时只在本组提示错误，并提供重试；不曝光插件原始异常', async () => {
    const pending = deferred()
    const f = fixture(() => pending.promise)
    f.render(); f.commit(); await vi.advanceTimersByTimeAsync(6250)
    expect(elements(f.render()).some(el => el.props.children === '此数据源暂不可用，其他结果不受影响')).toBe(true)
    expect(elements(f.render()).some(el => el.props.children === '重试')).toBe(true)
    pending.resolve(result('迟到结果'))
    await vi.advanceTimersByTimeAsync(0)
    expect(elements(f.render()).some(el => el.props.children === '迟到结果')).toBe(false)
  })
})
