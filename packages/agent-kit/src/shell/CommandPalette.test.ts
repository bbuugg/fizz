/** 防回归：外壳只消费注册协议；新增 / 注销模块不改外壳，旧身份不能打开页面或执行新模块。只重放 hooks，不渲染 DOM。 */
import { Children, createElement, Fragment, isValidElement, type ReactElement, type ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CommandInput, CommandItem } from '@fizz/ui/command'
import { createPaletteRegistry, type PaletteModule } from '@fizz/agent-kit/shared/lib/palette-modules'
import { CommandPalette } from './CommandPalette'
import { PaletteProviderResults } from './PaletteProviderResults'

const hooks = vi.hoisted(() => ({
  cursor: 0, values: [] as unknown[],
  effects: [] as Array<{ deps?: unknown[]; cleanup?: () => void }>, pending: [] as Array<() => void>,
}))
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useSyncExternalStore: (_subscribe: unknown, snapshot: () => unknown) => snapshot(),
  useState: (initial: unknown) => {
    const index = hooks.cursor++
    if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial
    return [hooks.values[index], (next: unknown) => { hooks.values[index] = typeof next === 'function' ? next(hooks.values[index]) : next }]
  },
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ??= { current: initial } },
  useEffect: (effect: () => (() => void) | void, deps?: unknown[]) => {
    const index = hooks.cursor++
    const old = hooks.effects[index]
    if (!old || !deps || deps.length !== old.deps?.length || deps.some((value, i) => !Object.is(value, old.deps?.[i]))) {
      hooks.pending.push(() => { old?.cleanup?.(); hooks.effects[index] = { deps, cleanup: effect() || undefined } })
    }
  },
}))
vi.mock('@fizz/agent-kit/shared/lib/language', () => ({ useT: () => (text: string) => text }))
type Context = { label: string; value: number; detail: boolean; execute: (module: string, value: number) => void }
type Element = ReactElement<Record<string, unknown>>
function elements(node: ReactNode): Element[] {
  return Children.toArray(node).flatMap(child => isValidElement<Record<string, unknown>>(child) ? [child, ...elements(child.props.children as ReactNode)] : [])
}
function command(root: ReactNode, id: string, module?: string) {
  return elements(root).find(element => {
    const value = element.props.value
    if (element.type !== CommandItem || typeof value !== 'string' || !value.startsWith('command:')) return false
    const [moduleId, , commandId] = JSON.parse(value.slice('command:'.length)) as [string, number, string]
    return commandId === id && (!module || moduleId === module)
  })
}
function select(element: Element | undefined) { expect(element).toBeDefined(); (element!.props.onSelect as () => void)() }
function results(root: ReactNode) { return elements(root).find(el => el.type === PaletteProviderResults)!.props as Parameters<typeof PaletteProviderResults>[0] }
function input(root: ReactNode) { return elements(root).find(el => el.type === CommandInput)!.props }
function module(id: string): PaletteModule<Context> {
  return { id, resolve: (context, actions) => ({
    commands: [
      { id: 'open', group: 'Modules', title: `${context.label} ${id}`, execute: () => actions.push('list') },
      { id: 'run', group: 'Modules', title: `Run ${id}`, execute: () => actions.run(() => context.execute(id, context.value)) },
    ],
    providers: [{ key: 'source', definition: { id: 'source', title: id, items: [] }, execute: () => context.execute(id, context.value) }],
    page: pageId => (pageId === 'list' || pageId === 'detail' && context.detail) ? {
      id: pageId, title: `${id}:${pageId}`, description: 'Module page',
      render: props => createElement(Fragment, null,
        createElement(CommandInput, { value: props.query, onValueChange: props.onQueryChange }),
        createElement(CommandItem, { value: 'detail', onSelect: () => props.actions.push('detail') }, 'Detail'),
      ),
    } : undefined,
  }) }
}
function fixture() {
  const registry = createPaletteRegistry<Context>()
  const props = { registry, context: { label: 'Before', value: 1, detail: true, execute: vi.fn() }, open: true, onOpenChange: vi.fn(), onError: vi.fn() }
  const render = () => { hooks.cursor = 0; hooks.pending = []; return CommandPalette(props) }
  const commit = () => { for (const effect of hooks.pending) effect() }
  return { registry, props, render, commit }
}
beforeEach(() => { hooks.values = []; hooks.effects = []; hooks.pending = [] })

