/**
 * @fizz/plugin：Fizz 的插件元框架（Cordis 风格精简版），TS 源码直接导出
 * （与 contracts / tools / agent 同一模式）。
 *
 * ⚠️ `plugins.yml` 加载器在子路径 `@fizz/plugin/config`（依赖 js-yaml + node:fs），
 * 刻意不从这里导出 —— 免得只想用 Core 的调用方（尤其前端）被迫吃进 Node-only 依赖。
 */
export * from './types'
export { Logger, setPluginLogSink } from './logger'
export type { PluginLogLevel, PluginLogRecord, PluginLogSink } from './logger'
export { Service } from './service'
export { Context, Fork, createAppContext } from './context'
export { EventsService } from './services/events'
export { ToolsService } from './services/tools'
export type { ToolOrigin, ToolRegistration, RegisterToolOptions, ResolvedTool, ToolDecorator } from './services/tools'
export { PromptService } from './services/prompt'
export type { PromptSection, PromptSectionOptions, PromptSectionText } from './services/prompt'
export { LocaleService } from './services/locale'
export type { PluginLanguage } from './services/locale'
export { UiService } from './services/ui'
export type {
  PluginConfigInput,
  PluginSettingView,
  PluginUiDeclaration,
  PluginUiView,
  UiSettingItem,
  UiSettingType
} from './services/ui'
export { WorkspaceService } from './services/workspace'
export type { WorkspaceInfo } from './services/workspace'
export { ConversationService } from './services/conversation'
export type { ConversationEvidence } from './services/conversation'
export { RpcService } from './services/rpc'
export type { RpcCallContext, RpcHandler, RpcHandleOptions } from './services/rpc'
export { PluginStorageService } from './services/storage'
export { PluginStreamService } from './services/stream'
export type { PluginStreamEmitter } from './services/stream'
export { PluginWsService } from './services/ws'
export type { PluginWsConnection, PluginWsHandler, PluginWsRequestInfo } from './services/ws'
export type { PluginTaskRuntime, PluginTaskStart, PluginTasksService } from './services/tasks'
export { ModelsService } from './services/models'
export type { PluginModelConfig, PluginModelRegistration } from './services/models'
export { HOOKS, HooksService, hookValue } from './hooks'
export type {
  ConversationConfirmListener,
  ConversationConfirmPayload,
  ConversationConfirmResolvedListener,
  ConversationConfirmResolvedPayload,
  ConversationFinishedListener,
  ConversationFinishedPayload,
  ConversationFollowupListener,
  ConversationFollowupPayload,
  ConversationFollowupResolvedListener,
  ConversationFollowupResolvedPayload,
  ConversationHookPayload,
  ConversationHookTarget,
  ConversationStartedListener,
  ConversationStartedPayload,
  HookName,
  PromptRenderListener,
  StepContextInput,
  StepContextListener,
  StepTiming,
  ToolCallListener,
  ToolResultListener,
  ToolAnnotationInput,
  ToolAnnotation,
  ToolAnnotateListener,
  TurnFinishListener,
  TurnFinishPayload,
  TurnStartListener,
  TurnStartPayload
} from './hooks'
