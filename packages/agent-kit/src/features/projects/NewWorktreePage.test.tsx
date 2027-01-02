/**
 * 防回归：新建工作区不再单独配置项目名，提交必须沿用当前项目名，标识 / 分支仍独立。
 * 只在 node 中检查 JSX 与提交参数，不运行 DOM、服务端或真实 git。
 */
import { Children, isValidElement, type ReactElement, type ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Button } from '@fizz/ui/button'
import { Input } from '@fizz/ui/input'
import { Select } from '@fizz/ui/select'
import type { AgentWorkspace } from '@fizz/workspace/workspace-types'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { NewWorktreePage } from './NewWorktreePage'

const hooks = vi.hoisted(() => ({ values: [] as unknown[], cursor: 0 }))
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useState: (initial: unknown) => {
    const index = hooks.cursor++
    if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial
    return [hooks.values[index], (next: unknown) => {
      hooks.values[index] = typeof next === 'function' ? next(hooks.values[index]) : next
    }]
  },
  // 分支列表加载不属于本组回归；不运行副作用，不模拟浏览器生命周期。
  useEffect: () => {},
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
function find(node: ReactNode, predicate: (element: Element) => boolean): Element {
  const found = elements(node).find(predicate)
  if (!found) throw new Error('Expected JSX element')
  return found
}

const workspace = { id: 'project-a', name: '当前项目', path: '/repo/a' } as AgentWorkspace
function fixture(target: AgentWorkspace | null = workspace) {
  const created = { ...workspace, id: 'worktree-a', isWorktree: true, parentWorkspaceId: target?.id }
  const createWorktree = vi.fn(async () => created)
  const onCreated = vi.fn()
  const props = { app: { createWorktree, error: null } as unknown as AgentApp, workspace: target, onCreated }
  const tree = () => { hooks.cursor = 0; return NewWorktreePage(props) }
  const changeIdentifier = (value: string) => {
    const input = find(tree(), (element) => element.type === Input && element.props.id === 'new-worktree-id')
    ;(input.props.onChange as (event: { target: { value: string } }) => void)({ target: { value } })
  }
  const submit = () => {
    ;(find(tree(), (element) => element.type === Button).props.onClick as () => void)()
  }
  return { props, tree, changeIdentifier, submit, createWorktree, onCreated, created }
}

beforeEach(() => { hooks.values = []; hooks.cursor = 0 })

describe('新建工作区沿用项目名', () => {
  it('只配置工作区标识和基线分支，不再出现项目名输入与旧占位提示', () => {
    const f = fixture()
    const all = elements(f.tree())
    expect(all.filter((element) => element.type === Input).map((element) => element.props.id)).toEqual(['new-worktree-id'])
    expect(all.some((element) => element.type === Select)).toBe(true)
    expect(all.some((element) => element.props.placeholder === '留空 = 用标识作为项目名')).toBe(false)
    expect(all[0].props.description).toBe('在 当前项目 下新建工作树，沿用当前项目名。')
  })

  it('创建时显式传入当前项目名，而不是让服务端退回工作区标识', async () => {
    const f = fixture()
    f.changeIdentifier(' feature-login ')
    f.submit()
    await vi.waitFor(() => expect(f.onCreated).toHaveBeenCalledExactlyOnceWith(f.created))
    expect(f.createWorktree).toHaveBeenCalledExactlyOnceWith('project-a', {
      identifier: 'feature-login', name: '当前项目',
    })
  })

  it('基线分支独立提交，不拼进项目名', async () => {
    const f = fixture()
    f.changeIdentifier('fix-login')
    const select = find(f.tree(), (element) => element.type === Select)
    ;(select.props.onValueChange as (value: string) => void)('release/stable')
    f.submit()
    await vi.waitFor(() => expect(f.createWorktree).toHaveBeenCalledExactlyOnceWith('project-a', {
      identifier: 'fix-login', name: '当前项目', baseBranch: 'release/stable',
    }))
  })

  it('从已有 worktree 创建另一个工作区，也沿用当前项目名', async () => {
    const f = fixture({ ...workspace, id: 'existing-worktree', isWorktree: true, parentWorkspaceId: 'project-a' })
    f.changeIdentifier('another-branch')
    f.submit()
    await vi.waitFor(() => expect(f.createWorktree).toHaveBeenCalledExactlyOnceWith('existing-worktree', {
      identifier: 'another-branch', name: '当前项目',
    }))
  })

  it('编辑标识后当前项目改名，提交取最新名称且不丢标识草稿', async () => {
    const f = fixture()
    f.changeIdentifier('feature-login')
    f.props.workspace = { ...workspace, name: '项目新名称' }
    f.submit()
    await vi.waitFor(() => expect(f.createWorktree).toHaveBeenCalledExactlyOnceWith('project-a', {
      identifier: 'feature-login', name: '项目新名称',
    }))
  })

  it('未选项目或标识非法时不创建', () => {
    const f = fixture(null)
    f.changeIdentifier('feature-login')
    f.submit()
    expect(f.createWorktree).not.toHaveBeenCalled()
    f.props.workspace = workspace
    f.changeIdentifier('../other')
    f.submit()
    expect(f.createWorktree).not.toHaveBeenCalled()
  })
})
