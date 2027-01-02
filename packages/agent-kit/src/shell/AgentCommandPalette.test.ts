/**
 * 防回归：高度基线由公共 Dialog 的 ref 记录，命令面板不能再为此额外调度一帧重渲染。
 * 清理补丁后仍需保留退场页面 / 搜索词，并在下次打开时复位；只重放 hooks，不渲染 DOM。
 */
import { Children, isValidElement, type ReactElement, type ReactNode } from 'react'
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { CommandInput, CommandItem } from '@fizz/ui/command'
import { AgentCommandPalette } from './AgentCommandPalette'
import { CommandPalette } from './CommandPalette'
import { createPaletteRegistry } from '@fizz/agent-kit/shared/lib/palette-modules'
import type { AgentPaletteContext } from '@fizz/agent-kit/shared/lib/agent-palette'
import { agentPaletteModule } from '@fizz/agent-kit/features/chat/agent-palette'
import { workspacePaletteModule } from '@fizz/agent-kit/features/chat/workspace-palette'
import { hostPaletteModule } from '@fizz/agent-kit/features/hosts/host-palette'
import { scriptPaletteModule } from '@fizz/agent-kit/features/scripts/script-palette'
import { pluginPaletteModule } from '@fizz/agent-kit/features/plugins/plugin-palette'
import { PaletteProviderResults } from './PaletteProviderResults'
import { setPluginPaletteProviders } from '@fizz/agent-kit/shared/lib/plugin-palette'
import { openPluginTab } from '@fizz/agent-kit/shared/lib/tool-tabs'
import type { PluginPaletteProviderView, PaletteResultItem } from '@fizz/plugin/plugin-palette'
import type { PluginSurfaceView } from '@fizz/plugin'

const actions = vi.hoisted(() => ({ confirm: vi.fn(async () => false), surfaces: [] as PluginSurfaceView[] }))
vi.mock('@fizz/agent-kit/shared/lib/plugin-surfaces', () => ({ getPluginSurfaces: () => actions.surfaces }))
vi.mock('@fizz/agent-kit/shared/lib/tool-tabs', () => ({ openPluginTab: vi.fn(), openTunnelTab: vi.fn() }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const hooks = vi.hoisted(() => ({
  cursor: 0,
  values: [] as unknown[],
  effects: [] as Array<() => unknown>,
}))
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useMemo: (compute: () => unknown) => compute(),
  useSyncExternalStore: (_subscribe: unknown, snapshot: () => unknown) => snapshot(),
  useState: (initial: unknown) => {
    const index = hooks.cursor++
    if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial
    return [hooks.values[index], (next: unknown) => {
      hooks.values[index] = typeof next === 'function' ? next(hooks.values[index]) : next
    }]
  },
  useRef: (current: unknown) => {
    const index = hooks.cursor++
    return hooks.values[index] ??= { current }
  },
  useEffect: (effect: () => unknown) => { hooks.effects.push(effect) },
}))
vi.mock('@fizz/agent-kit/shared/components/ConfirmProvider', () => ({ useConfirm: () => actions.confirm }))
vi.mock('@fizz/agent-kit/shared/hooks/useIsMobile', () => ({ useIsMobile: () => false }))
vi.mock('@fizz/agent-kit/shared/lib/language', () => ({ useT: () => (text: string) => text }))

type Element = ReactElement<Record<string, unknown>>
function elements(node: ReactNode): Element[] {
  return Children.toArray(node).flatMap((child) =>
    isValidElement<Record<string, unknown>>(child)
      ? [child, ...elements(child.props.children as ReactNode)]
      : [],
  )
}

function fixture() {
  const registry = createPaletteRegistry<AgentPaletteContext>()
  registry.register(pluginPaletteModule)
  registry.register(workspacePaletteModule)
  registry.register(hostPaletteModule)
  registry.register(scriptPaletteModule)
  registry.register(agentPaletteModule)
  const props = {
    registry,
    app: { sshHosts: [], scripts: [], conversations: [], workspaces: [] },
    open: true,
    onOpenChange: vi.fn(),
    shortcuts: [],
    workspaceAdd: { actions: [] },
  } as unknown as Parameters<typeof AgentCommandPalette>[0]
  const render = () => {
    hooks.cursor = 0
    hooks.effects = []
    const assembled = AgentCommandPalette(props)
    return CommandPalette<AgentPaletteContext>(assembled.props)
  }
  const commit = () => { hooks.effects.forEach((effect) => effect()) }
  return { props, render, commit }
}

beforeEach(() => {
  hooks.values = []
  setPluginPaletteProviders([])
  actions.confirm.mockReset().mockResolvedValue(false)
  actions.surfaces = []
  vi.mocked(openPluginTab).mockClear()
  vi.stubGlobal('requestAnimationFrame', vi.fn())
})
afterEach(() => { vi.unstubAllGlobals(); setPluginPaletteProviders([]) })

