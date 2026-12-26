/**
 * 通用会话续轮端口（`ctx.turns`）：插件在后台任务里复用正常对话链路跑一轮。
 *
 * 宿主保留所有硬闸：本机内置 Agent、完全访问权限、已选模型、插件仍启用、无活动轮次、
 * 待发送队列为空、用户消息优先、取消 / 降权立即中止；插件只提供本轮文本与可选的本轮
 * 挂载能力（工具 / 提示词），并拿到本轮结束原因、用量与是否被用户打断。
 */
import type { Plugin } from '../types'

export interface PluginTurnInput {
  conversationId: string
  text: string
  /** 仅本轮额外挂载的插件（如任务专用提示词与工具） */
  plugin?: Plugin
  maxOutputTokens?: number
  signal?: AbortSignal
  /**
   * 新任务 / 用户明确恢复后的首轮：把「用户消息基线」重置为当前最后一条用户消息，
   * 不把启动前已有的用户消息当成执行中的插话。
   */
  resetUserBaseline?: boolean
}

export interface PluginTurnResult {
  finishReason: string
  permissionMode: string
  tokens: number
  userIntervened: boolean
}

export interface PluginTurnsService {
  /** 现查这个会话此刻能否继续跑一轮（会话 / 工作区 / 权限 / 模型 / 插件启用 / 无活动轮次 / 队列为空） */
  validate(conversationId: string): Promise<void>
  /** 跑一轮；被用户消息 / 权限变化 / 取消打断时在结果或异常里体现 */
  run(input: PluginTurnInput): Promise<PluginTurnResult>
}
