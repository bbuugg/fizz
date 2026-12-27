import { MAX_ROM_BYTES } from '../library'
import { fileExtension, getSystem, resolveRomSystem, type SystemId } from '../systems'
import type { MessageKey } from './messages'

/**
 * 在读取前限制文件大小与格式，避免在渲染进程复制不受限的大文件。
 * 传入 system 时按该平台校验扩展名；缺省时按文件名自动推断。
 */
export function validateRomFile(file: { name: string; size: number }, system?: SystemId): MessageKey | null {
  const target = system ?? resolveRomSystem(file.name)
  const ext = fileExtension(file.name)
  if (!ext || !getSystem(target).extensions.includes(ext)) return '不支持的文件格式'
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