describe('命令面板的公共 Dialog 接入', () => {
  it('打开后不再为量高度额外调度一帧', () => {
    const f = fixture()
    f.render()
    f.commit()
    expect(requestAnimationFrame).not.toHaveBeenCalled()
  })

  it('关闭回调直接交给公共组件，不保留无逻辑的转发层', () => {
    const f = fixture()
    expect(f.render().props.onOpenChange).toBe(f.props.onOpenChange)
  })

  it('关闭期间保留二级页与搜索词，下次打开复位', () => {
    const f = fixture()
    const root = f.render()
    f.commit()
    root.props.commandProps?.onValueChange?.('部署')
    const entry = elements(f.render()).find((el) => el.type === CommandItem &&
      (el.props.keywords as string[] | undefined)?.includes('workspace'))!
    ;(entry.props.onSelect as () => void)()
    const input = elements(f.render()).find((el) => el.type === CommandInput)!
    ;(input.props.onValueChange as (value: string) => void)('git')
    f.props.open = false
    const closing = f.render()
    f.commit()
    expect(closing.props.title).toBe('新建工作区')
    expect(elements(closing).find((el) => el.type === CommandInput)?.props.value).toBe('git')
    f.props.open = true
    f.render()
    f.commit()
    const reopened = f.render()
    expect(reopened.props.title).toBe('命令面板')
    expect(elements(reopened).find((el) => el.type === CommandInput)?.props.value).toBe('')
    ;(elements(reopened).find((el) => el.type === CommandItem &&
      (el.props.keywords as string[] | undefined)?.includes('新建'))?.props.onSelect as () => void)()
    expect(elements(f.render()).find((el) => el.type === CommandInput)?.props.value).toBe('')
  })

  it('根级不再提供设置、切换主题、文件管理或应用日志命令', () => {
    const f = fixture()
    const keywords = elements(f.render()).filter(el => el.type === CommandItem)
      .flatMap(el => (el.props.keywords as string[] | undefined) ?? [])
    const removedCommands = ['settings', 'theme', 'explorer', 'logs']
    expect(keywords.filter(keyword => removedCommands.includes(keyword))).toEqual([])
  })

  it('执行命令仍先关闭面板，再执行操作', () => {
    const f = fixture()
    const order: string[] = []
    f.props.onOpenChange = (open) => { if (!open) order.push('close') }
    f.props.app.activeWorkspaceId = 'workspace'
    f.props.onNewConversation = () => { order.push('conversation') }
    const action = elements(f.render()).find((el) => el.type === CommandItem &&
      (el.props.keywords as string[] | undefined)?.includes('新消息'))!
    ;(action.props.onSelect as () => void)()
    expect(order).toEqual(['close', 'conversation'])
  })

  it('Agent 和主机可分别撤下，脚本、工作区和插件无需改面板即可继续使用', () => {
    setPluginPaletteProviders([paletteView])
    const f = fixture()
    f.props.app.activeWorkspaceId = 'workspace'
    f.props.onNewConversation = vi.fn()
    f.props.app.sshHosts = [{ id: 'local', kind: 'local', name: 'Local', createdAt: 0, updatedAt: 0 }]
    f.props.app.scripts = [{ id: 'deploy', name: 'Deploy', content: 'echo ok', createdAt: 0, updatedAt: 0 }]
    const before = f.render()
    expect(results(before).providers).toHaveLength(3)
    expect(results(before).providers.map(provider => provider.definition.title)).toEqual(['主机', '脚本', '工具箱'])
    f.props.registry!.unregister('agent')
    const withoutAgent = f.render()
    expect(results(withoutAgent).providers).toHaveLength(3)
    expect(elements(withoutAgent).some(el => (el.props.keywords as string[] | undefined)?.includes('新消息'))).toBe(false)
    f.props.registry!.unregister('hosts')
    const remaining = f.render()
    expect(results(remaining).providers.map(provider => provider.definition.title)).toEqual(['脚本', '工具箱'])
    expect(elements(remaining).some(el => (el.props.keywords as string[] | undefined)?.includes('运行'))).toBe(true)
    expect(elements(remaining).some(el => (el.props.keywords as string[] | undefined)?.includes('workspace'))).toBe(true)
    f.props.registry!.register(agentPaletteModule)
    expect(results(f.render()).providers).toHaveLength(2)
  })
})

