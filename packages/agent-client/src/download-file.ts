/**
 * 把远端文件下载到本机：**fetch → blob → `<a download>`**。
 *
 * 为什么不直接给 `<a href download>`：跨域（或 `file://` 页面）上 `download` 属性会被浏览器
 * 忽略，退化成「打开一个新标签页」，用户拿不到文件 —— 必须自己过一道 blob。聊天里的外链图片
 * （`components/ai-elements/markdown-image.tsx`）、工作区文件（`lib/api.ts` 的
 * `downloadWorkspaceFile`）与容器工作台（`flow/node-workbench.tsx`）都走这里，一份实现。
 *
 * 分成 `fetchBlob` + `triggerBlobDownload` 两步而不是一个函数：调用方有时要先看 blob 才能定
 * 文件名（图片按 MIME 猜扩展名），合成一步就得多发一次请求。
 *
 * 默认由浏览器保存 Blob；大文件可传入 write，按响应分块串行写入宿主。
 */
import { getAgentHostOrNull } from './host'

export interface DownloadFileOptions {
  signal?: AbortSignal
  onProgress?: (done: number, total: number) => void
  /** 由调用端负责 close / abort；不传则交给浏览器保存。 */
  write?: (bytes: Uint8Array) => Promise<void>
  /** 请求实现；缺省运行时解析宿主（desktop = IPC 桥，web = `globalThis.fetch`） */
  fetchImpl?: typeof fetch
  /** 额外请求头（工作区媒体要带 Authorization，`<a>` / `<video>` 带不了头） */
  headers?: Record<string, string>
}

/**
 * 拉取失败。**带 HTTP 状态**是有意的：调用方要按 401 走「统一未授权收场」
 * （`lib/api.ts` 的 `fireUnauthorized`），抛裸 `Error` 就分不出来，token 过期时
 * 下载只会静静失败而用户还停在原地。
 */
export class DownloadError extends Error {
  constructor(
    message: string,
    readonly status?: number
  ) {
    super(message)
    this.name = 'DownloadError'
  }
}

/**
 * 默认请求实现：**运行时**解析宿主 —— 与 `lib/api.ts` 的 `hostFetch` 同一套理由
 * （宿主注入可能晚于本模块求值，绑死 `globalThis.fetch` 会让 desktop 打一个不存在的地址）。
 * 刻意自己实现而不是 import 那个：`api.ts` 反过来要用本模块的 `downloadFile`，
 * 两个模块互相 import 会成环。
 */
const defaultFetch: typeof fetch = (input, init) => {
  const host = getAgentHostOrNull()
  const impl = host ? host.fetch : globalThis.fetch
  return impl(input, init)
}

/** 拉一个 URL 成 blob（失败抛 `DownloadError`，消息就是人能读懂的那句） */
export async function fetchBlob(url: string, options: DownloadFileOptions = {}): Promise<Blob> {
  const res = await requestDownload(url, options)
  return res.blob()
}

async function requestDownload(url: string, options: DownloadFileOptions): Promise<Response> {
  options.signal?.throwIfAborted()
  const res = await (options.fetchImpl ?? defaultFetch)(url, {
    // 宿主 fetch 的内部选项，不发到网络，也不改变服务端内容协商。
    ...(options.write ? { fizzStream: true } : {}),
    headers: options.headers, ...(options.signal ? { signal: options.signal } : {})
  })
  if (options.signal?.aborted) {
    await res.body?.cancel().catch(() => undefined)
    options.signal.throwIfAborted()
  }
  if (!res.ok) throw new DownloadError(`下载失败（HTTP ${res.status}）`, res.status)
  return res
}

/** 触发一次「浏览器另存为」；`revoke` 必须延后，Safari 立刻回收会拿不到数据 */
export function triggerBlobDownload(blob: Blob, fileName: string): void {
  const href = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = href
  anchor.download = fileName
  anchor.rel = 'noopener'
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(href), 10_000)
}

/** 拉一个 URL 并存到本机（文件名已知时用；要先看内容定文件名就自己组合上面两步） */
export async function downloadFile(
  url: string,
  fileName: string,
  options: DownloadFileOptions = {}
): Promise<void> {
  const { signal, onProgress, write } = options
  const response = await requestDownload(url, options)
  if (!response.body?.getReader || (!onProgress && !write)) {
    const blob = await response.blob()
    signal?.throwIfAborted()
    if (write) {
      const bytes = new Uint8Array(await blob.arrayBuffer())
      signal?.throwIfAborted()
      await write(bytes)
    } else triggerBlobDownload(blob, fileName)
    onProgress?.(blob.size, blob.size)
    return
  }
  // HTTP 解压后收到的字节数与 Content-Length 不一定一致。
  const total = response.headers.get('content-encoding') ? 0 : Number(response.headers.get('content-length')) || 0
  const reader = response.body.getReader()
  const chunks: BlobPart[] = []
  let done = 0
  const cancel = () => { void reader.cancel().catch(() => undefined) }
  signal?.addEventListener('abort', cancel, { once: true })
  try {
    onProgress?.(0, total)
    while (true) {
      signal?.throwIfAborted()
      const part = await reader.read()
      signal?.throwIfAborted()
      if (part.done) break
      if (write) await write(part.value)
      else chunks.push(part.value)
      done += part.value.byteLength
      onProgress?.(done, total)
    }
    if (total && done !== total) throw new DownloadError(`下载长度不符：预期 ${total} 字节，实际 ${done} 字节`, response.status)
    if (!write) triggerBlobDownload(new Blob(chunks, { type: response.headers.get('content-type') ?? '' }), fileName)
    else if (!done) await write(new Uint8Array())
  } catch (error) {
    cancel()
    throw error
  } finally {
    signal?.removeEventListener('abort', cancel)
    reader.releaseLock()
  }
}
