/**
 * 防回归：新建工作区入口归管理页，表单只在弹窗打开时挂载；创建中的关闭锁与成功落点不能丢。
 * 在 node 中检查 JSX 和回调，不启动 DOM、真实 git 或运行时 UI。
 */
import { Children, isValidElement, type ReactElement, type ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Button } from '@fizz/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@fizz/ui/dialog'
import type { AgentWorkspace } from '@fizz/workspace/workspace-types'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { NewWorktreeDialog } from './NewWorktreeDialog'
import { NewWorktreePage } from './NewWorktreePage'
import { ManageWorktreesPage } from './ManageWorktreesPage'

const hooks = vi.hoisted(() => ({ values: [] as unknown[], cursor: 0, effects: [] as (() => void)[] }))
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
    if (!(index in hooks.values)) hooks.values[index] = { current }
    return hooks.values[index]
  },
  useEffect: (effect: () => void, deps: unknown[]) => {
    const index = hooks.cursor++
    const previous = hooks.values[index] as unknown[] | undefined
    if (!previous || deps.some((dep, i) => !Object.is(dep, previous[i]))) hooks.effects.push(effect)
    hooks.values[index] = deps
  },
  useLayoutEffect: () => {},
}))
vi.mock('@fizz/agent-kit/shared/lib/language', () => ({
  useT: () => (text: string, vars?: Record<string, unknown>) =>
    text.replace(/\{(\w+)\}/g, (_, key: string) => String(vars?.[key] ?? `{${key}}`)),
}))

type Element = ReactElement<Record<string, unknown>>
function elements(node: ReactNode): Element[] {
  return Children.toArray(node).flatMap((child) => !isValidElement<Record<string, unknown>>(child)
    ? [] : [child, ...elements(child.props.children as ReactNode), ...elements(child.props.actions as ReactNode)])
}
function find(node: ReactNode, type: unknown): Element {
  const found = elements(node).find((element) => element.type === type)
  if (!found) throw new Error('Expected JSX element')
  return found
}

const workspace = { id: 'project-a', name: '当前项目', path: '/repo/a' } as AgentWorkspace
const app = { error: null } as AgentApp
function fixture() {
  const props = { app, workspace: workspace as AgentWorkspace | null, disabled: false, onCreated: vi.fn(), onBusyChange: vi.fn() }
  const tree = () => {
    hooks.cursor = 0
    const node = NewWorktreeDialog(props)
    hooks.effects.splice(0).forEach((effect) => effect())
    return node
  }
  const changeOpen = (value: boolean) => {
    ;(find(tree(), Dialog).props.onOpenChange as (open: boolean) => void)(value)
  }
  const setBusy = (value: boolean) => {
    ;(find(tree(), NewWorktreePage).props.onBusyChange as (busy: boolean) => void)(value)
  }
  return { props, tree, changeOpen, setBusy }
}

beforeEach(() => { hooks.values = []; hooks.cursor = 0; hooks.effects = []; vi.clearAllMocks() })