const paletteView: PluginPaletteProviderView = { id: 'tools', title: '工具箱', pluginId: '/toolbox', pluginName: '工具箱', revision: '1', items: [{ id: 'text', title: '文本工具', kind: 'page', children: [] }] }
function results(root: ReactNode) {
  return elements(root).find(el => el.type === PaletteProviderResults)!.props as Parameters<typeof PaletteProviderResults>[0]
}
function input(root: ReactNode) {
  return elements(root).find(el => el.type === CommandInput)!.props
}
function escape(root: ReturnType<typeof CommandPalette>) {
  const event = { preventDefault: vi.fn() } as unknown as KeyboardEvent
  root.props.onEscapeKeyDown(event)
  return event
}
describe('插件命令面板导航与搜索', () => {
  it('会话仅保留专用搜索入口，并与新建工作区归到快捷操作，不再聚合会话结果', () => {
    const f = fixture()
    f.props.app.activeWorkspaceId = 'workspace'
    f.props.app.conversations = [{ id: 'chat', title: '不应直接出现', workspaceId: 'workspace' }] as typeof f.props.app.conversations
    const root = f.render()
    expect(results(root).providers.some(provider => JSON.parse(provider.key)[2] === 'builtin:conversation-search')).toBe(false)
    const entries = elements(root).filter(el => el.type === CommandItem)
    expect(entries.some(el => (el.props.keywords as string[] | undefined)?.includes('不应直接出现'))).toBe(false)
    const quick = elements(root).find(el => el.props.heading === '快捷操作')!
    const quickEntries = elements(quick).filter(el => el.type === CommandItem)
    expect(quickEntries.some(el => (el.props.keywords as string[] | undefined)?.includes('查找会话'))).toBe(true)
    expect(quickEntries.some(el => (el.props.keywords as string[] | undefined)?.includes('workspace'))).toBe(true)
  })
  it('有主机时也不再提供 SSH 隧道入口', () => {
    const f = fixture()
    f.props.app.sshHosts = [{ id: 'local', kind: 'local', name: 'Local', createdAt: 0, updatedAt: 0 }]
    const entries = elements(f.render()).filter(el => el.type === CommandItem)
    expect(entries.some(el => (el.props.keywords as string[] | undefined)?.includes('隧道'))).toBe(false)
    expect(entries.some(el => (el.props.keywords as string[] | undefined)?.includes('host'))).toBe(true)
  })
  it('搜索词来自输入框，不会被方向键选择的命令 ID 污染；动态命中跳过二次过滤', () => {
    const f = fixture()
    const first = f.render()
    ;(input(first).onValueChange as (value: string) => void)('json')
    f.render().props.commandProps.onValueChange('palette:some-id')
    const next = f.render()
    expect(input(next).value).toBe('json')
    expect(results(next).query).toBe('json')
    expect(next.props.commandProps.filter('palette:opaque-id', 'json', [])).toBe(1)
    expect(next.props.commandProps.filter('unrelated', 'json', [])).toBe(0)
    expect(escape(next).preventDefault).toHaveBeenCalled()
    expect(input(f.render()).value).toBe('')
  })
  it('多级页只收到当前 provider，返回恢复父页词、选中项及根级词', () => {
    setPluginPaletteProviders([paletteView])
    const f = fixture()
    const first = f.render()
    ;(input(first).onValueChange as (value: string) => void)('全局词')
    const rootResults = results(f.render())
    const provider = rootResults.providers.find(provider => provider.definition.title === '工具箱')!
    rootResults.onPage(provider, [], '工具箱')
    expect(f.render().props.title).toBe('工具箱')
    ;(input(f.render()).onValueChange as (value: string) => void)('json')
    f.render().props.commandProps.onValueChange('palette:selected')
    const scoped = results(f.render())
    expect(scoped.providers).toHaveLength(1)
    expect(scoped.root).toBeUndefined()
    scoped.onPage(provider, ['text'], '文本工具')
    expect(input(f.render()).value).toBe('')
    expect(results(f.render()).path).toEqual(['text'])
    escape(f.render())
    expect(input(f.render()).value).toBe('json')
    expect(f.render().props.commandProps.value).toBe('palette:selected')
    escape(f.render()) // 先清词
    escape(f.render()) // 再返回根级
    expect(input(f.render()).value).toBe('全局词')
  })
  it('插件停用时退出所有不可用祖先页，而不是留下死页面', () => {
    setPluginPaletteProviders([paletteView])
    const f = fixture()
    const first = results(f.render())
    const provider = first.providers.find(provider => provider.definition.title === '工具箱')!
    first.onPage(provider, [], '工具箱')
    results(f.render()).onPage(provider, ['text'], '文本工具')
    setPluginPaletteProviders([])
    f.render()
    f.commit()
    expect(f.render().props.title).toBe('命令面板')
    expect(results(f.render()).providers.some(p => p.key.includes('/toolbox'))).toBe(false)
  })
})

