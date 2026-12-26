/**
 * 防回归：「权限」pill 必须**常驻**在输入卡片下方的状态横条里。
 *
 * 用户报的现象：ACP 会话的这颗 pill 不是一直显示 —— 新开一个 ACP 会话时，必须先发出
 * 第一条消息（建出会话）它才出现，第一轮只能在缺省档（每次询问）下跑。
 * 根因是组件只从 `app.conversations` 里找会话，草稿页（还没有会话）直接返回 null，
 * 而同一排的模式 / 思考档都有草稿分支。
 *
 * 口径（本文件钉住）：
 * 1. 已有 ACP 会话：读会话上的 `acpPermissionMode`，改它走 `setAcpPermissionMode`；
 * 2. 草稿页选中 ACP agent：照样渲染，读 `draftAcp.permissionMode`，改它走
 *    `setDraftAcpPermissionMode`（建会话时随创建请求下发）；
 * 3. 内置会话 / 草稿页选的是内置模型：不渲染（那是内置权限 pill 的位置）。
 * 4. ACP 与内置的权限菜单共用紧凑外观：小标题、无选项描述、右缘对齐并向左展开。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { AgentApp as View } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { sessionAcp, type SessionAcpSource } from '@fizz/agent-kit/shared/lib/session-acp'
type AgentApp = View & SessionAcpSource
import { AcpPermissionPill } from './AcpPermissionPill'
import { PermissionPill } from './composer'
import { saveAcpPermissionMode } from '@fizz/agent-kit/shared/lib/permission'

type SelectProps = { value?: string; onValueChange?: (value: string) => void }
type ContentProps = {
  children?: ReactNode
  header?: ReactNode
  align?: string
  side?: string
  sideOffset?: number
  alignItemWithTrigger?: boolean
  className?: string
}
type ItemProps = { value: string; children?: ReactNode; description?: ReactNode }
const mocks = vi.hoisted(() => ({
  select: null as SelectProps | null,
  triggers: [] as Array<Record<string, unknown>>,
  content: null as ContentProps | null,
  items: [] as ItemProps[],
}))

/** 桩掉 Select 家族：静态渲染拿不到 DOM，只能靠记下的 props 断言语义与触发选择 */
vi.mock('@fizz/ui/select', () => ({
  Select: (props: SelectProps & { children?: ReactNode }) => {
    mocks.select = props
    return createElement('div', null, props.children)
  },
  SelectTrigger: (props: Record<string, unknown> & { children?: ReactNode }) => {
    mocks.triggers.push(props)
    return createElement('div', null, props.children)
  },
  SelectContent: (props: ContentProps) => {
    mocks.content = props
    return createElement('div', null, props.header, props.children)
  },
  SelectItem: (props: ItemProps) => {
    mocks.items.push(props)
    return createElement('div', { 'data-value': props.value }, props.children)
  },
}))
vi.mock('@fizz/agent-kit/shared/components/IconTip', () => ({
  IconTip: (props: { children?: ReactNode }) => createElement('span', null, props.children),
}))
vi.mock('@fizz/agent-kit/shared/lib/language', () => ({ useT: () => (text: string) => text }))

const AGENT = 'agent-a'

function app(patch: Partial<AgentApp> = {}) {
  return {
    acpFor(this: AgentApp) { return sessionAcp(this) },
    activeConversationId: 'conv',
    conversations: [
      { id: 'conv', backend: 'acp', configId: AGENT, acpPermissionMode: 'confirm' },
    ],
    chatTarget: null,
    draftAcp: null,
    setAcpPermissionMode: vi.fn(),
    setDraftAcpPermissionMode: vi.fn(),
    ...patch,
  } as unknown as AgentApp
}

/** 草稿页（「开始新对话」）那一份：没有会话，只有选中的目标与探测回来的槽 */
function draftApp(permissionMode: 'confirm' | 'allow' | null) {
  return app({
    activeConversationId: null,
    conversations: [],
    chatTarget: { backend: 'acp', configId: AGENT },
    draftAcp: {
      agentId: AGENT,
      loading: false,
      error: null,
      modes: null,
      thoughtLevel: null,
      options: [],
      optionValues: {},
      mode: null,
      thought: null,
      permissionMode,
    },
  })
}

const render = (state: AgentApp) =>
  renderToStaticMarkup(createElement(AcpPermissionPill, { app: state }))

