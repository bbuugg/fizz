/**
 * 按链接把远端文件下载到文件管理器的目录里（`POST /api/files/download-url`）。
 *
 * ## 为什么走后台任务
 *
 * 链接那头可能是几百 MB 的镜像 / 视频，下载要跑几分钟。挂在 HTTP 请求上等，用户切个
 * 页面就看不见进度、关掉标签页还会被当成「不要了」—— 所以任务体只认 `AbortSignal`，
 * 取消 / 转到后台由 `background-tasks` 统一管（与 `git clone` 同一条口径）。
 *
 * ## 半成品清理
 *
 * 下载先写 `<目标>.part-<随机>`，**完整落盘后才改名**成目标文件。中途失败 / 取消时
 * 删掉临时文件 —— 用户看到的目录里不会出现一个大小对得上、内容是半截的假文件。
 *
 * 同名默认拒绝（`ConflictError` → 409）：覆盖是不可逆的，必须由用户显式同意。
 */
import { randomUUID } from 'node:crypto'
import { createWriteStream, promises as fs } from 'node:fs'
import { Transform, Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { join } from 'node:path'
import type { BackgroundTaskLogger } from '@/lib/server/background-tasks'
import { ConflictError } from './ops'
import { assertEntryName } from './paths'

/** 日志里只留 origin + pathname：链接的 query / userinfo 里可能带 token，日志会进界面 */
export function safeUrlForLog(raw: string): string {
  try {
    const url = new URL(raw)
    return `${url.origin}${url.pathname}`
  } catch {
    return raw
  }
}

/**
 * 从链接推断一个单层文件名。
 *
 * 取 pathname 的最后一段并解码（`%E4%B8%AD.zip` → `中.zip`）；空路径（`https://a.com/`）
 * 回落到 `download`。Windows 不允许的字符替换成 `_` —— 推断出来的名字不该让整次下载
 * 因为一个 `:` 直接失败（用户手填的名字仍走严格校验）。
 */
export function fileNameFromUrl(raw: string): string {
  const url = new URL(raw)
  const segment = url.pathname.split('/').filter(Boolean).pop() ?? ''
  let name = segment
  try {
    name = decodeURIComponent(segment)
  } catch {
    /* 非法百分号编码：用原串，至少还能落盘 */
  }
  name = name.trim().replace(/[<>:"|?*\u0000-\u001f\\/]/g, '_')
  if (!name || name === '.' || name === '..') return 'download'
  return name
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`
}

async function exists(abs: string): Promise<boolean> {
  try {
    await fs.lstat(abs)
    return true
  } catch {
    return false
  }
}

export interface DownloadUrlOptions {
  url: string
  /** 目标目录（绝对路径，必须已存在） */
  dir: string
  /** 单层文件名 */
  name: string
  overwrite?: boolean
  signal: AbortSignal
  log: BackgroundTaskLogger
  onProgress?: (done: number, total: number) => void
}

/** 下载到 `dir/name`，返回最终绝对路径；失败 / 取消时清掉临时文件 */
export async function downloadUrlToFile(opts: DownloadUrlOptions): Promise<string> {
  const { url, dir, name, overwrite, signal, log } = opts
  assertEntryName(name)
  const target = join(dir, name)
  if (!overwrite && (await exists(target))) {
    throw new ConflictError(`「${name}」已存在`)
  }

  const temp = `${target}.part-${randomUUID().slice(0, 8)}`
  let received = 0
  let loggedAt = 0
  try {
    log(`开始下载 ${safeUrlForLog(url)}`)
    const res = await fetch(url, {
      signal,
      redirect: 'follow',
      headers: { 'user-agent': 'Fizz-FileManager/1.0' }
    })
    if (!res.ok) {
      throw new Error(`下载失败：服务器返回 HTTP ${res.status} ${res.statusText}`.trim())
    }
    if (!res.body) throw new Error('下载失败：响应没有内容')

    const total = res.headers.get('content-encoding') ? 0 : Number(res.headers.get('content-length')) || 0
    opts.onProgress?.(0, total)
    log(total ? `文件大小 ${formatBytes(total)}` : '文件大小未知（按已下载字节显示进度）')

    /*
     * 进度行带 `%`（`已下载 45%（… / …）`）：后台任务日志里含百分号的行会**原地覆盖**，
     * 不会把一个长下载刷成几百行。节流到 500ms，列表轮询也不用跟着每块数据跳。
     */
    const meter = new Transform({
      transform(chunk: Buffer, _enc, callback) {
        received += chunk.length
        opts.onProgress?.(received, total)
        const now = Date.now()
        if (now - loggedAt >= 500) {
          loggedAt = now
          log(
            total
              ? `已下载 ${Math.min(100, Math.floor((received / total) * 100))}%（${formatBytes(received)} / ${formatBytes(total)}）`
              : `已下载 ${formatBytes(received)}`
          )
        }
        callback(null, chunk)
      }
    })

    await pipeline(
      // undici 的 ReadableStream 与 node:stream/web 的结构一致，直接交给 fromWeb
      Readable.fromWeb(res.body as never),
      meter,
      createWriteStream(temp),
      { signal }
    )

    if (overwrite) {
      await fs.rm(target, { force: true })
      await fs.rename(temp, target)
    } else {
      // 同目录硬链接是原子的 no-clobber 提交：目标在下载中被创建也不能覆盖。
      // 不支持硬链接的文件系统直接失败，绝不退回会覆盖的 rename。
      try {
        await fs.link(temp, target)
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'EEXIST') {
          throw new ConflictError(`「${name}」已存在`)
        }
        throw err
      }
      await fs.unlink(temp)
    }
    log(`下载完成：${formatBytes(received)}`)
    return target
  } catch (err) {
    await fs.rm(temp, { force: true }).catch(() => undefined)
    throw err
  }
}
