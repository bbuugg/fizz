/**
 * ACP elicitation（agent 向用户要结构化输入）的反向通道。
 *
 * 协议层早就支持 `elicitation/create`（v1/v2 都注册了 handler），但 Fizz 之前既没在
 * initialize 广告 `elicitation.form`，也没给 `runAcpAgent` 传 `requestElicitation`，
 * 于是 agent 的提问永远走 `acp.ts` 里的 decline 兜底 —— 卡片弹不出来。
 *
 * 这里把 ACP 的 `requestedSchema` 映射成项目现成的 `AskFollowupRequest`，推 `ask-followup`
 * 帧复用输入框槽位的 `AskFollowupPanel`；用户答复再映射回 elicitation 的 `content`。
 * 前端因此不需要为 ACP 单独做一套卡片，答复仍走 POST /api/chat/followup。
 *
 * ⚠️ 收尾 / abort 必须调 `releaseAll()`：挂着的 Promise 不 settle，agent 会一直等答复，
 * 这一轮就永远结束不了（`pendingFollowups` 按 requestId 释放，与 followup 共用一张表）。
 */
import { randomUUID } from 'node:crypto'
import type { AcpElicitationReply, AcpElicitationRequest } from '@fizz/acp'
import type {
  AskFollowupAnswer,
  AskFollowupRequest,
  FollowupOption,
  FollowupQuestion
} from '@fizz/contracts/types'
import { emit, type ChatRun } from './chat-run'
import { releaseFollowupsFor } from './followup-gate'
import { emitServerEvent, pendingFollowups } from './state'

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined
}

/** 选项来自 `enum`（裸值）或 `oneOf`/`anyOf`（`{ const, title, description }`）。 */
function optionsOf(prop: Record<string, any>): FollowupOption[] {
  const src = prop.type === 'array' ? prop.items : prop
  if (!src || typeof src !== 'object') return []
  if (Array.isArray(src.enum)) {
    return src.enum.flatMap((value: unknown, index: number) =>
      typeof value === 'string'
        ? [{ label: text(src.enumNames?.[index]) ?? value, value }]
        : [])
  }
  const choices = Array.isArray(src.oneOf)
    ? src.oneOf
    : Array.isArray(src.anyOf) ? src.anyOf : []
  return choices.flatMap((choice: Record<string, any>) => {
    if (typeof choice?.const !== 'string') return []
    const label = text(choice?.title) ?? text(choice?.const)
    if (!label) return []
    const description = text(choice?.description)
    return [{ label, value: choice.const, ...(description ? { description } : {}) }]
  })
}

/**
 * ACP form schema → 现成的提问表单。property 名就是题 id，答复时直接当作 `content` 的 key。
 * 没有题目（schema 缺失 / 没有 properties）时不渲染空卡，调用方按 decline 收场。
 */
export function elicitationToFollowup(
  req: AcpElicitationRequest,
  requestId: string
): AskFollowupRequest | null {
  const schema = req.schema
  const properties = schema && typeof schema === 'object'
    ? (schema as Record<string, unknown>).properties
    : undefined
  if (!properties || typeof properties !== 'object' || Array.isArray(properties)) return null
  const required = new Set(Array.isArray((schema as Record<string, unknown>).required)
    ? (schema as { required: unknown[] }).required
    : [])
  const questions: FollowupQuestion[] = Object.entries(properties).map(([key, raw]) => {
    const prop = raw && typeof raw === 'object' ? raw as Record<string, any> : {}
    const options = optionsOf(prop)
    return {
      id: key,
      question: text(prop.description) ?? text(prop.title) ?? key,
      header: (text(prop.title) ?? key).slice(0, 12),
      options,
      multiSelect: prop.type === 'array',
      allowOther: false,
      optional: !required.has(key),
      ...(!options.length && prop.type === 'string' ? { input: 'text' as const } : {})
    }
  })
  if (questions.length === 0) return null
  const id = randomUUID()
  return {
    id,
    requestId,
    // 前端 followupRequests 按 toolCallId 索引、resolveFollowup 也按它找题，
    // ACP 的 toolCallId 可缺省，这里补一个稳定的占位 id。
    toolCallId: req.toolCallId ?? `elicitation-${id}`,
    title: req.message,
    questions
  }
}

/** 用户答复 → elicitation 的 `accept.content`；跳过（null）由调用方映射成 cancel。 */
export function followupAnswerToElicitationContent(
  answer: AskFollowupAnswer,
  questions: readonly FollowupQuestion[]
): Record<string, unknown> {
  const byId = new Map(questions.map((question) => [question.id, question]))
  const content: Record<string, unknown> = {}
  for (const item of answer.answers) {
    const question = byId.get(item.id)
    if (!question) continue
    const selected = item.selected.map((label) =>
      question.options.find((option) => option.label === label)?.value ?? label)
    const other = item.other?.trim()
    // 多选补充追加而非覆盖；独立文本字段按自己的 property 名回填，不碰其他题的选择。
    const picked = other
      ? question.multiSelect ? [...selected, other] : [other]
      : selected
    if (picked.length === 0) continue
    content[item.id] = question.multiSelect ? picked : picked[0]
  }
  return content
}

export interface ElicitationGate {
  requestElicitation(req: AcpElicitationRequest): Promise<AcpElicitationReply>
  /** 收尾 / abort 时释放，与 followup 共用同一张挂起表 */
  releaseAll(): void
}

export function createElicitationGate(input: {
  run: ChatRun
  /** 广播事件里的会话坐标（`conversation:followup` 通知要用它定位会话） */
  conversationId: string
  /** 广播用的会话标题 */
  title: string
}): ElicitationGate {
  const { run, conversationId, title } = input
  const requestId = run.requestId

  const requestElicitation = (req: AcpElicitationRequest): Promise<AcpElicitationReply> => {
    // 只接 form：URL mode 要带外浏览器流程，我们没广告它的能力，按拒绝收场。
    if (req.mode !== 'form') return Promise.resolve({ action: 'decline' })
    const followup = elicitationToFollowup(req, requestId)
    if (!followup) return Promise.resolve({ action: 'decline' })

    emit(run, { type: 'ask-followup', requestId, followup })
    emitServerEvent({
      type: 'conversation:followup',
      conversationId,
      requestId,
      title,
      followup
    })

    return new Promise<AcpElicitationReply>((resolve) => {
      let settled = false
      const settle = (answer: AskFollowupAnswer | null): void => {
        if (settled) return
        settled = true
        pendingFollowups.delete(followup.id)
        emit(run, {
          type: 'ask-followup-resolved',
          requestId,
          followupId: followup.id,
          toolCallId: followup.toolCallId
        })
        emitServerEvent({
          type: 'conversation:followup-resolved',
          conversationId,
          requestId,
          title,
          followupId: followup.id,
          toolCallId: followup.toolCallId
        })
        resolve(answer === null
          ? { action: 'cancel' }
          : {
              action: 'accept',
              content: followupAnswerToElicitationContent(answer, followup.questions)
            })
      }
      pendingFollowups.set(followup.id, { requestId, resolve: settle })
    })
  }

  return {
    requestElicitation,
    releaseAll: () => releaseFollowupsFor(requestId)
  }
}
