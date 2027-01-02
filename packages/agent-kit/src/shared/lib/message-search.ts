/** 查找基于消息数据；只在当前命中挂载后用 DOM Range 高亮，不扫描整棵历史 DOM。 */
import type { AgentChatMessage, AgentMessagePart } from '@fizz/workspace/message-types'
import { coalescePartFragments } from './parts'

export interface MessageSearchHit { messageId: string; partIndex: number; occurrence: number }
const textCache = new WeakMap<AgentMessagePart[], { partIndex: number; text: string }[]>()

function searchableText(parts: AgentMessagePart[]): { partIndex: number; text: string }[] {
  const cached = textCache.get(parts)
  if (cached !== undefined) return cached
  // 与 MessageParts 的显示下标一致，不能让工具 / 思考里的同名文字占用正文的 occurrence。
  const text = coalescePartFragments(parts).parts.flatMap((part, partIndex) =>
    part.type === 'text' ? [{ partIndex, text: part.text.toLowerCase() }] : [])
  textCache.set(parts, text)
  return text
}

export function searchMessages(messages: AgentChatMessage[], query: string, limit = 500): MessageSearchHit[] {
  const needle = query.trim().toLowerCase()
  if (!needle || limit <= 0) return []
  const hits: MessageSearchHit[] = []
  for (const message of messages) {
    for (const { partIndex, text } of searchableText(message.parts)) {
      let occurrence = 0
      for (let from = text.indexOf(needle); from >= 0; from = text.indexOf(needle, from + needle.length)) {
        hits.push({ messageId: message.id, partIndex, occurrence: occurrence++ })
        if (hits.length >= limit) return hits
      }
    }
  }
  return hits
}

/** 连续的 DOM 文本节点按一段正文匹配；粗体 / 语法高亮不能改变命中编号。 */
export function matchTextChunks(chunks: string[], query: string, limit = 500): {
  startChunk: number; startOffset: number; endChunk: number; endOffset: number
}[] {
  const needle = query.trim().toLowerCase()
  if (!needle || limit <= 0) return []
  const text = chunks.join('').toLowerCase()
  const matches: ReturnType<typeof matchTextChunks> = []
  let startChunk = 0
  let chunkStart = 0
  for (let from = text.indexOf(needle); from >= 0; from = text.indexOf(needle, from + needle.length)) {
    while (startChunk < chunks.length && chunkStart + chunks[startChunk].length <= from) {
      chunkStart += chunks[startChunk++].length
    }
    let endChunk = startChunk
    let endStart = chunkStart
    while (endChunk < chunks.length - 1 && endStart + chunks[endChunk].length < from + needle.length) {
      endStart += chunks[endChunk++].length
    }
    matches.push({ startChunk, startOffset: from - chunkStart, endChunk, endOffset: from + needle.length - endStart })
    if (matches.length >= limit) break
  }
  return matches
}
