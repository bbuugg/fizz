/**
 * 通用会话只读查询服务（`ctx.sessions`）。
 *
 * 只把宿主已有的「工作区 / 会话摘要 / 会话详情 / 逐条消息用量与耗时事实 / 模型配置（脱敏）」
 * 原样提供给插件；**不做任何业务聚合、费用估算、指标口径解释** —— 那些全部归宿主的消费方插件自己算。
 *
 * 两种挂载方式共用同一组方法：
 * - `host` 插件直接拿进程内 bridge（同步结果包成 Promise）；
 * - `process` 插件由 `process-host` 把同样的方法经 `ProcessWire` 注入到子进程。
 */
import { Service } from '../service'
import type { Context } from '../context'

type MaybePromise<T> = T | Promise<T>

export interface ListConversationsOptions {
  workspaceId?: string
}

export interface MessageFactsQuery {
  /** 消息 createdAt 下界（含，毫秒时间戳） */
  since?: number
  /** 消息 createdAt 上界（不含，毫秒时间戳） */
  until?: number
  /** 只统计这些会话；缺省为全部会话 */
  conversationIds?: string[]
}

/**
 * 单条消息的可观测事实（扁平字段，便于跨 IPC 传输与二次聚合）。
 * 只搬运落盘字段，不推测缺失值：没有 `usage` 的消息不会伪造 token 计数。
 */
export interface SessionMessageFact {
  id: string
  conversationId: string
  workspaceId: string
  role: 'user' | 'assistant'
  createdAt: number
  backend?: string
  modelId?: string
  inputTokens?: number
  outputTokens?: number
  totalTokens?: number
  cachedInputTokens?: number
  reasoningTokens?: number
  /** 当前上下文占用（优先 usage.contextTokens，退回 contextUsage.used），与累计 inputTokens 不同 */
  contextTokens?: number
  /** 这一轮墙钟耗时（usage.durationMs ?? durationMs）；没有观测到时不写 */
  durationMs?: number
  /** 消息里 tool-call part 的个数 */
  toolCalls: number
  /** 按出现顺序排列的工具名列表（长度等于 toolCalls） */
  toolNames: string[]
  /** 文本 part 字符数合计 */
  textChars: number
}

export interface SessionsHostBridge {
  listWorkspaces(): MaybePromise<AgentWorkspaceLike[]>
  listConversations(options?: ListConversationsOptions): MaybePromise<unknown[]>
  getConversation(id: string): MaybePromise<unknown>
  listMessageFacts(query?: MessageFactsQuery): MaybePromise<SessionMessageFact[]>
}

/** 结构最小约束：避免把 contracts 里的大型领域接口泄漏进方法签名后又被误改。 */
interface AgentWorkspaceLike {
  id: string
  name: string
  path: string
}

export class SessionsService extends Service {
  get name(): string {
    return 'sessions'
  }

  constructor(
    ctx: Context,
    private readonly bridge: SessionsHostBridge
  ) {
    super(ctx)
  }

  async listWorkspaces(): Promise<AgentWorkspaceLike[]> {
    return (await this.bridge.listWorkspaces()) ?? []
  }

  async listConversations<T = unknown>(options: ListConversationsOptions = {}): Promise<T[]> {
    const clean: ListConversationsOptions = {}
    if (typeof options.workspaceId === 'string' && options.workspaceId.trim()) {
      clean.workspaceId = options.workspaceId.trim()
    }
    return ((await this.bridge.listConversations(clean)) ?? []) as T[]
  }

  async getConversation<T = unknown>(id: string): Promise<T | undefined> {
    if (typeof id !== 'string' || !id.trim()) throw new Error('会话 id 不能为空')
    return ((await this.bridge.getConversation(id.trim())) ?? undefined) as T | undefined
  }

  async listMessageFacts(query: MessageFactsQuery = {}): Promise<SessionMessageFact[]> {
    const clean: MessageFactsQuery = {}
    if (typeof query.since === 'number' && Number.isFinite(query.since)) clean.since = query.since
    if (typeof query.until === 'number' && Number.isFinite(query.until)) clean.until = query.until
    if (clean.since !== undefined && clean.until !== undefined && clean.until < clean.since) {
      throw new Error('时间范围上界不能小于下界')
    }
    if (Array.isArray(query.conversationIds)) {
      clean.conversationIds = query.conversationIds
        .filter((id): id is string => typeof id === 'string' && id.length > 0)
        .slice(0, 5000)
    }
    return (await this.bridge.listMessageFacts(clean)) ?? []
  }
}
