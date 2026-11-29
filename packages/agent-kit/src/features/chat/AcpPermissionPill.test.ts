/**
 * 防回归：「权限答复」pill 必须**常驻**在输入卡片下方的状态横条里。
 *
 * 用户报的现象：ACP 会话的这颗 pill 不是一直显示 —— 新开一个 ACP 会话时，必须先发出
 * 第一条消息（建出会话）它才出现，第一轮只能在缺省档（逐次询问）下跑。
 * 根因是组件只从 `app.conversations` 里找会话，草稿页（还没有会话）直接返回 null，
 * 而同一排的模式 / 思考档都有草稿分支。
 *
 * 口径（本文件钉住）：
 * 1. 已有 ACP 会话：读会话上的 `acpPermissionMode`，改它走 `setAcpPermissionMode`；
 * 2. 草稿页选中 ACP agent：照样渲染，读 `draftAcp.permissionMode`，改它走
 *    `setDraftAcpPermissionMode`（建会话时随创建请求下发）；
 * 3. 内置会话 / 草稿页选的是内置模型：不渲染（那是内置权限 pill 的位置）。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { AcpPermissionPill } from './AcpPermissionPill'

type SelectProps = { value?: string; onValueChange?: (value: string) => void }
const mocks = vi.hoisted(() => ({
  select: null as SelectProps | null,
  triggers: [] as Array<Record<string, unknown>>,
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
  SelectContent: (props: { children?: ReactNode }) => createElement('div', null, props.children),
  SelectItem: (props: { value: string; children?: ReactNode }) =>
    createElement('div', { 'data-value': props.value }, props.children),
}))
vi.mock('@fizz/agent-kit/shared/components/IconTip', () => ({
  IconTip: (props: { children?: ReactNode }) => createElement('span', null, props.children),
}))
vi.mock('@fizz/agent-kit/shared/lib/language', () => ({ useT: () => (text: string) => text }))

const AGENT = 'agent-a'

function app(patch: Partial<AgentApp> = {}) {
  return {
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
})

describe('ACP 权限答复：会话与草稿都常驻', () => {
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
    // 两档文案都在：pill 是完整渲染出来的，不是空壳
    expect(html).toContain('确认（逐次询问）')
    expect(html).toContain('完全放行（逐次自动允许）')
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
