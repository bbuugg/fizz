/**
 * 防回归：发给 CLI agent 的消息不能把末尾换行和回车拼成一批写进 PTY；
 * 也不能在 Codex 粘贴突发抑制窗口（120ms）内回车，否则 Codex 会把回车当粘贴换行、
 * 消息停在输入框里不提交。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AGENT_SUBMIT_DELAY_MS, prepareAgentMessage, sendAgentMessage } from './agent-input'

describe('prepareAgentMessage', () => {
  it('去掉末尾换行并把 CRLF / 单独 CR 归一成 LF', () => {
    expect(prepareAgentMessage('hello\n')).toBe('hello')
    expect(prepareAgentMessage('hello\r\n\r\n')).toBe('hello')
    expect(prepareAgentMessage('a\r\nb\rc\n')).toBe('a\nb\nc')
    expect(prepareAgentMessage('line1\nline2')).toBe('line1\nline2')
    expect(prepareAgentMessage('\n\n')).toBe('')
  })
})

describe('sendAgentMessage', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('提交间隔大于 Codex 的 120ms 粘贴回车抑制窗口', () => {
    expect(AGENT_SUBMIT_DELAY_MS).toBeGreaterThan(120)
  })

  it('先写正文、延迟后单独写回车', async () => {
    const write = vi.fn<(text: string) => boolean>(() => true)
    const sent = sendAgentMessage(write, 'hello\n')
    expect(write).toHaveBeenCalledTimes(1)
    expect(write).toHaveBeenCalledWith('hello')
    vi.advanceTimersByTime(AGENT_SUBMIT_DELAY_MS - 1)
    expect(write).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(1)
    expect(await sent).toBe(true)
    expect(write).toHaveBeenCalledTimes(2)
    expect(write).toHaveBeenLastCalledWith('\r')
  })

  it('多行消息保留内部换行，末尾回车独立提交', async () => {
    const write = vi.fn<(text: string) => boolean>(() => true)
    const sent = sendAgentMessage(write, '第一行\r\n第二行\n')
    expect(write).toHaveBeenNthCalledWith(1, '第一行\n第二行')
    vi.advanceTimersByTime(AGENT_SUBMIT_DELAY_MS)
    expect(await sent).toBe(true)
    expect(write).toHaveBeenNthCalledWith(2, '\r')
  })

  it('终端已关闭（正文写失败）时不排回车', async () => {
    const write = vi.fn<(text: string) => boolean>(() => false)
    expect(await sendAgentMessage(write, 'hello\n')).toBe(false)
    vi.advanceTimersByTime(AGENT_SUBMIT_DELAY_MS)
    expect(write).toHaveBeenCalledTimes(1)
  })

  it('消息只有换行时仍会回车提交', async () => {
    const write = vi.fn<(text: string) => boolean>(() => true)
    const sent = sendAgentMessage(write, '\n')
    expect(write).not.toHaveBeenCalled()
    vi.advanceTimersByTime(AGENT_SUBMIT_DELAY_MS)
    expect(await sent).toBe(true)
    expect(write).toHaveBeenCalledWith('\r')
  })

  it('delayMs 为 0 时同步提交（纯函数测试便利）', () => {
    const write = vi.fn<(text: string) => boolean>(() => true)
    sendAgentMessage(write, 'hi', 0)
    expect(write.mock.calls).toEqual([['hi'], ['\r']])
  })
})
