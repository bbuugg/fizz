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
  const openSearch = vi.fn()
  attachTerminalKeyHandler({
    term: term as unknown as Terminal,
    exitedRef: { current: false },
    restart: vi.fn(),
    processRef: { current: proc },
    zmodemRef: { current: { interrupt: zmodemInterrupt } as never },
    fontSizeRef: { current: 14 },
    applyFontSize: vi.fn(),
    resetFontSize: vi.fn(),
    clearInputTracking,
    openSearch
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
  const press = (overrides: Partial<KeyboardEvent>) => {
    const event = {
      type: 'keydown', key: 'f', ctrlKey: false, metaKey: false, shiftKey: false, altKey: false,
      isComposing: false, keyCode: 0, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...overrides
    } as unknown as KeyboardEvent
    return { handled: handler!(event), event }
  }
  return { term, proc, clearInputTracking, zmodemInterrupt, pressCtrlC, openSearch, press }
}

describe('终端搜索快捷键', () => {
  it.each([{ ctrlKey: true }, { metaKey: true }])('Ctrl/Cmd+F 不拦截，交还给 PTY（less/vim 的下一页）', (modifiers) => {
    const { press, openSearch } = setup()
    const { handled, event } = press(modifiers)
    expect(handled).toBe(true)
    expect(openSearch).not.toHaveBeenCalled()
    expect(event.preventDefault).not.toHaveBeenCalled()
    expect(event.stopPropagation).not.toHaveBeenCalled()
  })
  it.each([{ ctrlKey: true, shiftKey: true }, { metaKey: true, shiftKey: true }])('Ctrl/Cmd+Shift+F 打开终端搜索，阻止页面查找且不写 shell', (modifiers) => {
    const { press, openSearch, proc } = setup()
    const { handled, event } = press(modifiers)
    expect(handled).toBe(false)
    expect(openSearch).toHaveBeenCalledOnce()
    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(event.stopPropagation).toHaveBeenCalledOnce()
    expect(proc.write).not.toHaveBeenCalled()
  })
  it.each([
    { ctrlKey: true, shiftKey: true, key: 'a' }, { ctrlKey: true, shiftKey: true, altKey: true },
    { ctrlKey: true, shiftKey: true, metaKey: true }, { ctrlKey: true, shiftKey: true, isComposing: true },
    { ctrlKey: true, shiftKey: true, keyCode: 229 }, { ctrlKey: true, shiftKey: true, type: 'keyup' }, {}
  ])('不接管其他修饰键、输入法和普通输入 %j', (event) => {
    const { press, openSearch } = setup()
    expect(press(event).handled).toBe(true)
    expect(openSearch).not.toHaveBeenCalled()
  })
})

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
