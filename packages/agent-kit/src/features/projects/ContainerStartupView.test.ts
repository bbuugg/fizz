/** 防回归：容器型草稿只有 running 才能挂载输入页，未知 / 停止 / 启动 / 失败一律先显示启动页。 */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ContainerProjectsSnapshot, ContainerProjectState } from '@fizz/workspace/container-types'

const mocks = vi.hoisted(() => ({
  conversationId: null as string | null | undefined,
  draftWorkspaceId: 'container-project' as string | null,
  snapshot: undefined as ContainerProjectsSnapshot | undefined,
}))
vi.mock('@fizz/agent-kit/shared/lib/state-ws', () => ({ useStateSnapshot: () => mocks.snapshot }))
vi.mock('@fizz/agent-kit/features/chat/conversation-tabs', () => ({ useTabConversation: () => mocks.conversationId }))
vi.mock('@fizz/agent-kit/shared/lib/stores/agent-store', () => ({
  useAgentStore: (select: (state: unknown) => unknown) => select({
    sessionIdsByTab: { 'chat:1': 'session' }, localSessions: { session: { workspaceId: mocks.draftWorkspaceId } },
  }),
}))
vi.mock('@fizz/agent-kit/shared/hooks/use-app-context', () => ({
  useAppContext: () => ({ app: {
    activeWorkspaceId: 'other-project',
    workspaces: [
      { id: 'container-project', name: '容器项目', container: { slug: 'demo', image: 'node' } },
      { id: 'other-project', name: '普通项目' },
    ],
    conversations: [{ id: 'existing', workspaceId: 'other-project' }],
  } }),
}))

import { ContainerTabGate } from './ContainerStartupView'

function render() {
  return renderToStaticMarkup(createElement(ContainerTabGate, { tabKey: 'chat:1',
    children: createElement('textarea', { 'data-testid': 'composer' }),
  }))
}

beforeEach(() => {
  mocks.conversationId = null
  mocks.draftWorkspaceId = 'container-project'
  mocks.snapshot = undefined
})

describe('新会话容器门', () => {
  it('快照未到不渲染输入页，也不误报 Docker 不可用', () => {
    const html = render()
    expect(html).not.toContain('data-testid="composer"')
    expect(html).toContain('正在读取容器状态')
    expect(html).not.toContain('请先启动 Docker')
  })

  it.each(['stopped', 'starting', 'stopping', 'error'] as ContainerProjectState['state'][])(
    '%s 时只显示启动页，不挂载输入框', (state) => {
      mocks.snapshot = { available: true, projects: [
        { workspaceId: 'container-project', state } as ContainerProjectState,
      ] }
      const html = render()
      expect(html).toContain('容器项目')
      expect(html).not.toContain('data-testid="composer"')
    },
  )

  it('只有 running 才显示输入页，仍按草稿项目而非全局焦点判定', () => {
    mocks.snapshot = { available: true, projects: [
      { workspaceId: 'container-project', state: 'running' } as ContainerProjectState,
    ] }
    expect(render()).toContain('data-testid="composer"')
  })

  it('快照缺少本项目时也不能显示输入页', () => {
    mocks.snapshot = { available: true, projects: [] }
    expect(render()).not.toContain('data-testid="composer"')
  })

  it('Docker 不可用时显示启动页的重试入口，不显示输入框', () => {
    mocks.snapshot = { available: false, projects: [] }
    const html = render()
    expect(html).not.toContain('data-testid="composer"')
    expect(html).toContain('请先启动 Docker')
    expect(html).toContain('重试')
  })

  it('普通项目和未选项目的草稿保持输入页', () => {
    mocks.draftWorkspaceId = 'other-project'
    expect(render()).toContain('data-testid="composer"')
    mocks.draftWorkspaceId = null
    expect(render()).toContain('data-testid="composer"')
  })

  it('已建会话继续按会话所属项目判定，不读残留草稿', () => {
    mocks.conversationId = 'existing'
    expect(render()).toContain('data-testid="composer"')
  })

  it('非会话标签即便存在同名草稿也不受容器状态影响', () => {
    mocks.conversationId = undefined
    expect(render()).toContain('data-testid="composer"')
  })
})
