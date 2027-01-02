/** 防止并行批次误停、一次性提醒污染压缩边界，以及跨 chunk 检测丢掉有效正文。 */
import { describe, expect, it } from 'vitest'
import { DEFAULT_LOOP_GUARD } from '@fizz/workspace/prefs'
import { guardStream, LoopGuard } from './loop-guard'
import { isConversationUserMessage } from './model-messages'

function batch(names: string[], input: unknown = {}, output: unknown = 'ok') {
  const calls = names.map((toolName, i) => ({ type: 'tool-call', toolName, input, toolCallId: String(i) }))
  return [...calls, ...calls.map(({ toolCallId }) => ({ type: 'tool-result', toolCallId, output })).reverse()]
}

describe('LoopGuard', () => {
  it('第 5 步只提醒一次，SDK 回传的提醒不是用户轮边界，第 8 步停止', () => {
    const guard = new LoopGuard()
    for (let i = 1; i <= 8; i++) {
      guard.recordStep(batch(['A'], i % 2 ? { a: 1, b: 2 } : { b: 2, a: 1 }))
      const messages = guard.prepare([])
      expect(messages).toHaveLength(i === 5 ? 1 : 0)
      if (i === 5) {
        expect(isConversationUserMessage(messages[0]!)).toBe(false)
        expect(guard.prepare(messages)).toEqual([])
      }
      expect(guard.stop?.loop.count).toBe(i === 8 ? 8 : undefined)
    }
    guard.reset()
    guard.recordStep(batch(['A']))
    expect(guard.stop).toBeUndefined()
  })

  it('并行重复只算一次决策，批尾已有进展时不再提醒或停机', () => {
    const guard = new LoopGuard()
    guard.recordStep(batch(Array(12).fill('A')))
    expect(guard.stop).toBeUndefined()
    for (let i = 0; i < 3; i++) guard.recordStep(batch(['A']))
    guard.recordStep(batch(['A', 'B']))
    expect(guard.prepare([])).toEqual([])
    guard.recordStep(batch(Array(4).fill(['A', 'B']).flat()))
    expect(guard.stop).toBeUndefined()
  })

  it.each(['AB', 'ABC', 'ABCD'])('跨步骤和并行批次都能识别四轮 %s', names => {
    for (const parallel of [true, false]) {
      const guard = new LoopGuard()
      for (let i = 1; i <= 4; i++) {
        for (const group of parallel ? [names] : [...names]) guard.recordStep(batch([...group]))
        expect(guard.stop?.loop.tools).toEqual(i === 4 ? [...names] : undefined)
      }
    }
  })

  it('返回值变化不阻断；不同参数同错误只提醒', () => {
    const guard = new LoopGuard()
    for (let i = 0; i < 10; i++) guard.recordStep(batch(['A'], {}, i))
    expect(guard.prepare([])).toEqual([])
    for (let i = 0; i < 10; i++) {
      guard.recordStep(batch(['A'], i, '[exit code: 1]'))
      expect(guard.prepare([])).toHaveLength(i === 4 ? 1 : 0)
    }
    expect(guard.stop).toBeUndefined()
  })

  it('跨块检测正文，结构化输出允许更长重复但仍有上限', () => {
    for (const sample of ['0,', '<li>ok</li>', 'INSERT INTO t VALUES (1);\n', '```js\n' + 'x'.repeat(240)]) {
      const guard = new LoopGuard()
      guard.text(sample.repeat(Math.ceil(400 / sample.length)))
      expect(guard.stop).toBeUndefined()
      guard.text('0,'.repeat(5000))
      expect(guard.stop?.stopReason).toBe('text-loop')
    }
    const guard = new LoopGuard()
    guard.text('哈'.repeat(110))
    guard.text('哈'.repeat(110))
    expect(guard.stop?.stopReason).toBe('text-loop')
  })

  it('正文循环截断仅中止当前请求，外部取消信号仍能终止流', () => {
    const parent = new AbortController()
    const stream = guardStream(new LoopGuard(), parent.signal)
    expect(stream.text('有效前缀')).toBe('有效前缀')
    expect(stream.text('哈'.repeat(5000)).length).toBeLessThan(5000)
    expect(stream.interrupted).toBe(true)
    expect(stream.abortSignal.aborted).toBe(true)
    expect(parent.signal.aborted).toBe(false)
    const next = guardStream(new LoopGuard(), parent.signal)
    parent.abort()
    expect(next.abortSignal.aborted).toBe(true)
  })

  it('关闭后不参与截断', () => {
    const guard = new LoopGuard({ ...DEFAULT_LOOP_GUARD, enabled: false })
    for (let i = 0; i < 10; i++) guard.recordStep(batch(['A']))
    guard.text('哈'.repeat(5000))
    expect(guard.stop).toBeUndefined()
    const stream = guardStream(guard)
    expect(stream.text('哈'.repeat(5000))).toHaveLength(5000)
    expect(stream.abortSignal.aborted).toBe(false)
  })
})
