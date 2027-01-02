/**
 * 对话 parts 合并助手与历史归一化的边界。
 *
 * `appendPartDelta` 防的是肉眼很难发现的错位：文本增量合并时从尾部往前找「最近一条同类
 * part」，若允许跨过 `file` 继续找，图片之后的正文会被并进图片**前面**那段文本里，
 * 渲染出来就是「先说完话，图又跑到开头」（ACP agent 回传图片后才出现的路径）。
 */
import { describe, expect, it } from 'vitest'
import type { AgentMessagePart } from './message-types'
import { appendPartDelta, foldCompactionEvent, mergeAcpToolContent, foldToolResult, normalizeHistoryMessages } from './message-parts'

const image: AgentMessagePart = {
  type: 'file',
  name: 'image.png',
  mediaType: 'image/png',
  url: 'data:image/png;base64,AAAA',
}

describe('appendPartDelta', () => {
  it('相邻文本合并成一段（基础行为不能回归）', () => {
    const parts: AgentMessagePart[] = [{ type: 'text', text: 'a' }]
    appendPartDelta(parts, 'text', 'b')
    expect(parts).toEqual([{ type: 'text', text: 'ab' }])
  })

  it('file 是分段点：图片之后的文本另起一段', () => {
    const parts: AgentMessagePart[] = [
      { type: 'text', text: '这是截图：' },
      image,
    ]
    appendPartDelta(parts, 'text', '请看第二张')
    expect(parts).toEqual([
      { type: 'text', text: '这是截图：' },
      image,
      { type: 'text', text: '请看第二张' },
    ])
  })

  it('思考也停在同一处分段（reasoning 不会跨过图片）', () => {
    const parts: AgentMessagePart[] = [{ type: 'reasoning', text: '想' }, image]
    appendPartDelta(parts, 'reasoning', '继续想')
    expect(parts).toEqual([{ type: 'reasoning', text: '想' }, image, { type: 'reasoning', text: '继续想' }])
  })

  it('空增量不新建 part', () => {
    const parts: AgentMessagePart[] = []
    appendPartDelta(parts, 'text', '')
    expect(parts).toEqual([])
  })
})

/**
 * 防回归：容器型项目不支持 ACP agent，模型选择器与服务端的判据都必须认
 * `container` 字段。字段一改名 / 漏判，容器项目就会在下拉里重新出现 ACP 分组，
 * 用户选完到发送时才被服务端拒。
 */
describe('foldCompactionEvent（服务端落盘与前端 live 共用同一口径）', () => {
  it('失败后移除临时摘要，再次尝试不和上一次成功摘要拼接', () => {
    const completed: AgentMessagePart = {
      type: 'compaction-summary', text: '完整摘要', after: 10, retainedFrom: 'u2'
    }
    const parts = [completed]
    foldCompactionEvent(parts, { type: 'compaction-delta', delta: '半份', before: 100 })
    foldCompactionEvent(parts, { type: 'compaction-abort' })
    expect(parts).toEqual([completed])
    foldCompactionEvent(parts, { type: 'compaction-delta', delta: '新摘要', before: 100 })
    foldCompactionEvent(parts, { type: 'compaction-end', after: 20, retainedFrom: 'u3' })
    expect(parts).toEqual([completed, {
      type: 'compaction-summary', text: '新摘要', before: 100, after: 20, retainedFrom: 'u3'
    }])
  })
  it('增量合并成一条摘要 part，首帧 before / 末帧 after 写在它上面', () => {
    const parts: AgentMessagePart[] = [{ type: 'tool-call', toolCallId: 't', toolName: 'run_command', input: {} }]
    foldCompactionEvent(parts, { type: 'compaction-delta', delta: '摘', before: 100 })
    foldCompactionEvent(parts, { type: 'compaction-delta', delta: '要' })
    foldCompactionEvent(parts, { type: 'compaction-end', after: 40 })
    expect(parts).toEqual([
      { type: 'tool-call', toolCallId: 't', toolName: 'run_command', input: {} },
      { type: 'compaction-summary', text: '摘要', before: 100, after: 40 }
    ])
  })
})

/**
 * 防回归：轮内压缩的锚点要随 `compaction-end` 落到摘要 part 上 —— 丢了它，刷新后
 * 已被摘要覆盖的那段过程会被原样重建回来，压缩等于白压。
 */