describe('插件命令动作闸口', () => {
  const item: PaletteResultItem = { id: 'run', title: '运行工具', kind: 'action', path: ['run'], action: { type: 'rpc', method: 'run', payload: { tool: 'json' } } }
  function ready() {
    setPluginPaletteProviders([paletteView])
    const f = fixture()
    const rpc = vi.fn(async () => ({ ok: true }))
    f.props.app = { ...f.props.app, api: { pluginRpc: rpc }, permissionMode: 'confirm', sessionId: 'session', activeWorkspaceId: 'workspace' } as unknown as typeof f.props.app
    return { ...f, rpc, provider: results(f.render()).providers.find(provider => provider.definition.title === '工具箱')! }
  }
  it('确认后走原 RPC，带原工作区且不创建会话', async () => {
    const f = ready()
    actions.confirm.mockResolvedValue(true)
    await f.provider.execute(item)
    expect(f.props.onOpenChange).toHaveBeenCalledWith(false)
    expect(f.rpc).toHaveBeenCalledWith({ pluginId: '/toolbox', method: 'run', payload: { tool: 'json' }, workspaceId: 'workspace' })
  })
  it('拒绝确认、只读档以及确认过程中改为只读都不会执行', async () => {
    const f = ready()
    await f.provider.execute(item)
    expect(f.rpc).not.toHaveBeenCalled()
    actions.confirm.mockResolvedValue(true)
    f.props.app = { ...f.props.app, permissionMode: 'readonly' }
    f.render()
    await f.provider.execute(item)
    expect(f.rpc).not.toHaveBeenCalled()
    f.props.app = { ...f.props.app, permissionMode: 'confirm' }
    f.render()
    actions.confirm.mockImplementation(async () => { f.props.app = { ...f.props.app, permissionMode: 'readonly' }; f.render(); return true })
    await f.provider.execute(item)
    expect(f.rpc).not.toHaveBeenCalled()
  })
  it('确认期间切换会话或卸载插件，不把命令发到新的上下文', async () => {
    const f = ready()
    actions.confirm.mockImplementation(async () => { f.props.app = { ...f.props.app, sessionId: 'other' }; f.render(); return true })
    await f.provider.execute(item)
    expect(f.rpc).not.toHaveBeenCalled()
    actions.confirm.mockImplementation(async () => { setPluginPaletteProviders([]); return true })
    await f.provider.execute(item)
    expect(f.rpc).not.toHaveBeenCalled()
  })
  it('旧搜索行不能在切换工作区后转投新工作区执行', async () => {
    const f = ready()
    actions.confirm.mockResolvedValue(true)
    f.props.app = { ...f.props.app, activeWorkspaceId: 'another-workspace' }
    const current = f.render()
    await f.provider.execute(item)
    expect(f.rpc).not.toHaveBeenCalled()
    await results(current).providers.find(provider => provider.definition.title === '工具箱')!.execute(item)
    expect(f.rpc).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: 'another-workspace' }))
  })
  it('旧修订的搜索行不能借用新修订的适配器执行', async () => {
    const f = ready()
    actions.confirm.mockResolvedValue(true)
    setPluginPaletteProviders([{ ...paletteView, revision: 'next' }])
    const current = f.render()
    await f.provider.execute(item)
    expect(f.rpc).not.toHaveBeenCalled()
    await results(current).providers.find(provider => provider.definition.title === '工具箱')!.execute(item)
    expect(f.rpc).toHaveBeenCalledOnce()
  })
  it('确认期间注销再登记插件适配模块，不把旧确认用于新身份', async () => {
    const f = ready()
    actions.confirm.mockImplementation(async () => {
      f.props.registry!.unregister('plugins')
      f.props.registry!.register(pluginPaletteModule)
      return true
    })
    await f.provider.execute(item)
    expect(f.rpc).not.toHaveBeenCalled()
  })
  it('打开面仅能打开本插件仍存在的 tab，参数原样透传', async () => {
    const f = ready()
    actions.surfaces = [{ pluginId: '/toolbox', id: 'tool', placement: 'tab' } as PluginSurfaceView]
    await f.provider.execute({ ...item, action: { type: 'surface', surfaceId: 'tool', params: { tool: 'json' } } })
    expect(openPluginTab).toHaveBeenCalledWith({ pluginId: '/toolbox', surfaceId: 'tool', label: '运行工具', params: { tool: 'json' } })
    expect(actions.confirm).not.toHaveBeenCalled()
    vi.mocked(openPluginTab).mockClear()
    await f.provider.execute({ ...item, action: { type: 'surface', surfaceId: 'another-plugin' } })
    expect(openPluginTab).not.toHaveBeenCalled()
    expect(f.rpc).not.toHaveBeenCalled()
  })
})