beforeEach(() => {
  mocks.select = null
  mocks.triggers = []
  mocks.content = null
  mocks.items = []
})
afterEach(() => { vi.unstubAllGlobals() })

describe('工具权限菜单统一外观与弹出方向', () => {
  it.each(['builtin', 'acp'] as const)('%s：小标题、紧凑列表、右缘对齐向左展开', (backend) => {
    const html = backend === 'acp'
      ? render(app())
      : renderToStaticMarkup(createElement(PermissionPill, { value: 'confirm', onChange: vi.fn() }))

    expect(mocks.content).toMatchObject({
      alignItemWithTrigger: false,
      side: 'top',
      align: 'end',
      sideOffset: 6,
      className: 'w-56',
    })
    const header = renderToStaticMarkup(createElement('div', null, mocks.content?.header))
    expect(header).toContain('工具权限')
    expect(header).toContain('text-xs')
    expect(header).toContain('text-muted-foreground')
    expect(mocks.items).toHaveLength(backend === 'acp' ? 2 : 3)
    expect(mocks.items.every((item) => item.description === undefined)).toBe(true)
    expect(html).toContain('flex items-center gap-2')
  })

  it('统一外观不改变内置三档的值与禁用态', () => {
    const onChange = vi.fn()
    renderToStaticMarkup(createElement(PermissionPill, { value: 'readonly', onChange, disabled: true }))

    expect(mocks.select).toMatchObject({ value: 'readonly', disabled: true })
    expect(mocks.items.map((item) => item.value)).toEqual(['confirm', 'readonly', 'full'])
    mocks.select?.onValueChange?.('full')
    expect(onChange).toHaveBeenCalledWith('full')
  })
})

describe('ACP 权限 pill：会话与草稿都常驻', () => {
  it('尚未探测的新草稿显示已记住的权限，但旧会话和已选询问的草稿不跟着变', () => {
    // 防回归：首帧还没有 draftAcp 时，显示的档位也必须和创建请求沿用的偏好一致。
    const values = new Map<string, string>()
    vi.stubGlobal('window', { localStorage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => void values.set(key, value),
    } })
    saveAcpPermissionMode(AGENT, 'allow')

    render(app({ activeConversationId: null, conversations: [], chatTarget: { backend: 'acp', configId: AGENT } }))
    expect(mocks.select?.value).toBe('allow')
    render(draftApp(null))
    expect(mocks.select?.value).toBe('confirm')
    render(app())
    expect(mocks.select?.value).toBe('confirm')
  })

  it('已有 ACP 会话：读会话上的档，改动写会话', () => {
    const state = app()

    render(state)
    expect(mocks.select?.value).toBe('confirm')

    mocks.select?.onValueChange?.('allow')
    expect(state.setAcpPermissionMode).toHaveBeenCalledWith('allow')
    expect(state.setDraftAcpPermissionMode).not.toHaveBeenCalled()
  })

  it('草稿页选中 ACP agent：不发消息也能看到并选择，改动只记草稿', () => {
    const state = draftApp('allow')

    const html = render(state)
    // 两档档名都在：pill 是完整渲染出来的，不是空壳
    expect(html).toContain('每次询问')
    expect(html).toContain('自动放行本次')
    expect(mocks.select?.value).toBe('allow')

    mocks.select?.onValueChange?.('confirm')
    expect(state.setDraftAcpPermissionMode).toHaveBeenCalledWith('confirm')
    // 还没有会话，不能向后端发请求（setAcpPermissionMode 内部才有 conversationId）
    expect(state.setAcpPermissionMode).not.toHaveBeenCalled()
  })

  it('草稿页选的是内置模型：不渲染（位置留给内置权限 pill）', () => {
    const state = app({
      activeConversationId: null,
      conversations: [],
      chatTarget: { backend: 'builtin', configId: 'cfg-a' },
    })

    expect(render(state)).toBe('')
  })

  it('内置会话：不渲染', () => {
    const state = app({
      conversations: [
        {
          id: 'conv',
          backend: 'builtin',
          configId: 'cfg-a',
          workspaceId: 'ws',
          title: '会话',
          messageCount: 0,
          createdAt: 1,
          updatedAt: 1,
        },
      ],
    })

    expect(render(state)).toBe('')
  })
})
