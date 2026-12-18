/**
 * 浏览器面板的文件下载编排：按偏移一片片拉回并拼成 Uint8Array。
 *
 * 与上传相反，下载是「客户端发 offset、服务端从临时文件读固定大小分片」的无状态协议；
 * 拉取中断后重新点下载会从 0 重来（文件本身仍在服务端临时文件里）。失败时 `request`
 * 已经 toast 过原因，这里返回 null 让调用方安静收场。
 */
import type { RequestBrowser } from './use-browser-session'

function base64ToBytes(data: string): Uint8Array {
  const binary = atob(data)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

export interface DownloadedBrowserFile {
  name: string
  bytes: Uint8Array
}

export async function downloadBrowserFile(input: {
  id: number
  request: RequestBrowser
  onProgress?: (receivedBytes: number, totalBytes: number) => void
}): Promise<DownloadedBrowserFile | null> {
  const { id, request, onProgress } = input
  const parts: Uint8Array[] = []
  let offset = 0
  let name = ''
  let size = 0
  for (;;) {
    const { file } = await request({ op: 'download', id, offset })
    if (!file) return null
    if (file.offset !== offset || file.size < offset) return null
    name = file.name
    size = file.size
    const bytes = base64ToBytes(file.data)
    if (bytes.length > 0) parts.push(bytes)
    offset += bytes.length
    if (offset > size) return null
    onProgress?.(offset, size)
    if (file.done) {
      if (offset !== size) return null
      break
    }
    if (bytes.length === 0) return null
  }
  const bytes = new Uint8Array(offset)
  let position = 0
  for (const part of parts) {
    bytes.set(part, position)
    position += part.length
  }
  return { name, bytes }
}
