// 不加入 isPublicPath：工作区图片和网页截图必须走当前连接鉴权。
import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { resolveDataDir } from '@fizz/workspace'
import { jsonError } from '@/app/api/_lib/auth'
import { mediaResponse, mimeOf } from '@/lib/server/lib/media'

export async function GET(request: Request, { params }: { params: Promise<{ name: string }> }) {
  const { name } = await params
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|gif|webp)$/.test(name)) return jsonError(400, '非法图片名')
  const file = join(resolveDataDir(), 'chat-images', name)
  const info = await stat(file).catch(() => null)
  if (!info?.isFile()) return jsonError(404, '图片不存在')
  const result = mediaResponse(file, mimeOf(file), info.size, request.headers.get('range'), request.method)
  result.headers.set('cache-control', 'private, no-store')
  result.headers.set('x-content-type-options', 'nosniff')
  return result
}