describe('foldCompactionEvent 透传轮内压缩锚点', () => {
  it('compaction-end 带 compactedThrough 时写到摘要 part；不带时不留空字段', () => {
    const parts: AgentMessagePart[] = []
    foldCompactionEvent(parts, { type: 'compaction-delta', delta: '摘要', before: 100 })
    foldCompactionEvent(parts, {
      type: 'compaction-end', after: 20, retainedFrom: 'u2', compactedThrough: 't1'
    })
    expect(parts).toEqual([{
      type: 'compaction-summary', text: '摘要', before: 100, after: 20,
      retainedFrom: 'u2', compactedThrough: 't1'
    }])
    foldCompactionEvent(parts, { type: 'compaction-delta', delta: '新摘要', before: 100 })
    foldCompactionEvent(parts, { type: 'compaction-end', after: 10, retainedFrom: 'u3' })
    expect(parts[1]).toEqual({
      type: 'compaction-summary', text: '新摘要', before: 100, after: 10, retainedFrom: 'u3'
    })
  })

  it('尾部预算未满足状态会随摘要事件持久化', () => {
    const parts: AgentMessagePart[] = []
    foldCompactionEvent(parts, { type: 'compaction-delta', delta: '摘要', before: 100 })
    foldCompactionEvent(parts, {
      type: 'compaction-end', after: 90, retainedFrom: 'u2', tailBudgetMet: false
    })
    expect(parts).toEqual([{
      type: 'compaction-summary', text: '摘要', before: 100, after: 90,
      retainedFrom: 'u2', tailBudgetMet: false
    }])
  })

  it('首帧（delta 为空、只带 before）就把摘要 part 立出来，后续增量接在它后面', () => {
    const parts: AgentMessagePart[] = []
    foldCompactionEvent(parts, { type: 'compaction-delta', delta: '', before: 100 })
    expect(parts).toEqual([{ type: 'compaction-summary', text: '', before: 100 }])
    foldCompactionEvent(parts, { type: 'compaction-delta', delta: '摘要' })
    expect(parts).toEqual([{ type: 'compaction-summary', text: '摘要', before: 100 }])
    // 摘要还没出字就失败：临时 part 也要被撤掉
    foldCompactionEvent(parts, { type: 'compaction-abort' })
    expect(parts).toEqual([])
  })
})

describe('mergeAcpToolContent', () => {
  const diff = (path: string, oldText: string, newText: string) =>
    ({ type: 'diff', path, oldText, newText })
  const text = (value: string) => ({ type: 'content', content: { type: 'text', text: value } })

  it('后到的结果文本不会清掉已经收到的 diff（CodeBuddy 的完成帧）', () => {
    const merged = mergeAcpToolContent(
      [diff('a.ts', 'old', 'next')],
      [text('The file has been updated')]
    )
    expect(merged?.slice(0, 1)).toEqual([diff('a.ts', 'old', 'next')])
    expect(merged?.[1]).toEqual(text('The file has been updated'))
  })

  it('后到的新 diff 按路径覆盖旧的，没提到的旧 diff 保留', () => {
    const merged = mergeAcpToolContent(
      [diff('a.ts', 'a1', 'a2'), diff('b.ts', 'b1', 'b2')],
      [diff('a.ts', 'a2', 'a3')]
    )
    expect(merged).toEqual([diff('b.ts', 'b1', 'b2'), diff('a.ts', 'a2', 'a3')])
  })

  it('没有旧内容时直接用新内容；空 update 保留旧内容', () => {
    expect(mergeAcpToolContent(undefined, [text('x')])).toEqual([text('x')])
    expect(mergeAcpToolContent([text('x')], undefined)).toEqual([text('x')])
  })
})


const call = (toolCallId: string) => ({ type: 'tool-call' as const, toolCallId, toolName: 'read', input: {} })
const result = (toolCallId: string) => ({ type: 'tool-result' as const, toolCallId, toolName: 'read', output: 'failed', isError: true })

describe('工具历史归一化', () => {
  it('收口时移除流式字段，不修改旧快照，也不追加孤儿结果', () => {
    const before = { ...call('b'), liveOutput: { stdout: 'partial', stderr: '' }, inputText: '{' }
    const parts: AgentMessagePart[] = [call('a'), before]
    foldToolResult(parts, result('b'))
    foldToolResult(parts, result('missing'))
    expect(parts).toEqual([call('a'), { ...call('b'), output: 'failed', isError: true }])
    expect(before.liveOutput.stdout).toBe('partial')
  })

  it('旧记录按消息与委派隔离，保留已有输出，合并独立结果并丢弃孤儿', () => {
    const parts = [call('a'), { ...call('b'), output: false }, result('b'), result('a'), result('missing'),
      { ...call('parent'), delegation: { parts: [call('b'), result('b')] } }]
    const messages = normalizeHistoryMessages(JSON.parse(JSON.stringify([{ parts }, { parts: [result('a')] }])))
    expect(messages[0]?.parts).toEqual([{ ...call('a'), output: 'failed', isError: true }, { ...call('b'), output: false },
      { ...call('parent'), delegation: { parts: [{ ...call('b'), output: 'failed', isError: true }] } }])
    expect(messages[1]?.parts).toEqual([])
  })
})
