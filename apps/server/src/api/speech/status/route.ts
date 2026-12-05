/**
 * `GET /api/speech/status` → `SpeechStatus`。
 *
 * 设置页打开时、输入框第一次要显示麦克风时都会问一次：这台机器能不能跑本机转写、
 * 选了哪个模型、装没装、本进程有没有已经加载、正在下载多少。
 */
import { speechStatus } from '@/lib/server/speech/service'
import { speechErrorResponse } from '@/app/api/speech/_lib/errors'

export async function GET(): Promise<Response> {
  try {
    return Response.json(await speechStatus())
  } catch (error) {
    return speechErrorResponse(error)
  }
}
