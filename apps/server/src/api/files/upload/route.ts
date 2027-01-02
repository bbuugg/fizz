/**
 * `POST /api/files/upload` —— 上传**一个**文件到目标目录（一次性版；大文件走
 * `/api/files/upload/chunk`，客户端按 `FM_UPLOAD_INLINE_MAX_BYTES` 自动切）。
 *
 * ⚠️ **JSON + base64，禁止 multipart/FormData**：desktop 的 IPC 桥 body 只支持字符串，
 * FormData 会被静默丢成空 body（AGENTS.md 的硬约束）。
 *
 * 一个文件一次请求：客户端按文件循环，进度条才有「第 3 / 共 12 个」可言；上传文件夹时
 * 客户端先把目录建好（`op: mkdir`）再逐个传，路径结构就保住了。
 *
 * 同名不覆盖：默认回 **409**，把「覆盖吗」交给用户（`overwrite: true` 才是显式同意）。
 *
 * ⚠️ `dataBase64` **必须是字符串**：以前写成 `body.dataBase64 ?? ''`，字段缺失时会被
 * 当成「空文件」写出 0 字节并回成功 —— 界面上就是「上传成功、大小是 `-`、打开是坏的」。
 * 空字符串仍然合法（用户真的传了个空文件），缺字段不行。
 */
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { FM_UPLOAD_INLINE_MAX_BYTES } from '@fizz/workspace/upload'
import type { FmOpResult, FmUploadInput } from '@fizz/workspace'
import { describeError, jsonError, parseJsonBody } from '@/app/api/_lib/auth'
import { assertEntryName, normalizeTarget } from '@/lib/server/file-manager/paths'

/** base64 严格形状（允许空串：空文件合法）；`Buffer.from` 对非法字符是宽容解码，会静默产出脏字节 */
const BASE64_RE = /^[A-Za-z0-9+/=\s]*$/

export async function POST(request: Request) {
  const body = await parseJsonBody<FmUploadInput>(request)
  if (!body || typeof body.dir !== 'string' || typeof body.name !== 'string') {
    return jsonError(400, '请求体缺少 dir / name')
  }
  if (typeof body.dataBase64 !== 'string' || !BASE64_RE.test(body.dataBase64)) {
    return jsonError(400, '文件内容不是合法 base64')
  }
  // 先按 base64 长度粗筛（4 字符 ≈ 3 字节），避免为了报一句「太大」先把几百 MB 解出来
  if (body.dataBase64.length > (Math.ceil(FM_UPLOAD_INLINE_MAX_BYTES / 3) + 1) * 4) {
    return jsonError(400, `文件超过一次性上传上限（${FM_UPLOAD_INLINE_MAX_BYTES / 1024 / 1024}MB）`)
  }
  try {
    const dir = normalizeTarget(body.dir)
    const name = assertEntryName(body.name)
    const stat = await fs.stat(dir).catch(() => null)
    if (!stat?.isDirectory()) return jsonError(400, `目标目录不存在：${dir}`)

    const target = join(dir, name)
    const exists = await fs
      .lstat(target)
      .then(() => true)
      .catch(() => false)
    if (exists && body.overwrite !== true) return jsonError(409, `「${name}」已存在`)

    const data = Buffer.from(body.dataBase64, 'base64')
    if (data.length > FM_UPLOAD_INLINE_MAX_BYTES) {
      return jsonError(400, `文件超过一次性上传上限（${FM_UPLOAD_INLINE_MAX_BYTES / 1024 / 1024}MB）`)
    }
    await fs.writeFile(target, data)
    return Response.json({ paths: [target] } satisfies FmOpResult)
  } catch (err) {
    const e = describeError(err)
    return jsonError(e.status, e.message)
  }
}
