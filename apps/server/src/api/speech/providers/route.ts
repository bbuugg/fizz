/**
 * `GET /api/speech/providers` → `SpeechProvidersResult`。
 *
 * 设置页与输入框判断「能用哪个识别服务」的全部依据：插件注册的 provider 清单、当前选择、
 * 扫描 / 挂载插件时的错误。读取时按指纹刷新（插件源码 / 设置值变了会重建）。
 */
import { listSpeechProviders } from '@/lib/server/speech/providers'
import { speechErrorResponse } from '@/app/api/speech/_lib/errors'

export async function GET(): Promise<Response> {
  try {
    return Response.json(await listSpeechProviders())
  } catch (error) {
    return speechErrorResponse(error)
  }
}
