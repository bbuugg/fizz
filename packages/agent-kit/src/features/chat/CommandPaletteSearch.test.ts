/** 防回归：二级会话搜索即时显示当前标题，正文随后补齐；改词、清空与卸载真正取消在飞请求。 */
import { Children, isValidElement, type ReactElement, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
const hooks = vi.hoisted(() => ({ cursor: 0, values: [] as unknown[],
  effects: [] as Array<{ deps?: unknown[]; cleanup?: () => void }>, pending: [] as Array<() => void> }))
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useState: (initial: unknown) => {
    const index = hooks.cursor++
    if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial
    return [hooks.values[index], (next: unknown) => { hooks.values[index] = typeof next === 'function' ? next(hooks.values[index]) : next }]
  },
  useEffect: (effect: () => (() => void) | void, deps?: unknown[]) => {
    const index = hooks.cursor++, old = hooks.effects[index]
    if (!old || !deps || deps.some((value, i) => !Object.is(value, old.deps?.[i]))) {
      hooks.pending.push(() => { old?.cleanup?.(); hooks.effects[index] = { deps, cleanup: effect() || undefined } })
    }
  },
}))
vi.mock('@fizz/agent-kit/shared/lib/language', () => ({ useT: () => (text: string) => text }))
import { CommandPaletteSearch } from './CommandPaletteSearch'
import { WorkspaceBadge } from './WorkspaceBadge'
import { Archive, MessageSquare } from 'lucide-react'
import { CommandList } from '@fizz/ui/command'
import type { AgentApi } from '@fizz/agent-client/api'
import type { ConversationSearchHit, ConversationSummary } from '@fizz/contracts/agent-api'
function text(node: ReactNode): string {
  return Children.toArray(node).map(child => isValidElement<{ children?: ReactNode }>(child) ? text(child.props.children) : String(child)).join(' ')
}
const title = (id: string, name: string): ConversationSummary => ({ id, title: name, workspaceId: 'w', messageCount: 1, createdAt: 1, updatedAt: 1 }) as ConversationSummary
const body: ConversationSearchHit = { conversationId: 'body', title: 'unrelated', workspaceId: 'w', messageCount: 1, updatedAt: 1,
  where: 'message', messageId: 'm', role: 'user', snippet: 'needle in body' }
