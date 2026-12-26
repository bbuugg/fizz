import { MAX_ROM_BYTES } from '../library'
import type { MessageKey } from './messages'

/** 在读取前限制文件大小，避免在渲染进程复制不受限的大文件。 */
export function validateRomFile(file: { name: string; size: number }): MessageKey | null {
  if (!/\.(nes|unf|zip)$/i.test(file.name)) return '只支持 .nes / .unf / .zip 文件'
  if (file.size > MAX_ROM_BYTES) return 'ROM 文件过大'
  if (file.size === 0) return '读取 ROM 失败'
  return null
}

/** 分块转换，避免对大 ROM 使用展开参数而触发调用栈上限。 */
export function bytesToBase64(bytes: ArrayBuffer): string {
  const data = new Uint8Array(bytes)
  const chunks: string[] = []
  for (let offset = 0; offset < data.length; offset += 8192) {
    chunks.push(String.fromCharCode(...data.subarray(offset, offset + 8192)))
  }
  return btoa(chunks.join(''))
}

export function base64ToBytes(base64: string): ArrayBuffer {
  const text = atob(base64)
  const bytes = new Uint8Array(text.length)
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i)
  return bytes.buffer
}
