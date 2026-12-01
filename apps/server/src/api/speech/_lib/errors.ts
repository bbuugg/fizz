/**
 * 语音相关路由的共用收尾：把服务层的异常翻译成 HTTP 状态 + 中文说明。
 *
 * 三条路由（状态 / 清单 / 下载 / 删除）面对的是同一批失败（模型没下、平台不支持、
 * 已有一次转写在跑、id 认不出），收在一处免得各写一份、状态码还越写越不一样。
 */
import { jsonError } from '@/lib/server/lib/http'
import {
  SpeechBusyError,
  SpeechModelMissingError,
  SpeechModelNotFoundError,
  SpeechUnsupportedError
} from '@/lib/server/speech/service'
import { SpeechDownloadCancelledError } from '@/lib/server/speech/model-store'

export function speechErrorResponse(error: unknown): Response {
  if (error instanceof SpeechModelNotFoundError) return jsonError(404, error.message)
  if (error instanceof SpeechModelMissingError) return jsonError(409, error.message)
  if (error instanceof SpeechBusyError) return jsonError(409, error.message)
  if (error instanceof SpeechUnsupportedError) return jsonError(400, error.message)
  if (error instanceof SpeechDownloadCancelledError) return jsonError(409, error.message)
  const message = error instanceof Error ? error.message : String(error)
  return jsonError(500, message)
}
