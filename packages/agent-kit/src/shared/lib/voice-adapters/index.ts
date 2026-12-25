/**
 * 语音输入适配器层：浏览器识别（客户端内置）+ 服务端通用适配器（经 WS 交给插件 provider）。
 */
export type {
  VoiceAdapter,
  VoiceSession,
  VoiceSessionCallbacks,
  VoiceStartOptions
} from './types'
export { createBrowserVoiceAdapter } from './browser'
export { createServerVoiceAdapter } from './server'
export {
  resolveVoiceEngine,
  voiceEngineNoneMessage,
  type VoiceEngine,
  type VoiceEngineNoneReason,
  type VoiceEngineSelection
} from './select'
