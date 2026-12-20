/** 防回归：Ctrl+C 只发 `\x03`（SIGINT），不做延时强停。 */
import { describe, expect, it, vi } from 'vitest'
import type { Terminal } from '@xterm/xterm'
import type { TerminalProcess } from '@fizz/agent-client/web-host'
import { attachTerminalKeyHandler } from './terminal-key-handler'

vi.mock('@fizz/agent-kit/shared/lib/clipboard', () => ({
  writeClipboard: vi.fn().mockResolvedValue(undefined)
}))

type Handler = (event: KeyboardEvent) => boolean

function setup({ selection = '' }: { selection?: string } = {}) {
  let handler: Handler | undefined
  const term = {
    attachCustomKeyEventHandler: vi.fn((next: Handler) => {
      handler = next
    }),
    hasSelection: vi.fn(() => selection.length > 0),
    getSelection: vi.fn(() => selection),
    scrollToBottom: vi.fn()
  }
  const proc = { write: vi.fn() } as unknown as TerminalProcess
  const clearInputTracking = vi.fn()
  const zmodemInterrupt = vi.fn(() => false)
  attachTerminalKeyHandler({
    term: term as unknown as Terminal,
    exitedRef: { current: false },
    restart: vi.fn(),
    processRef: { current: proc },
    zmodemRef: { current: { interrupt: zmodemInterrupt } as never },
    fontSizeRef: { current: 14 },
    applyFontSize: vi.fn(),
    resetFontSize: vi.fn(),
    clearInputTracking
  })
  const pressCtrlC = () =>
    handler!({
      type: 'keydown',
      key: 'c',
      ctrlKey: true,
      metaKey: false,
      shiftKey: false,
      altKey: false,
      preventDefault: vi.fn()
    } as unknown as KeyboardEvent)
  return { term, proc, clearInputTracking, zmodemInterrupt, pressCtrlC }
}

describe('Ctrl+C', () => {
  it('无选区：只写一次 \\x03，清掉输入跟踪并滚回底部', () => {
    const { term, proc, clearInputTracking, pressCtrlC } = setup()
    expect(pressCtrlC()).toBe(false)
    expect(proc.write).toHaveBeenCalledTimes(1)
    expect(proc.write).toHaveBeenCalledWith('\x03')
    expect(clearInputTracking).toHaveBeenCalledOnce()
    expect(term.scrollToBottom).toHaveBeenCalledOnce()
  })

  it('有选区：复制选区，不中断也不清跟踪', () => {
    const { term, proc, clearInputTracking, pressCtrlC } = setup({ selection: 'abc' })
    expect(pressCtrlC()).toBe(false)
    expect(proc.write).not.toHaveBeenCalled()
    expect(clearInputTracking).not.toHaveBeenCalled()
    expect(term.scrollToBottom).not.toHaveBeenCalled()
  })

  it('ZMODEM 传输中：交给控制器中止传输', () => {
    const { proc, clearInputTracking, zmodemInterrupt, pressCtrlC } = setup()
    zmodemInterrupt.mockReturnValueOnce(true)
    expect(pressCtrlC()).toBe(false)
    expect(zmodemInterrupt).toHaveBeenCalledOnce()
    expect(proc.write).not.toHaveBeenCalled()
    expect(clearInputTracking).not.toHaveBeenCalled()
  })
})
