/**
 * 语音模型的文件管理：下载（带进度 / 可取消 / sha256 校验）、删除、安装判定。
 *
 * ## 位置
 *
 * `<数据目录>/speech/models/`（`resolveDataDir()` = `FIZZ_DATA_DIR` 或 `~/.fizz-server`）。
 * 与对话数据放一起而不是放临时目录：模型是**用户自己点的下载**，重装应用之外的清理
 * 都该由用户决定；临时目录会被系统定期清掉，等于每次开机重下 700MB。
 *
 * ## 为什么边下边算哈希
 *
 * 文件都在 700MB 量级，下完再整份读一遍算 sha256 是白白多扫一遍磁盘。`write` 的同时
 * 喂给 hash，收尾比对一次即可；不一致就删掉半成品并报错（**绝不留下坏文件**：
 * 半份 GGUF 能让原生层崩在 dlopen 之后，那种崩溃没有可读的错误）。
 *
 * ## 为什么不落 `.part` 之外的临时名
 *
 * 下载中的文件叫 `<filename>.part`，`isInstalled` 只认正式文件名 —— 于是「下到一半
 * 被杀」「取消」都不会被误判成已安装。
 */
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, open, rename, stat, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import type { SpeechDownloadProgress } from '@fizz/contracts'
import { resolveDataDir } from '@fizz/workspace'
import { speechModelUrl, type SpeechModelDefinition } from './catalog'

/** 语音数据根目录（模型 + 之后可能有的缓存） */
export function speechRootDir(): string {
  return join(resolveDataDir(), 'speech')
}

/** 模型文件的落点目录 */
export function speechModelsDir(): string {
  return join(speechRootDir(), 'models')
}

/** 某个模型在本机的文件路径（不保证存在） */
export function speechModelFile(model: SpeechModelDefinition): string {
  return join(speechModelsDir(), model.filename)
}

/** 正在下载时的临时文件 */
function partFile(model: SpeechModelDefinition): string {
  return `${speechModelFile(model)}.part`
}

/** 下载进度回调（服务端把它收进 status 里给设置页轮询） */
export type SpeechDownloadListener = (progress: SpeechDownloadProgress) => void

/**
 * 判断模型是否已安装：只比**文件大小**，不算哈希。
 *
 * 状态接口每次打开设置页都会被问一遍，对 700MB 文件算 sha256 要好几百毫秒；
 * 大小对上就意味着「这是我们自己下的那一份」（下载写的是 `.part` + rename，
 * 校验过的文件才 rename 过来）。
 */
export async function isSpeechModelInstalled(model: SpeechModelDefinition): Promise<boolean> {
  try {
    const info = await stat(speechModelFile(model))
    return info.isFile() && info.size === model.size
  } catch {
    return false
  }
}

/** 已安装时返回文件绝对路径，否则 null（推理进程要它） */
export async function installedSpeechModelPath(
  model: SpeechModelDefinition
): Promise<string | null> {
  return (await isSpeechModelInstalled(model)) ? speechModelFile(model) : null
}

/** 校验一份文件的 sha256（只给排障 / 测试用；正常路径在下边流式算） */
export async function hashSpeechModelFile(model: SpeechModelDefinition): Promise<string> {
  const hash = createHash('sha256')
  await new Promise<void>((resolve, reject) => {
    const stream = createReadStream(speechModelFile(model))
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('error', reject)
    stream.on('end', () => resolve())
  })
  return hash.digest('hex')
}

/** 删掉模型文件（不存在也算成功）与它的半成品 */
export async function removeSpeechModel(model: SpeechModelDefinition): Promise<void> {
  await Promise.all([
    unlink(speechModelFile(model)).catch(() => undefined),
    unlink(partFile(model)).catch(() => undefined)
  ])
}

/**
 * 下载一个模型。
 *
 * `signal` abort 时：中止读取、删掉半成品、抛一个 `SpeechDownloadCancelled` 名字的错
 * （服务端据此回「已取消」而不是「下载失败」）。
 *
 * 进度回调按「至少 0.25% 变一次」节流：不节流的话 700MB 会触发上万次 setState。
 */
export async function downloadSpeechModel(
  model: SpeechModelDefinition,
  options: { signal: AbortSignal; onProgress?: SpeechDownloadListener }
): Promise<void> {
  const { signal, onProgress } = options
  await mkdir(speechModelsDir(), { recursive: true })
  const temp = partFile(model)
  const target = speechModelFile(model)
  const url = speechModelUrl(model)

  const response = await fetch(url, { signal, redirect: 'follow' })
  if (!response.ok || !response.body) {
    throw new Error(`下载失败（HTTP ${response.status}）：${url}`)
  }
  const total = Number(response.headers.get('content-length')) || model.size

  const file = await open(temp, 'w')
  const hash = createHash('sha256')
  let received = 0
  let lastPercent = -1
  const report = (): void => {
    const percent = total > 0 ? Math.min(100, Math.floor((received / total) * 100)) : 0
    if (percent === lastPercent) return
    lastPercent = percent
    onProgress?.({ receivedBytes: received, totalBytes: total, percent })
  }
  report()

  try {
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      if (signal.aborted) throw new SpeechDownloadCancelledError(model.id)
      const buffer = Buffer.from(chunk)
      hash.update(buffer)
      await file.write(buffer)
      received += buffer.byteLength
      report()
    }
    await file.close()

    if (signal.aborted) throw new SpeechDownloadCancelledError(model.id)
    if (received !== model.size) {
      throw new Error(
        `下载不完整：期望 ${model.size} 字节，实到 ${received} 字节（${model.filename}）`
      )
    }
    const digest = hash.digest('hex')
    if (digest !== model.sha256) {
      throw new Error(
        `校验失败：${model.filename} 的 sha256 与目录不一致（可能是仓库被改动或下载被劫持）`
      )
    }
    await rename(temp, target)
    onProgress?.({ receivedBytes: total, totalBytes: total, percent: 100 })
  } catch (error) {
    await file.close().catch(() => undefined)
    await unlink(temp).catch(() => undefined)
    throw error
  }
}

/** 用户主动取消下载（与网络失败区分开：路由层据此回「已取消」而不是 500） */
export class SpeechDownloadCancelledError extends Error {
  constructor(modelId: string) {
    super(`已取消下载：${modelId}`)
    this.name = 'SpeechDownloadCancelledError'
  }
}
