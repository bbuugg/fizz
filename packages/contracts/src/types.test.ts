/**
 * `appendPartDelta` 的合并边界。
 *
 * 这是在防一条**肉眼很难发现**的错位：文本增量合并时从尾部往前找「最近一条同类
 * part」，若允许跨过 `file` 继续找，图片之后的正文会被并进图片**前面**那段文本里，
 * 渲染出来就是「先说完话，图又跑到开头」（ACP agent 回传图片后才出现的路径）。
 */
import { describe, expect, it } from 'vitest'
import type { AgentMessagePart } from './types'
import {
  appendPartDelta,
  foldCompactionEvent,
  isContainerWorkspace,
  isRemoteWorkspace,
  mergeAcpToolContent,
  MIN_CONTEXT_WINDOW,
  normalizeConversationTitleModel,
  resolveEffectiveContextWindow,
} from './types'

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

/** 防回归：会话窗口设有 20k 下限与模型上限；未设置时继续跟随模型 / 服务端兜底。 */
describe('resolveEffectiveContextWindow', () => {
  const models = [{ id: 'small', contextWindow: 64_000 }, { id: 'default' }]

  it('无会话覆盖时跟随模型上限或 fallback', () => {
    expect(resolveEffectiveContextWindow(models, 'small', null, 200_000)).toBe(64_000)
    expect(resolveEffectiveContextWindow(models, 'default', undefined, 128_000)).toBe(128_000)
  })

  it('允许会话调低窗口，但绝不超过模型上限', () => {
    expect(resolveEffectiveContextWindow(models, 'small', 32_000, 200_000)).toBe(32_000)
    expect(resolveEffectiveContextWindow(models, 'small', 96_000, 200_000)).toBe(64_000)
  })

  it('会话覆盖不会低于 20k；模型上限低于 20k 时仍服从模型上限', () => {
    expect(resolveEffectiveContextWindow(models, 'small', 1_000, 200_000)).toBe(MIN_CONTEXT_WINDOW)
    expect(resolveEffectiveContextWindow([{ id: 'tiny', contextWindow: 16_000 }], 'tiny', 1_000)).toBe(16_000)
  })

  it('忽略非法会话值并回到模型上限', () => {
    expect(resolveEffectiveContextWindow(models, 'small', Number.NaN, 200_000)).toBe(64_000)
    expect(resolveEffectiveContextWindow(models, 'small', -1, 200_000)).toBe(64_000)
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

describe('isContainerWorkspace', () => {
  it('有 container 就是容器型项目，缺省 / null 都不是', () => {
    expect(isContainerWorkspace({ container: {} as never })).toBe(true)
    expect(isContainerWorkspace({})).toBe(false)
    expect(isContainerWorkspace(null)).toBe(false)
    expect(isContainerWorkspace(undefined)).toBe(false)
  })

  it('远端工作区不会被误判成容器型（两条判据互不串）', () => {
    const remoteOnly = { remote: { hostId: 'h' }, container: undefined }
    const containerOnly = { container: {} as never, remote: undefined }
    expect(isContainerWorkspace(remoteOnly)).toBe(false)
    expect(isRemoteWorkspace(containerOnly)).toBe(false)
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

describe('normalizeConversationTitleModel', () => {
  it('支持内置模型与 ACP agent，空串与半份配置按未配置处理', () => {
    expect(normalizeConversationTitleModel({ configId: 'cfg', modelId: 'm' }))
      .toEqual({ configId: 'cfg', modelId: 'm' })
    expect(normalizeConversationTitleModel({ acpAgentId: ' codex ', acpModelId: 'gpt-5' }))
      .toEqual({ acpAgentId: 'codex', acpModelId: 'gpt-5' })
    expect(normalizeConversationTitleModel({ acpAgentId: 'codex', acpModelId: '' }))
      .toEqual({ acpAgentId: 'codex' })
    expect(normalizeConversationTitleModel({ configId: 'cfg' })).toBeNull()
    expect(normalizeConversationTitleModel({ acpAgentId: '  ' })).toBeNull()
    expect(normalizeConversationTitleModel(null)).toBeNull()
  })
})
