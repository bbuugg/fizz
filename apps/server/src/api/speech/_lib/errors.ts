/**
 * 语音相关路由的共用收尾：把服务层的异常翻译成 HTTP 状态 + 中文说明。
 *
 * 路由（provider 清单 / 测试连接）面对的是同一批失败（provider 不存在、没配置、
 * 平台不支持），收在一处免得各写一份、状态码还越写越不一样。
 */
import { jsonError } from '@/lib/server/lib/http'
import {
  SpeechAudioTooLongError,
  SpeechProviderNotConfiguredError,
  SpeechProviderNotFoundError,
  SpeechUnsupportedError
} from '@/lib/server/speech/service'

export function speechErrorResponse(error: unknown): Response {
  if (error instanceof SpeechProviderNotFoundError) return jsonError(404, error.message)
  if (error instanceof SpeechProviderNotConfiguredError) return jsonError(409, error.message)
  if (error instanceof SpeechAudioTooLongError) return jsonError(400, error.message)
  if (error instanceof SpeechUnsupportedError) return jsonError(400, error.message)
  const message = error instanceof Error ? error.message : String(error)
  return jsonError(500, message)
}
