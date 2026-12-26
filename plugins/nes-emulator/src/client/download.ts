import type { StoredRom } from '../library'
import { base64ToBytes } from './rom'

/** 只导出用户保存的原始 ROM，不转换、不重新压缩 ZIP，也不触发游戏启动。 */
export function downloadSavedRom(
  rom: Pick<StoredRom, 'name' | 'base64'>,
  save: (blob: Blob, fileName: string) => void
): void {
  save(new Blob([base64ToBytes(rom.base64)], { type: 'application/octet-stream' }), rom.name)
}
