/**
 * `POST /api/files/upload/chunk` —— 上传**一个分片**（大文件走这条，小文件仍可走
 * `/api/files/upload` 一次性传）。
 *
 * 为什么需要它：整文件 base64 在 700MB 这种量级上不可行 —— 转出来近 1GB 的单个字符串，
 * 超过 V8 的字符串上限，客户端 `FileReader` 直接失败；即便发出去，服务端也要把整份内容
 * 读进内存。分片后每次只搬运 `FM_UPLOAD_CHUNK_BYTES`。
 *
 * 协议与 `/api/sftp/upload/chunk` 同一套语义（**JSON + base64**，禁止 multipart）：
 * - `index === 0` → 截断创建（并在此时判同名冲突 / 覆盖）；
 * - 其余 → 追加。服务端**无状态**，校验不了顺序，客户端必须串行发。
 *
 * ⚠️ 与一次性上传相比多的两道保险：
 * 1. `index > 0` 时目标文件必须已经存在 —— 前一片失败后直接追加，会把缺口藏在文件
 *    中间（大小看起来还差不多），从日志里完全看不出异常；
 * 2. 最后一片落地后按 `totalBytes` 核对大小，不符就**删掉**这份写坏的文件并报错 ——
 *    宁可让用户重传，也不给一个「显示成功、打开是坏的」文件。
 */
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { FM_UPLOAD_CHUNK_BYTES } from '@fizz/workspace/upload'
import type { FmOpResult, FmUploadChunkInput } from '@fizz/workspace'
import { describeError, jsonError, parseJsonBody } from '@/app/api/_lib/auth'
import { assertEntryName, normalizeTarget } from '@/lib/server/file-manager/paths'

/** base64 严格形状（允许空串：零字节文件的首片就是空串）；`Buffer.from` 对非法字符是宽容解码，会静默产出脏字节 */
const BASE64_RE = /^[A-Za-z0-9+/=\s]*$/
/** 4MB 原始字节对应的最大 base64 字符数（解码前先卡住，避免构造超大 Buffer） */
const MAX_BASE64_LENGTH = Math.ceil(FM_UPLOAD_CHUNK_BYTES / 3) * 4

/** 单片上限的可读提示（4MB） */
function chunkLimitLabel(): string {
  return `${FM_UPLOAD_CHUNK_BYTES / 1024 / 1024}MB`
}

export async function POST(request: Request): Promise<Response> {
  const body = await parseJsonBody<FmUploadChunkInput>(request)
  if (!body || typeof body.dir !== 'string' || typeof body.name !== 'string') {
    return jsonError(400, '请求体缺少 dir / name')
  }
  const index = Number(body.index)
  if (!Number.isInteger(index) || index < 0) return jsonError(400, 'index 必须是非负整数')
  if (typeof body.dataBase64 !== 'string' || !BASE64_RE.test(body.dataBase64)) {
    return jsonError(400, '分片内容不是合法 base64')
  }
  // 必须在 Buffer.from 之前检查：Buffer.from 会先按输入大小分配内存，
  // 仅在解码后检查 bytes.length 已经来不及防止超大请求造成内存压力。
  if (body.dataBase64.length > MAX_BASE64_LENGTH) {
    return jsonError(400, `单个分片超过上限（${chunkLimitLabel()}）`)
  }
  const totalBytes = Number(body.totalBytes)
  if (!Number.isInteger(totalBytes) || totalBytes < 0) {
    return jsonError(400, 'totalBytes 必须是非负整数')
  }
  const bytes = Buffer.from(body.dataBase64, 'base64')
  // 空片只在 index 0 合法：零字节文件就靠那一片空片把文件建出来
  if (bytes.length === 0 && index !== 0) return jsonError(400, '分片内容为空')
  if (bytes.length > FM_UPLOAD_CHUNK_BYTES) {
    return jsonError(400, `单个分片超过上限（${chunkLimitLabel()}）`)
  }

  try {
    const dir = normalizeTarget(body.dir)
    const name = assertEntryName(body.name)
    const dirStat = await fs.stat(dir).catch(() => null)
    if (!dirStat?.isDirectory()) return jsonError(400, `目标目录不存在：${dir}`)

    const target = join(dir, name)
    const exists = await fs
      .lstat(target)
      .then(() => true)
      .catch(() => false)

    if (index === 0) {
      if (exists && body.overwrite !== true) return jsonError(409, `「${name}」已存在`)
      await fs.writeFile(target, bytes)
    } else {
      if (!exists) {
        return jsonError(400, `分片顺序错误：目标文件「${name}」不存在，请从头重传`)
      }
      await fs.appendFile(target, bytes)
    }

    if (body.last === true) {
      const stat = await fs.stat(target)
      if (stat.size !== totalBytes) {
        await fs.rm(target, { force: true })
        return jsonError(
          400,
          `上传不完整（写入 ${stat.size} / 应为 ${totalBytes} 字节），已删除这份文件，请重传`
        )
      }
    }
    return Response.json({ paths: [target] } satisfies FmOpResult)
  } catch (err) {
    const e = describeError(err)
    return jsonError(e.status, e.message)
  }
}
