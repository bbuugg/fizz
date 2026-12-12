/** 远端预览的有界分片读取：只读内存，不创建下载任务、不触发另存为。 */
import type { AgentApi } from '@fizz/agent-client/api'
import { SFTP_CHUNK_BYTES } from '@fizz/contracts/agent-api'
import { t } from '@fizz/i18n'
import type { BrowserEntry, BrowserPreviewSource } from '@fizz/agent-kit/features/file-browser/browser-types'
import { extOf } from '@fizz/agent-kit/features/file-browser/file-kind'
import { base64ToBytes } from '@fizz/agent-kit/shared/lib/pick-file'

export const SFTP_PREVIEW_TEXT_LIMIT = 2 * 1024 * 1024
export const SFTP_PREVIEW_MEDIA_LIMIT = 32 * 1024 * 1024
/** 预览使用较小的片，在 IPC 无法中止在途请求时也能尽快响应关闭。 */
const PREVIEW_CHUNK_BYTES = Math.min(SFTP_CHUNK_BYTES, 256 * 1024)

const MIME: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
  webp: 'image/webp', bmp: 'image/bmp', ico: 'image/x-icon', svg: 'image/svg+xml',
  avif: 'image/avif', apng: 'image/apng', tif: 'image/tiff', tiff: 'image/tiff',
  pdf: 'application/pdf', mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm',
  ogv: 'video/ogg', mov: 'video/quicktime', mkv: 'video/x-matroska', avi: 'video/x-msvideo',
  mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg',
  m4a: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac', opus: 'audio/ogg',
  css: 'text/css', js: 'text/javascript', mjs: 'text/javascript', json: 'application/json'
}

export function createSftpPreviewSource(
  hostId: string,
  getApi: () => AgentApi | null,
  download: (entries: BrowserEntry[]) => Promise<void>
): BrowserPreviewSource {
  /** 多读一个字节判断实际大小；不信任目录列表的旧 size，文件可能已变大。 */
  const readPrefix = async (path: string, limit: number, signal: AbortSignal): Promise<Uint8Array<ArrayBuffer>> => {
    signal.throwIfAborted()
    const api = getApi()
    if (!api) throw new Error(t('还没连上服务端，稍后再试'))
    const parts: Uint8Array[] = []
    let offset = 0
    while (offset <= limit) {
      signal.throwIfAborted()
      const length = Math.min(PREVIEW_CHUNK_BYTES, limit + 1 - offset)
      const result = await api.sftpDownloadChunk({ hostId, path, offset, length }, { signal })
      // desktop IPC 不转发 signal：在途片回来后仍要拒收，且不再拉取下一片。
      signal.throwIfAborted()
      const bytes = base64ToBytes(result.dataBase64)
      if (bytes.length > length || (!bytes.length && !result.eof)) {
        throw new Error(t('远端文件分片响应异常，已停止预览'))
      }
      parts.push(bytes)
      offset += bytes.length
      if (result.eof) break
    }
    const content = new Uint8Array(offset)
    let at = 0
    for (const part of parts) {
      content.set(part, at)
      at += part.length
    }
    return content
  }

  return {
    read: async (path, signal) => {
      const bytes = await readPrefix(path, SFTP_PREVIEW_TEXT_LIMIT, signal)
      if (bytes.subarray(0, 8192).includes(0)) {
        return { content: '', encoding: 'base64', truncated: false }
      }
      const truncated = bytes.length > SFTP_PREVIEW_TEXT_LIMIT
      // stream 丢弃截断处尚未完整的 UTF-8 字符，避免在尾部凭空增加乱码。
      const content = new TextDecoder().decode(bytes.subarray(0, SFTP_PREVIEW_TEXT_LIMIT), { stream: truncated })
      return { content, encoding: 'utf8', truncated }
    },
    mediaUrl: async (path, signal, size) => {
      const tooLarge = (): Error => new Error(t('文件超过 32MB 预览上限，请下载后打开'))
      if (size !== undefined && size > SFTP_PREVIEW_MEDIA_LIMIT) throw tooLarge()
      const bytes = await readPrefix(path, SFTP_PREVIEW_MEDIA_LIMIT, signal)
      if (bytes.length > SFTP_PREVIEW_MEDIA_LIMIT) throw tooLarge()
      return URL.createObjectURL(new Blob([bytes], { type: MIME[extOf(path)] ?? 'application/octet-stream' }))
    },
    download: (entry) => download([entry])
  }
}
