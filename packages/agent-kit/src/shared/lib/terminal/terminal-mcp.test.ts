/** 防回归：终端助手只能向请求绑定的可见 xterm 写入，并串行处理同一终端的调用。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const registry = vi.hoisted(() => ({
  liveTerminal: vi.fn(),
  listTerminalSummaries: vi.fn()
}))

vi.mock('@fizz/agent-kit/shared/lib/terminal/terminal-registry', () => registry)

import { callTerminalTool, listTerminalToolSpecs, translateKeys } from './terminal-mcp'

describe('terminal assistant xterm tools', () => {
  const terminalA = {
    tabKey: 'tab-a', title: 'A', kind: 'ssh' as const,
    read: vi.fn(() => '\u001b[32mready\u001b[0m\n'),
    write: vi.fn(), focus: vi.fn(), isAlive: vi.fn(() => true)
  }
  const terminalB = {
    tabKey: 'tab-b', title: 'B', kind: 'local' as const,
    read: vi.fn(() => 'other'),
    write: vi.fn(), focus: vi.fn(), isAlive: vi.fn(() => true)
  }

  beforeEach(() => {
    vi.clearAllMocks()
    registry.liveTerminal.mockImplementation((key: string) =>
      key === 'tab-a' ? terminalA : key === 'tab-b' ? terminalB : null
    )
    registry.listTerminalSummaries.mockReturnValue([
      { tabKey: 'tab-a', title: 'A', kind: 'ssh' },
      { tabKey: 'tab-b', title: 'B', kind: 'local' }
    ])
  })

  it('只为已存活的绑定标签声明工具', () => {
    expect(listTerminalToolSpecs('tab-a').map(({ name }) => name)).toEqual([
      'list_terminal_sessions', 'read_terminal_output', 'run_in_terminal', 'send_keys'
    ])
    expect(listTerminalToolSpecs('missing')).toEqual([])
  })

  it('读取绑定 xterm 的输出并剥除 ANSI 控制序列', async () => {
    await expect(callTerminalTool('read_terminal_output', {}, 'tab-a')).resolves.toBe('ready')
    expect(terminalA.read).toHaveBeenCalled()
    expect(terminalB.read).not.toHaveBeenCalled()
  })

  it('向绑定 xterm 发送按键，不因其它终端被聚焦而改目标', async () => {
    await callTerminalTool('send_keys', { keys: 'C-c' }, 'tab-a')
    expect(terminalA.write).toHaveBeenCalledWith('\u0003')
    expect(terminalB.write).not.toHaveBeenCalled()
  })

  it('串行化同一 xterm 的并发按键调用，并转换 Enter / Ctrl-C', async () => {
    await Promise.all([
      callTerminalTool('send_keys', { keys: 'C-c' }, 'tab-a'),
      callTerminalTool('send_keys', { keys: 'Enter' }, 'tab-a')
    ])
    expect(terminalA.write.mock.calls.map(([value]) => value)).toEqual(['\u0003', '\r'])
    expect(translateKeys('C-d Escape')).toBe('\u0004 \u001b')
  })

  it('多行命令按 PowerShell 兼容的裸回车顺序写入绑定终端', async () => {
    await callTerminalTool('run_in_terminal', { command: 'echo first\necho second', waitMs: 0 }, 'tab-a')
    expect(terminalA.write).toHaveBeenCalledWith('echo first\recho second\r')
    expect(terminalB.write).not.toHaveBeenCalled()
  })

  it('清单调用也与同一终端上的操作保持入队顺序', async () => {
    const operation = callTerminalTool('send_keys', { keys: 'Enter' }, 'tab-a')
    const listing = callTerminalTool('list_terminal_sessions', {}, 'tab-a')
    await Promise.all([operation, listing])
    expect(terminalA.write.mock.invocationCallOrder[0]).toBeLessThan(
      registry.listTerminalSummaries.mock.invocationCallOrder[0]
    )
  })
})