function fixture() {
  const search = vi.fn<AgentApi['searchConversations']>()
  const lifetime = new AbortController()
  const props = { active: true, lifetime: lifetime.signal, api: { searchConversations: search } as unknown as AgentApi, keyword: 'needle',
    conversations: [title('title', 'needle title'), title('next', 'next title')], workspaces: [] as Parameters<typeof CommandPaletteSearch>[0]['workspaces'], onKeywordChange: vi.fn(), onBack: vi.fn(), onOpenHit: vi.fn() }
  const render = () => { hooks.cursor = 0; hooks.pending = []; return CommandPaletteSearch(props) as ReactElement }
  const commit = () => hooks.pending.forEach(effect => effect())
  return { props, lifetime, search, render, commit }
}
beforeEach(() => { hooks.values = []; hooks.effects = []; vi.useFakeTimers() })
afterEach(() => { hooks.effects.forEach(effect => effect?.cleanup?.()); vi.clearAllTimers(); vi.useRealTimers() })
function nodes(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  return Children.toArray(node).flatMap(child => isValidElement<Record<string, unknown>>(child) ? [child, ...nodes(child.props.children as ReactNode)] : [])
}
describe('progressive conversation search page', () => {
  it('归档与未归档会话均复用工作区图标，缺失工作区回退会话图标，归档只保留文字', () => {
    const f = fixture()
    f.props.conversations = [title('active', 'needle active'), { ...title('archived', 'needle archived'), archivedAt: 2 }, { ...title('missing', 'needle missing'), workspaceId: 'missing', archivedAt: 2 }]
    f.props.workspaces = [{ id: 'w', name: 'Project', iconData: 'data:image/png;base64,icon' }] as typeof f.props.workspaces
    const root = f.render()
    const elements = nodes(root)
    expect(elements.filter(el => el.type === WorkspaceBadge).map(el => [el.props.name, el.props.iconData])).toEqual([
      ['Project', 'data:image/png;base64,icon'], ['Project', 'data:image/png;base64,icon'],
    ])
    expect(elements.filter(el => el.type === MessageSquare)).toHaveLength(1)
    expect(elements.filter(el => el.type === Archive)).toHaveLength(0)
    expect(text(root).match(/已归档/g)).toHaveLength(2)
  })
  it('专用搜索页把宿主滚动引用接到真实列表，换词不靠重挂列表丢失导航现场', () => {
    const f = fixture()
    const listRef = { current: null }
    const props = { ...f.props, listRef }
    const render = () => { hooks.cursor = 0; hooks.pending = []; return CommandPaletteSearch(props) }
    const first = nodes(render()).find(el => el.type === CommandList)!
    expect(first.props.ref).toBe(listRef)
    props.keyword = 'next'
    const next = nodes(render()).find(el => el.type === CommandList)!
    expect(next.key).toBe(first.key)
  })
  it('防抖前已有标题，正文结果到达后补齐', async () => {
    const f = fixture()
    f.search.mockResolvedValue([body])
    expect(text(f.render())).toContain('needle title')
    f.commit()
    expect(f.search).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(250)
    const output = text(f.render())
    expect(output).toContain('needle title')
    expect(output).toContain('needle in body')
    expect(f.search).toHaveBeenCalledWith('needle', 20, expect.any(AbortSignal))
  })
  it('改词立即换标题并取消旧扫描，迟到正文不能串进新查询', async () => {
    const f = fixture()
    let complete!: (hits: ConversationSearchHit[]) => void
    const pending = new Promise<ConversationSearchHit[]>(resolve => { complete = resolve })
    f.search.mockReturnValueOnce(pending).mockResolvedValueOnce([])
    f.render(); f.commit(); await vi.advanceTimersByTimeAsync(250)
    const oldSignal = f.search.mock.calls[0]![2]!
    f.props.keyword = 'next'
    const next = text(f.render()); f.commit()
    expect(next).toContain('next title')
    expect(next).not.toContain('needle title')
    expect(oldSignal.aborted).toBe(true)
    complete([body])
    await vi.advanceTimersByTimeAsync(250)
    expect(text(f.render())).not.toContain('needle in body')
  })
  it('清空停止旧扫描，离开页面也取消新扫描', async () => {
    const f = fixture()
    f.search.mockImplementation(async (_keyword, _limit, signal) => {
      await new Promise<void>(resolve => signal?.addEventListener('abort', () => resolve(), { once: true }))
      return []
    })
    f.render(); f.commit(); await vi.advanceTimersByTimeAsync(250)
    const oldSignal = f.search.mock.calls[0]![2]!
    f.props.keyword = ''
    f.render(); f.commit()
    expect(oldSignal.aborted).toBe(true)
    await vi.advanceTimersByTimeAsync(500)
    expect(f.search).toHaveBeenCalledTimes(1)
    f.props.keyword = 'next'
    f.render(); f.commit(); await vi.advanceTimersByTimeAsync(250)
    hooks.effects.forEach(effect => effect?.cleanup?.())
    expect(f.search.mock.calls[1]![2]!.aborted).toBe(true)
  })
  it('模块注销立即取消搜索，不等下一次页面提交或退场动画', async () => {
    const f = fixture()
    f.search.mockReturnValue(new Promise(() => {}))
    f.render(); f.commit(); await vi.advanceTimersByTimeAsync(250)
    const signal = f.search.mock.calls[0]![2]!
    f.lifetime.abort()
    expect(signal.aborted).toBe(true)
  })
  it('关闭仍挂载的面板也立即取消，不等退出动画卸载', async () => {
    const f = fixture()
    f.search.mockReturnValue(new Promise(() => {}))
    f.render(); f.commit(); await vi.advanceTimersByTimeAsync(250)
    f.props.active = false
    f.render(); f.commit()
    expect(f.search.mock.calls[0]![2]!.aborted).toBe(true)
  })
  it('标题已填满结果上限就不再启动正文扫描', async () => {
    const f = fixture()
    f.props.conversations = Array.from({ length: 20 }, (_, i) => title(`c${i}`, `needle ${i}`))
    expect(text(f.render())).toContain('needle 19')
    f.commit(); await vi.advanceTimersByTimeAsync(500)
    expect(f.search).not.toHaveBeenCalled()
  })
})
