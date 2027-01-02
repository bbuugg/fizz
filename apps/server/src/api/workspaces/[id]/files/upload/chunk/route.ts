/**
 * 分片上传工作区文件：POST /api/workspaces/:id/files/upload/chunk（body: FsUploadChunkInput）。
 *
 * 超过一次性上传上限（`FS_UPLOAD_MAX_BYTES`）的文件由客户端切成 `FS_UPLOAD_CHUNK_BYTES`
 * 的片串行发过来。协议与文件管理器的 `/api/files/upload/chunk` 同一套语义：
 * - `index === 0` → 截断创建（并在这里判同名冲突 / overwrite）；
 * - 其余 → 追加；最后一片按 `totalBytes` 核对大小，不符就删掉写坏的文件。
 *
 * ⚠️ 服务端**无状态**（不持有跨请求会话）：校验不了分片顺序，客户端必须串行发；
 * `index > 0` 时目标文件必须已经存在，否则直接判顺序错误。
 *
 * 本地工作区直接写 fs；远端工作区走 SFTP 的 appendFile（`index === 0` 的 `'w'` 截断、
 * 其余 `'a'` 追加，且首片会建好父目录前先校验父目录存在）。
 */
import { promises as fs } from 'node:fs'
import { FS_UPLOAD_CHUNK_BYTES } from '@fizz/workspace/upload'
import type { FsUploadChunkInput } from '@fizz/workspace'
import { describeError, jsonError, parseJsonBody } from '@/app/api/_lib/auth'
import { domain } from '@/lib/server/state'
import { invalidateWorkspaceFileIndex } from '@/lib/workspace-file-index'
import { workspaceFilesBackend } from '@/lib/workspace-files'
import { sftpService } from '@/lib/server/ssh/sftp'
import { resolveRemoteWorkspacePath } from '@/lib/server/ssh/workspace-backend'

/** base64 严格形状（允许空串：零字节文件的首片就是空串） */
const BASE64_RE = /^[A-Za-z0-9+/=\s]*$/
/** 解码前先按 base64 字符数卡住单片大小，避免构造超大 Buffer */
const MAX_BASE64_LENGTH = Math.ceil(FS_UPLOAD_CHUNK_BYTES / 3) * 4

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
): Promise<Response> {
  const { id } = await params
  const workspace = domain.getWorkspace(id)
  if (!workspace) return jsonError(404, '工作区不存在')
  const backend = workspaceFilesBackend(workspace)

  const body = await parseJsonBody<FsUploadChunkInput>(request)
  if (!body) return jsonError(400, '缺少请求体')
  const rel = typeof body.path === 'string' ? body.path.trim() : ''
  if (!rel) return jsonError(400, '缺少 path')
  if (rel.endsWith('/') || rel.endsWith('\\')) return jsonError(400, 'path 必须是文件路径')
  const index = Number(body.index)
  if (!Number.isInteger(index) || index < 0) return jsonError(400, 'index 必须是非负整数')
  if (typeof body.dataBase64 !== 'string' || !BASE64_RE.test(body.dataBase64)) {
    return jsonError(400, '分片内容不是合法 base64')
  }
  if (body.dataBase64.length > MAX_BASE64_LENGTH) {
    return jsonError(
      400,
      `单个分片超过上限（${FS_UPLOAD_CHUNK_BYTES / 1024 / 1024}MB）`
    )
  }
  const totalBytes = Number(body.totalBytes)
  if (!Number.isSafeInteger(totalBytes) || totalBytes < 0) {
    return jsonError(400, 'totalBytes 必须是非负整数')
  }
  if (typeof body.last !== 'boolean') return jsonError(400, 'last 必须是布尔值')
  const bytes = Buffer.from(body.dataBase64, 'base64')
  if (bytes.length === 0 && index !== 0) return jsonError(400, '分片内容为空')
  if (bytes.length > FS_UPLOAD_CHUNK_BYTES) {
    return jsonError(
      400,
      `单个分片超过上限（${FS_UPLOAD_CHUNK_BYTES / 1024 / 1024}MB）`
    )
  }

  let abs: string
  try {
    abs = backend.resolve(rel)
  } catch {
    return jsonError(403, '路径越界')
  }

  const existing = await backend.stat(abs).catch(() => null)
  if (index === 0) {
    if (existing?.type === 'file' && body.overwrite !== true) {
      return jsonError(409, `已存在同名文件：${rel.split('/').pop() ?? rel}`)
    }
    const parent = await backend.stat(backend.dirname(abs)).catch(() => null)
    if (!parent || parent.type !== 'dir') return jsonError(400, '目标文件夹不存在')
  } else if (!existing || existing.type !== 'file') {
    return jsonError(400, `分片顺序错误：目标文件「${rel}」不存在，请从头重传`)
  }

  try {
    if (backend.kind === 'local') {
      if (index === 0) await fs.writeFile(abs, bytes)
      else await fs.appendFile(abs, bytes)
    } else {
      const hostId = workspace.remote?.hostId
      if (!hostId) return jsonError(400, '远端工作区缺少主机信息')
      // stat 的错误可能在存在性探测时被吞掉；写入前必须独立校验真实路径。
      const checked = await resolveRemoteWorkspacePath(hostId, backend.root, abs)
      await sftpService.appendFile(
        hostId,
        backend.dirname(checked),
        backend.basename(checked),
        bytes,
        { index }
      )
    }
  } catch (err) {
    const e = describeError(err)
    return jsonError(e.status, `写入失败：${e.message}`)
  }

  if (body.last) {
    const done = await backend.stat(abs).catch(() => null)
    if (!done || done.type !== 'file' || done.size !== totalBytes) {
      await backend.remove(abs, { force: true }).catch(() => undefined)
      return jsonError(
        400,
        `上传不完整（写入 ${done?.size ?? 0} / 应为 ${totalBytes} 字节），已删除这份文件，请重传`
      )
    }
    invalidateWorkspaceFileIndex(id)
  }
  return new Response(null, { status: 204 })
}
