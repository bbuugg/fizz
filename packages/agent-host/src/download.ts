/** 桌面下载：每次 IPC 只拉一片，写入同目录临时文件，成功后才替换目标。 */
import { randomUUID } from 'node:crypto'
import { open, rename, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'

export function pullBody(stream: ReadableStream<Uint8Array>) {
  const reader = stream.getReader()
  // ZIP 等响应可能一次吐出整个 Buffer。不要让 IPC 克隆超大底层 ArrayBuffer。
  const limit = 1024 * 1024
  let pending: Uint8Array | undefined
  return {
    async read(): Promise<Uint8Array | null> {
      if (!pending) {
        const part = await reader.read()
        if (part.done) return null
        pending = part.value
      }
      const chunk = pending.subarray(0, limit)
      pending = pending.length > limit ? pending.subarray(limit) : undefined
      return chunk.buffer.byteLength === chunk.length ? chunk : new Uint8Array(chunk)
    },
    cancel: () => reader.cancel()
  }
}

export async function createDownload(target: string) {
  const temp = join(dirname(target), `.fizz-${randomUUID()}.part`)
  const file = await open(temp, 'wx', 0o600)
  return {
    write: (bytes: Uint8Array) => file.writeFile(bytes),
    async finish(commit: boolean) {
      // close 等待在途写入；窗口销毁、写盘失败、改名失败均只清理临时文件。
      let saved = false
      try {
        await file.close()
        if (commit) {
          await rename(temp, target)
          saved = true
        }
      } finally {
        if (!saved) await rm(temp, { force: true })
      }
    }
  }
}
