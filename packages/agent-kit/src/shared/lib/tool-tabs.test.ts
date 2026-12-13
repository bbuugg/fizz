/** 防回归：定时任务标签只描述绑定工作区内的会话，不宣传自动创建工作区。 */
import { describe, expect, it, vi } from 'vitest'
import { getToolTab, openTriggersTab, pruneToolTabs } from './tool-tabs'

vi.mock('@fizz/agent-kit/shared/lib/panel-store', () => ({ openTab: vi.fn() }))

describe('定时任务标签', () => {
  it('提示定时会话在绑定的工作区内运行', () => {
    const key = openTriggersTab()
    expect(getToolTab(key)?.title).toBe('定时任务 · 到点在绑定的工作区内自动起一轮会话')
    pruneToolTabs([])
  })
})
