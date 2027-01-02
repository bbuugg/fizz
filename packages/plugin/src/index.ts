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
export { currentPluginCallContext, currentWireCallContext, withPluginCallContext } from './call-context'
export { emitTrace, emitCurrentTrace, hasTraceSubscribers, subscribeTrace, sanitizeTraceData } from './trace'
export type { PluginCallContext, PluginWireCallContext } from './call-context'
export { Service } from './service'
export { Context, Fork, createAppContext } from './context'
export { EventsService } from './services/events'
export { ToolsService } from './services/tools'
export type { ToolOrigin, ToolRegistration, RegisterToolOptions, ResolvedTool, ToolDecorator } from './services/tools'
export { PromptService } from './services/prompt'
export type { PromptSection, PromptSectionOptions, PromptSectionText } from './services/prompt'
export { LocaleService } from './services/locale'
export type { PluginLanguage } from './services/locale'
export { I18nService } from './services/i18n'
export type { PluginMessages } from './services/i18n'
export { validateSettingItem, validateSettingItems, isPluginSettingValue } from './services/ui'
export type {
  PluginConfigInput,
  PluginSettingValue,
  PluginSettingView,
  PluginUiDeclaration,
  PluginUiView,
  UiSettingDependsOn,
  UiSettingItem,
  UiSettingType
} from './services/ui'
export { WorkspaceService } from './services/workspace'
export type { WorkspaceInfo } from './services/workspace'
export { RpcService } from './services/rpc'
export type { RpcCallContext, RpcHandler, RpcHandleOptions } from './services/rpc'
export { PluginStorageService } from './services/storage'
export { PluginDataTransferService } from './services/data-transfer'
export type {
  PluginDataTransferEntry,
  PluginDataTransferExportResult,
  PluginDataTransferHandler,
  PluginDataTransferImportContext,
  PluginDataTransferImportResult
} from './services/data-transfer'
export { PluginStreamService } from './services/stream'
export type { PluginStreamEmitter } from './services/stream'
export { PluginWsService } from './services/ws'
export type { PluginWsConnection, PluginWsHandler, PluginWsRequestInfo } from './services/ws'
export { SessionsService } from './services/sessions'
export type {
  ListConversationsOptions,
  MessageFactsQuery,
  SessionMessageFact,
  SessionsHostBridge
} from './services/sessions'
export { TraceService } from './services/trace'
export type { TraceHostBridge } from './services/trace'
export { createManagedTasks } from './services/task-scheduler'
export type { ManagedPluginTasks, PluginTaskPolicy, PluginTaskRuntime, PluginTaskStart, PluginTasksService } from './services/tasks'
export type { PluginTurnInput, PluginTurnResult, PluginTurnsService } from './services/turns'
export { ModelsService } from './services/models'
export type { PluginModelConfig, PluginModelRegistration } from './services/models'
export { SpeechService } from './services/speech'
export type {
  SpeechAudio,
  SpeechCapabilities,
  SpeechHostContext,
  SpeechInterim,
  SpeechOpenOptions,
  SpeechProviderRegistration,
  SpeechSession
} from './services/speech'
export { TtsService } from './services/tts'
export type {
  TtsCapabilities,
  TtsHostContext,
  TtsProviderRegistration,
  TtsSynthesizeOptions,
  TtsSynthesizedAudio
} from './services/tts'
export { HOOKS, HooksService, hookValue } from './hooks'
export type {
  CompactTriggerInput,
  CompactTriggerListener,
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

export * from './tool-definition'
export * from './api-types'

export * from './plugin-data'
export * from './plugin-palette'
export * from './plugin-diagnostics'
export * from './plugin-task'
export * from './agent-trace'
export * from './speech'
export * from './tts'
export * from './paths'
export * from './widget-types'
