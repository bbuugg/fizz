/** 防回归：定时任务标签只描述绑定工作区内的会话，不宣传自动创建工作区。 */
import { describe, expect, it, vi } from 'vitest'
import { getToolTab, openHostTab, openTriggersTab, pruneToolTabs } from './tool-tabs'
import type { SshHostConfig } from '@fizz/contracts/types'

vi.mock('@fizz/agent-kit/shared/lib/panel-store', () => ({ openTab: vi.fn(), ensureTab: vi.fn() }))

it('同主机新连接互相独立，重复接入聚焦原标签，恢复不重放脚本', () => {
  const host = { id: 'h', name: 'test', host: 'localhost', username: 'user', port: 22 } as SshHostConfig
  const first = openHostTab(host, { scriptInput: 'first' })
  const second = openHostTab(host)
  const resumeId = getToolTab(first)!.sshTerminalId!
  expect(getToolTab(second)?.sshTerminalId).not.toBe(resumeId)
  expect(openHostTab(host, { resumeId })).toBe(first)
  pruneToolTabs([])
  const restored = openHostTab(host, { resumeId, background: true, scriptInput: 'again' })
  expect(getToolTab(restored)?.scriptInput).toBeUndefined()
  expect(getToolTab(restored)?.resume).toBe(true)
  pruneToolTabs([])
})

describe('定时任务标签', () => {
  it('提示定时会话在绑定的工作区内运行', () => {
    const key = openTriggersTab()
    expect(getToolTab(key)?.title).toBe('定时任务 · 到点在绑定的工作区内自动起一轮会话')
    pruneToolTabs([])
  })
})