describe('通用面板模块生命周期', () => {
  it('任意模块注册即出现；注销同时撤下命令、搜索源与页面，并保留根级搜索现场', () => {
    const f = fixture()
    f.registry.register(module('agent'))
    const removeHosts = f.registry.register(module('hosts'))
    const root = f.render(); f.commit()
    ;(input(root).onValueChange as (value: string) => void)('keep')
    const before = f.render()
    const hostsProvider = results(before).providers.find(provider => provider.definition.title === 'hosts')!
    expect(results(before).providers).toHaveLength(2)
    select(command(before, 'open', 'hosts'))
    const list = f.render(); f.commit()
    expect(list.props.title).toBe('hosts:list')
    removeHosts()
    expect(hostsProvider.lifetime?.aborted).toBe(true)
    const removed = f.render(); f.commit()
    expect(removed.props.title).toBe('命令面板')
    expect(command(removed, 'open', 'hosts')).toBeUndefined()
    expect(command(removed, 'open', 'agent')).toBeDefined()
    expect(results(removed).providers.map(provider => provider.definition.title)).toEqual(['agent'])
    expect(input(f.render()).value).toBe('keep')
  })
  it('从失效子页返回存活父页，恢复父页搜索词及选中项', () => {
    const f = fixture()
    f.registry.register(module('agent'))
    select(command(f.render(), 'open'))
    const list = f.render(); f.commit()
    ;(input(list).onValueChange as (value: string) => void)('parent query')
    list.props.commandProps.onValueChange('detail')
    const changed = f.render()
    select(elements(changed).find(el => el.type === CommandItem))
    expect(f.render().props.title).toBe('agent:detail')
    f.props.context = { ...f.props.context, detail: false }
    f.render(); f.commit()
    const restored = f.render()
    expect(restored.props.title).toBe('agent:list')
    expect(input(restored).value).toBe('parent query')
    expect(restored.props.commandProps.value).toBe('detail')
  })
  it('同名重装的新模块不会继承旧页面、provider 身份或旧行回调', async () => {
    const f = fixture()
    const declaration = module('demo')
    const remove = f.registry.register(declaration)
    const root = f.render(); f.commit()
    const oldCommand = command(root, 'run')!
    const oldOpen = command(root, 'open')!
    const previous = results(root)
    const oldProvider = previous.providers[0]!
    previous.onPage(oldProvider, [], 'Source')
    expect(f.render().props.title).toBe('demo')
    remove()
    f.registry.register(declaration)
    const fresh = f.render(); f.commit()
    expect(fresh.props.title).toBe('命令面板')
    expect(results(fresh).providers[0]!.key).not.toBe(oldProvider.key)
    select(oldCommand); select(oldOpen)
    await oldProvider.execute({ id: 'run', title: 'Run', path: ['run'], kind: 'action' })
    previous.onPage(oldProvider, [], 'Stale page')
    expect(f.props.context.execute).not.toHaveBeenCalled()
    expect(f.render().props.title).toBe('命令面板')
    select(command(f.render(), 'run'))
    expect(f.props.context.execute).toHaveBeenCalledWith('demo', 1)
  })
  it('旧行回调仍读取最新业务上下文，显示文字变化不改变命令身份', () => {
    const f = fixture()
    f.registry.register(module('demo'))
    const before = f.render(); f.commit()
    const oldRun = command(before, 'run')!
    const identity = command(before, 'open')!.props.value
    f.props.context = { ...f.props.context, label: 'After', value: 9 }
    const after = f.render(); f.commit()
    expect(command(after, 'open')!.props.value).toBe(identity)
    select(oldRun)
    expect(f.props.context.execute).toHaveBeenCalledWith('demo', 9)
    expect(f.props.onOpenChange).toHaveBeenCalledWith(false)
  })
  it('静态数据源的下级目录消失时退到仍存在的数据源页', () => {
    const f = fixture()
    f.registry.register({ id: 'tree', resolve: context => ({ providers: [{ key: 'tree',
      definition: { id: 'tree', title: 'Source', items: context.detail ? [{ id: 'folder', title: 'Folder', kind: 'page', children: [] }] : [] }, execute: vi.fn(),
    }] }) })
    const root = results(f.render()); f.commit()
    const provider = root.providers[0]!
    root.onPage(provider, [], 'Source')
    const parent = f.render(); f.commit()
    ;(input(parent).onValueChange as (value: string) => void)('parent')
    results(f.render()).onPage(provider, ['folder'], 'Folder')
    expect(f.render().props.title).toBe('Folder')
    f.props.context = { ...f.props.context, detail: false }
    f.render(); f.commit()
    const restored = f.render()
    expect(restored.props.title).toBe('Source')
    expect(results(restored).path).toEqual([])
    expect(input(restored).value).toBe('parent')
  })
  it('不同工作台注册相同模块仍隔离 Provider 缓存和旧回调', async () => {
    const f = fixture()
    f.registry.register(module('demo'))
    const previous = results(f.render()); f.commit()
    const oldProvider = previous.providers[0]!
    previous.cache!.set(JSON.stringify([oldProvider.key, 'query']), { result: { items: [] } })
    const replacement = createPaletteRegistry<Context>()
    replacement.register(module('demo'))
    f.props.registry = replacement
    const next = results(f.render()); f.commit()
    expect(next.providers[0]!.key).not.toBe(oldProvider.key)
    expect(next.cache!.size).toBe(0)
    await oldProvider.execute({ id: 'run', title: 'Run', path: ['run'], kind: 'action' })
    previous.onPage(oldProvider, [], 'Old workspace')
    expect(f.props.context.execute).not.toHaveBeenCalled()
    expect(f.render().props.title).toBe('命令面板')
  })
  it('模块的异步执行失败交给宿主错误处理，不制造未处理的 Promise 拒绝', async () => {
    const f = fixture()
    f.registry.register(module('demo'))
    const failure = new Error('demo failed')
    const rejected = Promise.reject(failure)
    void rejected.catch(() => {})
    f.props.context.execute.mockReturnValue(rejected)
    select(command(f.render(), 'run'))
    await Promise.resolve()
    expect(f.props.onError).toHaveBeenCalledWith(failure)
  })
  it('未登记的初始页面安全回到根级，而不是显示空面板', () => {
    const f = fixture()
    const tree = CommandPalette({ ...f.props, initialPage: { moduleId: 'missing', pageId: 'list' } })
    expect(tree.props.title).toBe('命令面板')
  })
})
