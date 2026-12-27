/**
 * `GET /api/files/archive?path=` —— 列压缩包条目（ZIP / TAR 家族 / GZIP / XZ / BZIP2）。
 *
 * ZIP 随机读取中央目录，TAR 家族按流扫描（压缩过的 TAR 仍需解码，但不写盘）。
 * 单流只返回合成条目。真正的解压由文件操作后台任务执行。
 */
import { describeError, jsonError } from '@/app/api/_lib/auth'
import { listArchive } from '@/lib/server/file-manager/archive'
import { normalizeTarget } from '@/lib/server/file-manager/paths'

export async function GET(request: Request) {
  const url = new URL(request.url)
  try {
    const abs = normalizeTarget(url.searchParams.get('path'))
    const { format, entries } = await listArchive(abs)
    // 列表要回给浏览器，条目太多就截断（界面上只需要「里面大概有什么」）
    const limited = entries.slice(0, 5000)
    return Response.json({
      path: abs,
      format,
      entries: limited,
      ...(entries.length > limited.length ? { truncated: true } : {})
    })
  } catch (err) {
    const e = describeError(err)
    return jsonError(e.status, e.message)
  }
}
