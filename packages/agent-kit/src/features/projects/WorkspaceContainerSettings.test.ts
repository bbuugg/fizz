/** 防回归：容器操作与移除工作区一致，按钮原位二次确认；取消确认不丢表单，异步操作不重复提交。 */
import { Children, isValidElement, type ReactElement, type ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Button } from '@fizz/ui/button'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import type { AgentWorkspace } from '@fizz/workspace/workspace-types'
import { WorkspaceContainerSettings } from './WorkspaceContainerSettings'
import { ContainerSettingsForm } from './ContainerSettingsForm'

const hooks = vi.hoisted(() => ({
  values: [] as unknown[], cursor: 0, effects: [] as (() => void)[],
  state: 'stopped', available: true,
}))
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useId: () => 'container-action',
  useState: (initial: unknown) => {
    const index = hooks.cursor++
    if (!(index in hooks.values)) hooks.values[index] = initial
    return [hooks.values[index], (next: unknown) => { hooks.values[index] = next }]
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
}))
vi.mock('@fizz/agent-kit/shared/lib/language', () => ({ useT: () => (text: string) => text }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@fizz/agent-kit/shared/lib/state-ws', () => ({
  useStateValue: () => ({ available: hooks.available, projects: [{ workspaceId: 'project', state: hooks.state }] }),
}))

type Element = ReactElement<Record<string, unknown>>
function elements(node: ReactNode): Element[] {
  return Children.toArray(node).flatMap((child) => !isValidElement<Record<string, unknown>>(child)
    ? [] : [child, ...elements(child.props.children as ReactNode)])
}
function fixture() {
  const start = vi.fn(async () => ({ snapshot: { projects: [] } }))
  const stop = vi.fn(async () => ({ snapshot: { projects: [] } }))
  const restart = vi.fn(async () => ({ snapshot: { projects: [] } }))
  const app = { api: { startContainerProject: start, stopContainerProject: stop, rebuildContainerProject: restart } } as unknown as AgentApp
  let active = true
  function tree() {
    const render = () => {
      hooks.cursor = 0
      return WorkspaceContainerSettings({ app, workspace: { id: 'project', name: '项目' } as AgentWorkspace,
        active, onBusyChange: () => {}, })
    }
    const result = render()
    if (!hooks.effects.length) return result
    hooks.effects.splice(0).forEach((effect) => effect())
    return render()
  }
  function button(index: number) { return elements(tree()).filter((element) => element.type === Button)[index]! }
  function click(index: number) { (button(index).props.onClick as () => void)() }
  const text = (node: ReactNode): string => Children.toArray(node).map((child) => isValidElement<{ children?: ReactNode }>(child)
    ? text(child.props.children) : typeof child === 'string' ? child : '').join('')
  return { tree, button, click, start, stop, restart, text, hide: () => { active = false } }
}

beforeEach(() => {
  hooks.values = []
  hooks.effects = []
  hooks.cursor = 0
  hooks.state = 'stopped'
  hooks.available = true
})

describe('容器按钮原位确认', () => {
  it.each([
    { index: 0, state: 'stopped', label: '确认启动吗？', method: 'start' },
    { index: 1, state: 'running', label: '确认停止吗？', method: 'stop' },
    { index: 2, state: 'running', label: '确认重启吗？', method: 'restart' },
  ] as const)('$method 第一次只确认，第二次才执行', async ({ index, state, label, method }) => {
    hooks.state = state
    const f = fixture()
    f.click(index)
    expect(f[method]).not.toHaveBeenCalled()
    expect(f.text(f.button(index))).toBe(label)
    expect(f.button(index).props.variant).toBe('destructive')
    f.click(index)
    await Promise.resolve()
    expect(f[method]).toHaveBeenCalledExactlyOnceWith('project')
  })

  it.each(['onMouseLeave', 'onBlur'])('%s 撤销确认，下一次点击不能直接执行', (event) => {
    const f = fixture()
    f.click(0)
    ;(f.button(0).props[event] as () => void)()
    expect(f.text(f.button(0))).toBe('启动容器')
    f.click(0)
    expect(f.start).not.toHaveBeenCalled()
    expect(f.button(0).props.onTouchEnd).toBeUndefined()
  })

  it('确认期间不替换按钮、不隐藏或卸载限额表单，并保留操作影响说明', () => {
    hooks.state = 'running'
    const f = fixture()
    f.click(2)
    const nodes = elements(f.tree())
    expect(nodes.filter((element) => element.type === Button)).toHaveLength(3)
    expect(nodes.some((element) => element.type === ContainerSettingsForm)).toBe(true)
    expect(nodes.some((element) => element.props.hidden === true)).toBe(false)
    expect(f.text(f.tree())).toContain('正在跑的会话会中断')
    expect(f.button(2).props['aria-describedby']).toBeTruthy()
  })

  it('切页、容器状态变化和表单忙碌都会撤销确认', () => {
    const f = fixture()
    f.click(0)
    hooks.state = 'error'
    expect(f.text(f.button(0))).toBe('启动容器')
    f.click(0)
    const form = elements(f.tree()).find((element) => element.type === ContainerSettingsForm)!
    ;(form.props.onBusyChange as (busy: boolean) => void)(true)
    expect(f.text(f.button(0))).toBe('启动容器')
    expect(f.button(0).props.disabled).toBe(true)
    ;(form.props.onBusyChange as (busy: boolean) => void)(false)
    f.click(0)
    f.hide()
    expect(f.text(f.button(0))).toBe('启动容器')
  })

  it('异步操作期间同步阻止重复确认提交', async () => {
    const f = fixture()
    let resolve!: (value: { snapshot: { projects: never[] } }) => void
    f.start.mockImplementation(() => new Promise((done) => { resolve = done }))
    f.click(0)
    const confirmed = f.button(0).props.onClick as () => void
    confirmed()
    confirmed()
    expect(f.start).toHaveBeenCalledTimes(1)
    expect(f.button(0).props.disabled).toBe(true)
    resolve({ snapshot: { projects: [] } })
    await Promise.resolve()
    expect(f.text(f.button(0))).toBe('启动容器')
  })

  it('操作失败后重新点击只进入确认，不会直接重试', async () => {
    const f = fixture()
    f.start.mockRejectedValueOnce(new Error('offline'))
    f.click(0)
    f.click(0)
    await Promise.resolve()
    expect(f.text(f.button(0))).toBe('启动容器')
    f.click(0)
    expect(f.start).toHaveBeenCalledTimes(1)
    expect(f.text(f.button(0))).toBe('确认启动吗？')
  })

  it('Docker 不可用时不保留确认或操作按钮', () => {
    const f = fixture()
    f.click(0)
    hooks.available = false
    expect(elements(f.tree()).some((element) => element.type === Button)).toBe(false)
    hooks.available = true
    expect(f.text(f.button(0))).toBe('启动容器')
    expect(f.start).not.toHaveBeenCalled()
  })
})
