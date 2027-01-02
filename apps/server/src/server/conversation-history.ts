import { createHash } from 'node:crypto'
import type { AgentConversation } from '@fizz/workspace/conversation-types'
import type { ConversationHistoryResult } from '@fizz/workspace'

const PAGE_SIZE = 40

type Cursor = { total: number; start: number; digest: string }

function digest(messages: AgentConversation['messages'], end: number): string {
  const hash = createHash('sha256')
  for (let i = 0; i < end; i += 1) hash.update(JSON.stringify(messages[i])).update('\n')
  return hash.digest('base64url')
}

function decode(value: string | null | undefined): Cursor | null {
  if (!value || value.length > 512) return null
  try {
    const parsed = JSON.parse(Buffer.from(value, 'base64url').toString()) as Cursor
    return Number.isSafeInteger(parsed.total) && parsed.total >= 0 &&
      Number.isSafeInteger(parsed.start) && parsed.start >= 0 && parsed.start <= parsed.total &&
      typeof parsed.digest === 'string' && parsed.digest.length <= 64
      ? parsed : null
  } catch {
    return null
  }
}

function encode(cursor: Cursor): string {
  return Buffer.from(JSON.stringify(cursor)).toString('base64url')
}

/** Return a bounded window and a content-verified cursor for the next sync. */
export function conversationHistory(
  conversation: AgentConversation,
  rawCursor: string | null | undefined,
  older: boolean,
): ConversationHistoryResult {
  const { messages } = conversation
  const previous = decode(rawCursor)
  const valid = previous !== null && previous.total <= messages.length &&
    digest(messages, previous.total) === previous.digest
  let start: number
  let end: number
  let windowStart: number
  let mode: 'reset' | 'append' | 'prepend'

  if (!valid) {
    end = messages.length
    start = Math.max(0, end - PAGE_SIZE)
    windowStart = start
    mode = 'reset'
  } else if (older && previous.start > 0) {
    end = previous.start
    start = Math.max(0, end - PAGE_SIZE)
    windowStart = start
    mode = 'prepend'
  } else if (previous.total < messages.length) {
    start = previous.total
    end = messages.length
    windowStart = previous.start
    mode = 'append'
  } else {
    start = previous.total
    end = previous.total
    windowStart = previous.start
    mode = 'append'
  }

  // 上翻期间可能有新消息追加：游标只覆盖本次实际同步过的尾端，下一次仍要补齐新增。
  const total = mode === 'prepend' ? previous!.total : messages.length
  const current = { total, start: windowStart, digest: digest(messages, total) }
  return {
    ...conversation,
    messages: messages.slice(start, end),
    historySync: { cursor: encode(current), start: windowStart, total, mode },
  }
}
