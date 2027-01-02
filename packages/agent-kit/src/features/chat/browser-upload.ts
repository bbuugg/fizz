/**
 * 浏览器面板的文件上传编排：分片串行发给后端，单片失败就停下并取消服务端已收分片。
 *
 * 单独成文件（与 `file-transfer/engine.ts` 同一条思路）：不依赖组件生命周期，node 环境里
 * 用假 `request` / `readChunk` 就能测「严格串行」「最后一片 last」「失败发 cancel」。
 */
import { BROWSER_UPLOAD_CHUNK_BYTES } from '@fizz/workspace/browser-types'
import { planUploadChunks } from '@fizz/agent-kit/shared/lib/file-transfer/plan'
import type { RequestBrowser } from './use-browser-session'

export interface UploadBrowserFileInput {
  /** filechooser 的 chooser id */
  id: number
  name: string
  mime: string
  size: number
  /** 读取 [start, end) 的纯 base64（不要 data URL 前缀） */
  readChunk: (start: number, end: number) => Promise<string>
  request: RequestBrowser
  onProgress?: (sentBytes: number) => void
}

/**
 * 分片发送一个文件；返回是否成功。
 *
 * ⚠️ **必须串行 `for` + `await`**：服务端按 `index` 严格递增校验并写入预分配的整文件
 * buffer，并发下发会被判 Invalid upload 或写乱序。失败时 `request` 已经 toast 过原因，
 * 这里返回 false；不再抛错让调用方重复提示。
 */
export async function uploadBrowserFile(input: UploadBrowserFileInput): Promise<boolean> {
  const { id, name, mime, size, readChunk, request, onProgress } = input
  const plan = planUploadChunks(size, BROWSER_UPLOAD_CHUNK_BYTES)
  let done = false
  try {
    for (const part of plan) {
      const data = await readChunk(part.start, part.end)
      const result = await request({
        op: 'upload',
        id,
        name,
        mime,
        size,
        index: part.index,
        data,
        last: part.index === plan.length - 1
      })
      if (!result.uploaded) return false
      onProgress?.(part.end)
    }
    done = true
    return true
  } finally {
    if (!done) await request({ op: 'uploadCancel', id }).catch(() => undefined)
  }
}
