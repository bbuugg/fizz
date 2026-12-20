/** 通用会话任务端口。只由受信宿主提供；插件不得自己 import server 或拼 HTTP。 */
import type { PluginConversationTask, PluginTaskLimits } from '@fizz/contracts'
import type { Plugin } from '../types'

export interface PluginTaskRuntime {
  readonly signal: AbortSignal
  snapshot(): PluginConversationTask
  checkpoint(data: unknown): Promise<void>
  log(message: string): void
  /** 复用正常对话链路；插件只声明本轮额外挂的能力。硬限制与权限仍由宿主裁决。 */
  turn(text: string, plugin?: Plugin): Promise<void>
  finish(status: 'completed' | 'waiting' | 'paused', reason: string): Promise<void>
}
export interface PluginTaskStart {
  id: string
  conversationId: string
  kind: string
  title: string
  data: unknown
  limits: PluginTaskLimits
  authorized: boolean
}
export interface PluginTasksService {
  define(kind: string, run: (task: PluginTaskRuntime) => Promise<void>): void
  get(conversationId: string): PluginConversationTask | null
  start(input: PluginTaskStart): Promise<PluginConversationTask>
  control(conversationId: string, id: string, action: 'pause' | 'resume' | 'stop', authorized?: boolean): Promise<PluginConversationTask>
}
