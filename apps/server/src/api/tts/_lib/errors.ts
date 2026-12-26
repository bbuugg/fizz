/**
 * 语音合成相关路由的共用收尾：把服务层异常翻译成 HTTP 状态 + 中文说明。
 */
import { appLog } from '@fizz/workspace'
import { ttsDiagnostic } from '@/lib/server/tts/diagnostics'
import { jsonError } from '@/lib/server/lib/http'
import {
  TtsRequestFailedError,
  TtsInvalidInputError,
  TtsProviderNotConfiguredError,
  TtsProviderNotFoundError,
  TtsUnsupportedError
} from '@/lib/server/tts/service'

export function ttsErrorResponse(error: unknown): Response {
  if (error instanceof TtsProviderNotFoundError) return jsonError(404, error.message)
  if (error instanceof TtsProviderNotConfiguredError) return jsonError(409, error.message)
  if (error instanceof TtsInvalidInputError) return jsonError(400, error.message)
  if (error instanceof TtsUnsupportedError) return jsonError(400, error.message)
  if (error instanceof TtsRequestFailedError) return jsonError(500, error.message)
  // provider 发现 / 插件启动阶段的异常发生在合成计时之前，也必须进入日志面板。
  const detail = ttsDiagnostic(error)
  appLog.error('tts', '语音合成请求处理失败', detail)
  return jsonError(500, `语音合成请求失败：${detail.split('\n')[0]}（详见日志 → 语音合成）`)
}
