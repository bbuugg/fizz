/**
 * 防回归：终端助手只能向请求绑定的可见 xterm 写入、增量从原始输出缓冲取、
 * 同一终端的调用保持串行，取消后不再写入，增量续读不漏掉调用间隙的日志。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const registry = vi.hoisted(() => ({
  liveTerminal: vi.fn(),
  listTerminals: vi.fn(),
  getActiveTerminalTabKey: vi.fn(),
  kindLabel: vi.fn((kind: string) => kind)
}))

vi.mock('@fizz/agent-kit/shared/lib/terminal/terminal-registry', () => registry)

import { callTerminalTool, listTerminalToolSpecs, translateKeys } from './terminal-mcp'

/** 假终端：维护一份原始输出缓冲 + 活动计数，模拟 PTY 回显 */
function makeHandle(tabKey: string, kind: 'ssh' | 'local') {
  const state = { text: '', offset: 0, seq: 0, at: 0 }
  const append = (chunk: string): void => {
    state.text += chunk
    state.offset += chunk.length
    state.seq += 1
    state.at = Date.now()
  }
  return {
    tabKey,
    title: tabKey,
    kind,
    read: vi.fn(() => state.text),
    write: vi.fn((data: string) => append(data.replace(/\r/g, '\n'))),
    focus: vi.fn(),
    isAlive: vi.fn(() => true),
    outputSeq: vi.fn(() => state.seq),
    lastOutputAt: vi.fn(() => state.at),
    outputOffset: vi.fn(() => state.offset),
    readSince: vi.fn((since: number) => ({
      text: state.text.slice(since),
      offset: state.offset,
      truncated: false
    })),
    state,
    append,
  }
}

describe('terminal assistant xterm tools', () => {
  let terminalA: ReturnType<typeof makeHandle>
  let terminalB: ReturnType<typeof makeHandle>

  beforeEach(() => {
    vi.clearAllMocks()
    terminalA = makeHandle('tab-a', 'ssh')
    terminalB = makeHandle('tab-b', 'local')
    registry.liveTerminal.mockImplementation((key: string | null | undefined) =>
      key === 'tab-a' ? terminalA : key === 'tab-b' ? terminalB : null
    )
    registry.listTerminals.mockReturnValue([terminalA, terminalB])
    registry.getActiveTerminalTabKey.mockReturnValue('tab-a')
  })
  afterEach(() => { vi.useRealTimers() })

  it('调用在客户端队列中过期后，不再写入终端', async () => {
    vi.useFakeTimers()
    const first = callTerminalTool('run_in_terminal', { command: 'build' }, 'tab-a')
    const second = callTerminalTool('send_keys', { keys: 'Enter' }, 'tab-a', { deadline: Date.now() + 100 })
    const rejected = expect(second).rejects.toThrow('超时')
    await vi.runAllTimersAsync()
    await first
    await rejected
    expect(terminalA.write).toHaveBeenCalledTimes(1)
  })

  it('间隙日志读过后推进游标，下一次不重复返回', async () => {
    vi.useFakeTimers()
    await callTerminalTool('run_in_terminal', { command: 'build', waitMs: 0 }, 'tab-a')
    terminalA.append('first chunk\n')
    const first = callTerminalTool('read_terminal_output', { waitMs: 1000 }, 'tab-a')
    await vi.runAllTimersAsync()
    expect(await first).toContain('first chunk')
    terminalA.append('second chunk\n')
    const second = callTerminalTool('read_terminal_output', { waitMs: 1000 }, 'tab-a')
    await vi.runAllTimersAsync()
    expect(await second).toContain('second chunk')
    expect(await second).not.toContain('first chunk')
  })

  it('停止后取消等待和排队命令，不向已经启动的进程发送 Ctrl-C', async () => {
    vi.useFakeTimers()
    const controller = new AbortController()
    const first = callTerminalTool('run_in_terminal', { command: 'build', waitMs: 45_000 }, 'tab-a', { signal: controller.signal })
    const second = callTerminalTool('run_in_terminal', { command: 'deploy' }, 'tab-a', { signal: controller.signal })
    const completed = Promise.allSettled([first, second])
    await vi.advanceTimersByTimeAsync(0)
    expect(terminalA.write).toHaveBeenCalledTimes(1)
    controller.abort()
    await vi.runAllTimersAsync()
    expect((await completed).map((result) => result.status)).toEqual(['rejected', 'rejected'])
    expect(terminalA.write.mock.calls.map(([data]) => data)).toEqual(['build\r'])
  })

  it('续读包含两次调用之间产生的错误，不只返回调用后的新日志', async () => {
    vi.useFakeTimers()
    await callTerminalTool('run_in_terminal', { command: 'build', waitMs: 0 }, 'tab-a')
    terminalA.append('ERROR: compile failed\n')
    const reading = callTerminalTool('read_terminal_output', { waitMs: 1000 }, 'tab-a')
    setTimeout(() => terminalA.append('build finished\n'), 100)
    await vi.runAllTimersAsync()
    const result = await reading
    expect(result).toContain('ERROR: compile failed')
    expect(result).toContain('build finished')
    expect(result).not.toContain('build\n')
  })

  it('只为已存活的绑定标签声明工具', () => {
    expect(listTerminalToolSpecs('tab-a').map(({ name }) => name)).toEqual([
      'list_terminal_sessions', 'run_in_terminal', 'read_terminal_output', 'send_keys'
    ])
    expect(listTerminalToolSpecs('missing')).toEqual([])
  })

  it('读取绑定 xterm 的当前屏幕，不因其它终端被聚焦而改目标', async () => {
    terminalA.state.text = 'ready'
    await expect(callTerminalTool('read_terminal_output', { waitMs: 0 }, 'tab-a')).resolves.toBe('ready')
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

  it('run_in_terminal 的增量从写入前的偏移开始取，不混入历史输出', async () => {
    terminalA.state.text = 'old output'
    terminalA.state.offset = 'old output'.length
    await callTerminalTool('run_in_terminal', { command: 'pwd', waitMs: 0 }, 'tab-a')
    expect(terminalA.readSince).toHaveBeenCalledWith('old output'.length)
    expect(terminalA.readSince).not.toHaveBeenCalledWith(0)
  })

  it('绑定标签为空时拒绝执行，而不是回落到当前焦点终端', async () => {
    await expect(callTerminalTool('send_keys', { keys: 'C-c' }, '')).rejects.toThrow('没有绑定可见终端')
    expect(terminalA.write).not.toHaveBeenCalled()
    expect(terminalB.write).not.toHaveBeenCalled()
  })
})
