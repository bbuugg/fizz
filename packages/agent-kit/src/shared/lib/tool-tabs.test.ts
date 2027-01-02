/** 防回归：定时任务标签只描述绑定工作区内的会话，不宣传自动创建工作区。 */
import { describe, expect, it, vi } from 'vitest'
import { getToolTab, openFilesTab, openHostTab, openLocalTerminalTab, openTriggersTab, pruneToolTabs, restoreToolTabs } from './tool-tabs'
import type { SshHostConfig } from '@fizz/workspace/host-types'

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

it('布局恢复只能接回保活终端，脚本启动不叠加自动命令', () => {
  const key = openLocalTerminalTab({ hostId: 'h', cwd: '', shellId: null, autoCommand: 'init', scriptInput: 'run\r' })
  const tab = getToolTab(key)!
  pruneToolTabs([])
  restoreToolTabs([tab, { key: 'host:h#1', kind: 'host', label: 'h', title: 'h', sshHostId: 'h', sshTerminalId: 't' }])
  expect(getToolTab(key)?.resume).toBe(true)
  expect(getToolTab('host:h#1')?.resume).toBe(true)
  expect(getToolTab(key)?.scriptInput).toBeUndefined()
  expect(tab.autoCommand).toBeUndefined()
  pruneToolTabs([])
})

it('恢复工具标签保留原 key 并推进各序列，后续新建不撞 key', () => {
  restoreToolTabs([
    { key: 'local:7', kind: 'local', label: '终端', title: '终端' },
    { key: 'host:h#4', kind: 'host', label: '主机', title: '主机', sshHostId: 'h' },
    { key: 'plugin:3', kind: 'plugin', label: '插件', title: '插件', pluginId: 'p', surfaceId: 's' }
  ])
  expect(getToolTab('local:7')?.kind).toBe('local')
  expect(getToolTab('local:7')?.resume).toBe(true)
  expect(getToolTab('host:h#4')?.resume).toBe(true)
  const nextLocal = openLocalTerminalTab({ cwd: '', shellId: null })
  expect(nextLocal).toBe('local:8')
  const nextHost = openHostTab({ id: 'h', name: 'test', host: 'localhost', username: 'user', port: 22 } as SshHostConfig)
  expect(nextHost).toBe('host:h#5')
  pruneToolTabs(['plugin:3'])
})

describe('定时任务标签', () => {
  it('提示定时会话在绑定的工作区内运行', () => {
    const key = openTriggersTab()
    expect(getToolTab(key)?.title).toBe('定时任务 · 到点在绑定的工作区内自动起一轮会话')
    pruneToolTabs([])
  })
})

describe('文件管理标签的目录请求', () => {
  it('带路径打开递增请求序号并记住目录，不带路径不覆盖已有目录', () => {
    pruneToolTabs([])
    const key = openFilesTab('/data/a')
    expect(getToolTab(key)?.filesPath).toBe('/data/a')
    expect(getToolTab(key)?.filesRequestSeq).toBe(1)
    // 普通入口（不带路径）不该把用户弹回请求过的目录 / 清掉目录
    openFilesTab()
    expect(getToolTab(key)?.filesPath).toBe('/data/a')
    expect(getToolTab(key)?.filesRequestSeq).toBe(1)
    // 同一目录再点一次也得重新触发
    openFilesTab('/data/a')
    expect(getToolTab(key)?.filesRequestSeq).toBe(2)
    openFilesTab('/data/b')
    expect(getToolTab(key)?.filesPath).toBe('/data/b')
    expect(getToolTab(key)?.filesRequestSeq).toBe(3)
    pruneToolTabs([])
  })
})
