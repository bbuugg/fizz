/**
 * 会话证据服务（`ctx.conversation`）：把「这一轮可回溯的原始证据」交给插件。
 *
 * ## 为什么需要它
 *
 * 上下文压缩会把早期的工具输出压成摘要，模型要想「刚才那个报错说什么」就得有工具按
 * `messageId` / `toolCallId` 把原文找回来（现由内置插件 `plugins/conversation-history`
 * 提供 `history_search` / `history_read`）。但证据只有引擎拿得到 —— 压缩前的完整历史
 * （`evidenceHistory`）与本轮已经发生的工具过程（`liveEvidence`）都在 `runAgent` 内部，
 * 插件的 ctx 里没有会话历史。所以引擎把它挂成服务，插件只负责工具 schema 与检索/分页。
 *
 * ## 边界（刻意很小）
 *
 * 只读、只覆盖**当前会话**：没有「按会话 id 取历史」的能力，插件不可能借它翻别的会话。
 * 至于证据内容本身 —— 它已经是用户与模型的对话原文，与插件能读到的工具入参/结果同级。
 *
 * 提供时机：`runAgent` 挂载本轮装配产物时 set（见 `@fizz/agent` 的 `mountAssembly`），
 * 所以设置页那次 inspect、长驻 context 都没有 —— 声明 `inject: ['conversation']` 的
 * 插件在那里会被推迟（见 context.ts 的依赖注入说明）。
 */
import { Service } from '../service'
import type { Context } from '../context'

/** 一条可被 id 找回的原始证据（文本片段或一次工具调用的入参 / 输出） */
export interface ConversationEvidence {
  /** 它属于哪条消息（`history_read` 的 messageId） */
  messageId: string
  /** 工具调用 id（只有工具相关的条目有；跨轮落盘后仍稳定） */
  toolCallId?: string
  /** 证据正文（已序列化） */
  text: string
}

export class ConversationService extends Service {
  constructor(
    ctx: Context,
    private readonly source: () => readonly ConversationEvidence[]
  ) {
    super(ctx)
  }

  get name(): string {
    return 'conversation'
  }

  /**
   * 当前会话的全部证据（**每次都现取**）。
   *
   * 不在这里缓存：本轮新发生的工具调用要在它自己完成后立刻可被检索到
   * （`liveEvidence` 是同一个对象、边跑边补），缓存一份旧快照会让模型搜不到刚跑完的命令。
   */
  evidence(): readonly ConversationEvidence[] {
    return this.source()
  }
}