describe('管理页新建工作区弹窗', () => {
  it('关闭时只有可访问的触发按钮，不挂载表单或读取分支', () => {
    const f = fixture()
    const tree = f.tree()
    expect(find(tree, Dialog).props.open).toBe(false)
    const trigger = find(tree, DialogTrigger)
    expect(trigger.props.asChild).toBe(true)
    const button = find(trigger.props.children as ReactNode, Button)
    expect(button.props.type).toBe('button')
    expect(button.props.disabled).toBe(false)
    expect(Children.toArray(button.props.children as ReactNode)).toContain('新建工作区')
    expect(elements(tree).some((element) => element.type === NewWorktreePage)).toBe(false)
  })

  it('打开后复用现有表单，标题描述齐全，使用标准表单宽度', () => {
    const f = fixture()
    f.changeOpen(true)
    const tree = f.tree()
    expect(find(tree, Dialog).props.open).toBe(true)
    expect(find(tree, DialogTitle).props.children).toBe('新建工作区')
    expect(find(tree, DialogDescription).props.children).toBe('当前项目')
    expect(find(tree, DialogContent).props.className).toContain('sm:max-w-md')
    expect(find(tree, NewWorktreePage).props).toMatchObject({ app, workspace })
    expect(f.props.onCreated).not.toHaveBeenCalled()
  })

  it('取消只关闭新建弹窗并卸载表单，再次打开重新挂载', () => {
    const f = fixture()
    f.changeOpen(true)
    f.changeOpen(false)
    expect(find(f.tree(), Dialog).props.open).toBe(false)
    expect(elements(f.tree()).some((element) => element.type === NewWorktreePage)).toBe(false)
    expect(f.props.onCreated).not.toHaveBeenCalled()
    f.changeOpen(true)
    expect(find(f.tree(), NewWorktreePage).props.workspace).toBe(workspace)
  })

  it('创建期间不接受关闭请求，隐藏关闭按钮并上报管理页忙碌；失败解锁后可关闭', () => {
    const f = fixture()
    f.changeOpen(true)
    f.setBusy(true)
    expect(find(f.tree(), DialogContent).props.showCloseButton).toBe(false)
    expect(f.props.onBusyChange).toHaveBeenLastCalledWith(true)
    f.changeOpen(false)
    expect(find(f.tree(), Dialog).props.open).toBe(true)
    f.setBusy(false)
    expect(find(f.tree(), DialogContent).props.showCloseButton).toBe(true)
    expect(f.props.onBusyChange).toHaveBeenLastCalledWith(false)
    f.changeOpen(false)
    expect(find(f.tree(), Dialog).props.open).toBe(false)
  })

  it('创建成功时关闭弹窗，并沿用新工作区的成功回调', () => {
    const f = fixture()
    const created = { ...workspace, id: 'worktree-a', isWorktree: true }
    f.changeOpen(true)
    f.setBusy(true)
    const form = find(f.tree(), NewWorktreePage)
    ;(form.props.onCreated as (target: AgentWorkspace) => void)(created)
    expect(find(f.tree(), Dialog).props.open).toBe(false)
    expect(f.props.onCreated).toHaveBeenCalledExactlyOnceWith(created)
    // 表单卸载会清理 WorkspaceSettingsPage 的忙碌回调，父级随后才能完成成功导航。
    ;(form.props.onBusyChange as (busy: boolean) => void)(false)
    f.tree()
    expect(f.props.onBusyChange).toHaveBeenLastCalledWith(false)
  })

  it.each(['disabled', 'no-workspace'])('%s 时不能打开弹窗', (reason) => {
    const f = fixture()
    if (reason === 'disabled') f.props.disabled = true
    else f.props.workspace = null
    expect(find(find(f.tree(), DialogTrigger).props.children as ReactNode, Button).props.disabled).toBe(true)
    f.changeOpen(true)
    expect(find(f.tree(), Dialog).props.open).toBe(false)
  })

  it('入口放在管理清单的工具区，新建与导入共用原来的成功落点和忙碌锁', () => {
    const onLoaded = vi.fn()
    const tree = () => {
      hooks.cursor = 0
      const node = ManageWorktreesPage({ app, workspace, onLoaded })
      // 不执行管理页扫描；这里只验证组件连接与事件，不模拟网络或 DOM。
      hooks.effects = []
      return node
    }
    const entry = find(tree(), NewWorktreeDialog)
    expect(entry.props.onCreated).toBe(onLoaded)
    expect(entry.props.workspace).toBe(workspace)
    expect(entry.props.disabled).toBe(false)
    ;(entry.props.onBusyChange as (busy: boolean) => void)(true)
    expect(tree()).toMatchObject({ props: { busy: true } })
    expect(find(tree(), NewWorktreeDialog).props.disabled).toBe(true)
    expect(elements(tree()).filter((element) => element.type === Button).every((button) => button.props.disabled)).toBe(true)
    ;(entry.props.onBusyChange as (busy: boolean) => void)(false)
    expect(tree()).toMatchObject({ props: { busy: false } })
  })
})
