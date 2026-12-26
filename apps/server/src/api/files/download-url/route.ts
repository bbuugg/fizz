/**
 * `POST /api/files/download-url` —— 让**服务端**按链接下载文件到指定目录。
 *
 * 与浏览器「另存为」的区别：东西直接落在跑服务端那台机器上，几 GB 的镜像也不经过
 * 渲染进程内存。这趟下载同时是一条**后台任务**（见 `background-tasks.ts`）：
 *
 * - 默认等它出结果，按老样子回最终路径 / 错误；
 * - `background: true` 或收到 `POST /api/background-tasks/:id/detach` 时立刻回
 *   `{ detached: true, taskId }`，下载继续跑，进度留在状态栏；
 * - 被取消时回 **200 + `{ canceled: true }`**：取消是正常结局，不该弹红条。
 *
 * ⚠️ 表单错误（链接不是 http / 目标目录不存在 / 同名文件）在登记之前就回 4xx，
 * 别往任务列表里塞一条「失败的下载」。
 */
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import type { FmDownloadUrlInput, FmDownloadUrlResult, FmOpResult } from '@fizz/contracts/agent-api'
import { describeError, jsonError, parseJsonBody } from '@/app/api/_lib/auth'
import { startBackgroundTask } from '@/lib/server/background-tasks'
import { ConflictError } from '@/lib/server/file-manager/ops'
import { assertEntryName, normalizeTarget } from '@/lib/server/file-manager/paths'
import { downloadUrlToFile, fileNameFromUrl, safeUrlForLog } from '@/lib/server/file-manager/download-url'

export async function POST(request: Request) {
  const body = await parseJsonBody<FmDownloadUrlInput>(request)
  if (!body || typeof body.url !== 'string' || typeof body.dir !== 'string') {
    return jsonError(400, '请求体缺少 url / dir')
  }
  const rawUrl = body.url.trim()
  if (!rawUrl) return jsonError(400, '链接不能为空')

  let url: URL
  try {
    url = new URL(rawUrl)
  } catch {
    return jsonError(400, '链接格式不正确')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return jsonError(400, '只支持 http / https 链接')
  }

  let dir: string
  let name: string
  let target: string
  try {
    dir = normalizeTarget(body.dir)
    const stat = await fs.stat(dir).catch(() => null)
    if (!stat?.isDirectory()) return jsonError(400, `目标目录不存在：${dir}`)

    name = body.name?.trim() ? assertEntryName(body.name) : fileNameFromUrl(rawUrl)
    target = join(dir, name)
    const taken = await fs
      .lstat(target)
      .then(() => true)
      .catch(() => false)
    if (taken && body.overwrite !== true) return jsonError(409, `「${name}」已存在`)
  } catch (err) {
    const e = describeError(err)
    return jsonError(e.status, e.message)
  }

  const task = startBackgroundTask({
    ...(body.taskId?.trim() ? { id: body.taskId.trim() } : {}),
    kind: 'file-download',
    title: `下载 ${name}`,
    detail: target,
    run: async (signal, log, onProgress) => {
      log(`来源 ${safeUrlForLog(rawUrl)}`)
      const path = await downloadUrlToFile({
        url: rawUrl,
        dir,
        name,
        ...(body.overwrite === true ? { overwrite: true } : {}),
        signal,
        onProgress,
        log
      })
      return { value: path, summary: { path } }
    }
  })

  if (body.background) {
    task.detach()
    const result: FmDownloadUrlResult = { detached: true, taskId: task.id }
    return Response.json(result, { status: 202 })
  }

  const outcome = await task.wait()
  if (outcome.detached) {
    const result: FmDownloadUrlResult = { detached: true, taskId: task.id }
    return Response.json(result, { status: 202 })
  }
  if (outcome.status === 'canceled') {
    const result: FmDownloadUrlResult = { canceled: true }
    return Response.json(result)
  }
  if (outcome.status === 'failed') {
    if (outcome.errorObject instanceof ConflictError) {
      return jsonError(409, outcome.errorObject.message)
    }
    const e = describeError(outcome.errorObject)
    return jsonError(e.status, e.message)
  }
  return Response.json({ paths: [String(outcome.value ?? target)] } satisfies FmOpResult)
}
