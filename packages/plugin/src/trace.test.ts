/** 防回归：追踪不能阻塞生成、泄露凭据或把并发工具混为一条；队列过载必须有界可见。 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { emitTrace, flushTrace, sanitizeTraceData, subscribeTrace } from './trace'
import type { AgentTraceBatch } from '@fizz/contracts'
const target = { conversationId: 'c', requestId: 'r', workspaceId: 'w' }
const disposers: Array<() => void> = []
afterEach(() => { for (const dispose of disposers.splice(0)) dispose(); vi.useRealTimers() })
const tick = async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve() }
describe('trace capture boundary', () => {
  it('默认不记录输入输出，但保留数值 usage 与调用身份', () => {
    expect(sanitizeTraceData({ input: 'secret document', output: 'private', toolCallId: 'a', usage: { inputTokens: 12, outputTokens: 4, reasoningTokens: 2 } }, 'metrics'))
      .toEqual({ input: '[NOT CAPTURED]', output: '[NOT CAPTURED]', toolCallId: 'a', usage: { inputTokens: 12, outputTokens: 4, reasoningTokens: 2 } })
  })
  it('详细模式仍删除秘密和推理内容，限制长字符串', () => {
    const result = sanitizeTraceData({ input: { apiKey: 'abc', password: 'pw', text: 'Bearer aaa sk-abcdef https://u:p@host/' }, reasoning: 'hidden', output: 'x'.repeat(20000) }, 'detailed') as any
    expect(result.input.apiKey).toBe('[REDACTED]')
    expect(result.input.password).toBe('[REDACTED]')
    expect(result.input.text).not.toContain('aaa')
    expect(result.input.text).not.toContain('u:p')
    expect(result.reasoning).toBe('[OMITTED]')
    expect(result.output).toContain('TRUNCATED')
  })
  it('不会调用 getter，循环引用有深度上限', () => {
    const getter = vi.fn(() => { throw new Error('getter') })
    const value: any = { child: null }
    value.child = value
    Object.defineProperty(value, 'secret', { get: getter, enumerable: true })
    expect(() => sanitizeTraceData(value, 'redacted')).not.toThrow()
    expect(getter).not.toHaveBeenCalled()
  })
  it('消费者异步执行，收到副本而非可修改的原始工具参数', async () => {
    const input = { path: 'safe' }
    const received: AgentTraceBatch[] = []
    disposers.push(subscribeTrace(batch => { received.push(batch); (batch.events[0]!.data.input as any).path = 'changed' }, 'redacted'))
    emitTrace(target, 'tool-call', { input })
    expect(received).toHaveLength(0)
    flushTrace(); await tick()
    expect(received).toHaveLength(1)
    expect(input.path).toBe('safe')
  })
  it('慢消费者只保留 256 个待发事件，之后报告丢失数', async () => {
    let release!: () => void
    const received: AgentTraceBatch[] = []
    disposers.push(subscribeTrace(batch => { received.push(batch); return new Promise<void>(r => { release = r }) }))
    emitTrace(target, 'one'); flushTrace(); await tick()
    for (let n = 0; n < 300; n++) emitTrace(target, 'tool-call', { toolCallId: String(n) })
    flushTrace(); expect(received).toHaveLength(1)
    release(); await tick(); flushTrace(); await tick()
    expect(received[1]!.events).toHaveLength(32)
    expect(received[1]!.dropped).toBe(44)
    release(); await tick()
  })
  it('只复制坐标白名单，不把 controller 或其它宿主对象发到插件', async () => {
    const received: AgentTraceBatch[] = []
    disposers.push(subscribeTrace(batch => { received.push(batch) }))
    emitTrace({ ...target, controller: 'private' } as any, 'turn-start')
    flushTrace(); await tick()
    expect(received[0]!.events[0]).not.toHaveProperty('controller')
  })
  it('失败消费者不让生产者抛错，其丢失数在下一批可见', async () => {
    const listener = vi.fn().mockRejectedValueOnce(new Error('disk full')).mockResolvedValue(undefined)
    disposers.push(subscribeTrace(listener))
    expect(() => emitTrace(target, 'start')).not.toThrow()
    flushTrace(); await tick()
    emitTrace(target, 'end'); flushTrace(); await tick()
    expect(listener.mock.calls[1]![0].dropped).toBe(1)
  })
  it('超大事件被标注截断而非发送超大 IPC', async () => {
    const listener = vi.fn()
    disposers.push(subscribeTrace(listener, 'detailed'))
    emitTrace(target, 'large', { a: 'x'.repeat(16000), b: 'x'.repeat(16000) })
    flushTrace(); await tick()
    expect(JSON.stringify(listener.mock.calls[0]![0].events[0].data).length).toBeLessThan(24000)
    expect(JSON.stringify(listener.mock.calls[0]![0].events[0].data)).toContain('TRUNCATED')
  })
})
