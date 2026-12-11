/**
 * 防回归：高度基线由公共 Dialog 的 ref 记录，命令面板不能再为此额外调度一帧重渲染。
 * 清理补丁后仍需保留退场页面 / 搜索词，并在下次打开时复位；只重放 hooks，不渲染 DOM。
 */
import { Children, isValidElement, type ReactElement, type ReactNode } from 'react'
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { CommandInput, CommandItem } from '@fizz/ui/command'
import { CommandPalette } from './CommandPalette'

const hooks = vi.hoisted(() => ({
  cursor: 0,
  values: [] as unknown[],
  effects: [] as Array<() => unknown>,
}))
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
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
  const props = {
    app: { sshHosts: [], scripts: [], conversations: [] },
    open: true,
    onOpenChange: vi.fn(),
    onToggleTheme: vi.fn(),
    shortcuts: [],
    theme: 'dark',
    workspaceAdd: { actions: [] },
    globalPanels: false,
  } as unknown as Parameters<typeof CommandPalette>[0]
  const render = () => {
    hooks.cursor = 0
    hooks.effects = []
    return CommandPalette(props)
  }
  const commit = () => { hooks.effects.forEach((effect) => effect()) }
  return { props, render, commit }
}

beforeEach(() => {
  hooks.values = []
  vi.stubGlobal('requestAnimationFrame', vi.fn())
})
afterEach(() => { vi.unstubAllGlobals() })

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
      Children.toArray(el.props.children as ReactNode).some((child) =>
        isValidElement<{ children?: ReactNode }>(child) && child.props.children === '新建工作区'))!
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
    expect(elements(reopened).find((el) => el.type === CommandItem &&
      (el.props.keywords as string[] | undefined)?.includes('全部'))?.props.value).toBe('搜索会话 ')
    ;(elements(reopened).find((el) => el.type === CommandItem &&
      (el.props.keywords as string[] | undefined)?.includes('新建'))?.props.onSelect as () => void)()
    expect(elements(f.render()).find((el) => el.type === CommandInput)?.props.value).toBe('')
  })

  it('执行命令仍先关闭面板，再执行操作', () => {
    const f = fixture()
    const order: string[] = []
    f.props.onOpenChange = (open) => { if (!open) order.push('close') }
    f.props.onToggleTheme = () => { order.push('theme') }
    const action = elements(f.render()).find((el) => el.type === CommandItem &&
      (el.props.keywords as string[] | undefined)?.includes('theme'))!
    ;(action.props.onSelect as () => void)()
    expect(order).toEqual(['close', 'theme'])
  })
})
