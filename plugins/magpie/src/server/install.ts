/** 下载当前平台的 magpie CLI 二进制，用同 release 的 SHA256SUMS 校验后原子安装。 */
import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { chmod, mkdir, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReleaseInfo } from './binary'

export type InstallPhase = 'downloading' | 'verifying' | 'installing' | 'done' | 'canceled' | 'error'

export interface InstallProgress {
  phase: InstallPhase
  version: string
  asset: string
  bytes: number
  total: number
  message?: string
}

const DOWNLOAD_TIMEOUT_MS = 10 * 60_000

async function expectedHash(release: ReleaseInfo, asset: string, signal?: AbortSignal): Promise<string | null> {
  const url = `https://github.com/yetone/magpie-releases/releases/download/${encodeURIComponent(release.tag)}/SHA256SUMS`
  const response = await fetch(url, { signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15_000)]) : AbortSignal.timeout(15_000) })
  if (!response.ok) return null
  const text = await response.text()
  for (const line of text.split('\n')) {
    const match = line.trim().match(/^([a-f0-9]{64})\s+\*?(.+)$/)
    if (match && match[2]?.trim() === asset) return match[1]
  }
  return null
}

/** 下载并校验后替换目标路径；调用方需先停掉正在使用该文件的进程。 */
export async function installRelease(opts: {
  release: ReleaseInfo
  targetDir: string
  onProgress: (progress: InstallProgress) => void
  signal?: AbortSignal
}): Promise<string> {
  const { release, targetDir, onProgress, signal } = opts
  const asset = release.asset
  const url = release.downloadUrl
  if (!asset || !url) throw new Error(`未找到当前平台的发布资产：${process.platform}/${process.arch}`)
  await mkdir(targetDir, { recursive: true })
  const target = join(targetDir, asset)
  const tmp = `${target}.${process.pid}.${Date.now()}.tmp`
  const report = (phase: InstallPhase, bytes: number, total: number, message?: string) =>
    onProgress({ phase, version: release.latestVersion, asset, bytes, total, ...(message ? { message } : {}) })

  let hash: string | null = null
  signal?.throwIfAborted()
  try {
    report('downloading', 0, 0)
    const timeout = AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS)
    const downloadSignal = signal ? AbortSignal.any([signal, timeout]) : timeout
    const response = await fetch(url, { signal: downloadSignal })
    if (!response.ok || !response.body) throw new Error(`下载失败：HTTP ${response.status} ${response.statusText}`)
    const total = Number.parseInt(response.headers.get('content-length') ?? '0', 10) || 0
    const sha = createHash('sha256')
    let bytes = 0
    let lastReport = 0
    const source = Readable.fromWeb(response.body as import('node:stream/web').ReadableStream)
    const sink = createWriteStream(tmp, { mode: 0o600 })
    await pipeline(source, async function* (chunks) {
      for await (const chunk of chunks) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array)
        sha.update(buf)
        bytes += buf.length
        const now = Date.now()
        if (now - lastReport > 200 || bytes === total) {
          report('downloading', bytes, total)
          lastReport = now
        }
        yield buf
      }
    }, sink, { signal: downloadSignal })

    signal?.throwIfAborted()
    report('verifying', bytes, total)
    hash = await expectedHash(release, asset, signal)
    if (hash && sha.digest('hex') !== hash) throw new Error('SHA-256 校验不通过，已放弃安装')
    // 校验和不可用时不放行：宁可报错也不能装一个未校验的二进制。
    if (!hash) throw new Error('无法获取 SHA256SUMS，已放弃安装')

    signal?.throwIfAborted()
    report('installing', bytes, total)
    if (process.platform !== 'win32') await chmod(tmp, 0o755)
    signal?.throwIfAborted()
    if (process.platform === 'win32') {
      // Windows 上先移到同目录备份，替换失败则恢复；不能先 rm 唯一可运行的旧版本。
      const backup = `${tmp}.bak`
      let backedUp = false
      try { await rename(target, backup); backedUp = true }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
      try {
        signal?.throwIfAborted()
        await rename(tmp, target)
      } catch (error) {
        if (backedUp) {
          try { await rename(backup, target) }
          catch { throw new Error(`安装失败且恢复失败，旧二进制保留在 ${backup}`, { cause: error }) }
        }
        throw error
      }
      if (backedUp) await rm(backup, { force: true }).catch(() => undefined)
    } else {
      // POSIX rename 原子替换；失败时旧文件仍完整存在。
      await rename(tmp, target)
    }
    report('done', bytes, total)
    return target
  } catch (error) {
    await rm(tmp, { force: true }).catch(() => undefined)
    // 取消由调用方统一上报 canceled；这里只上报真正的失败，避免重复终态。
    if (!signal?.aborted) report('error', 0, 0, error instanceof Error ? error.message : String(error))
    throw error
  }
}
