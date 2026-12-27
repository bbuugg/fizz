import type { SystemId } from './systems'

export type SavedRom = { id: string; name: string; size: number; savedAt: string; system: SystemId }
export type StoredRom = SavedRom & { base64: string }
export const MAX_ROM_BYTES = 32 * 1024 * 1024
/** 分片 base64 后远低于公共 RPC 的 16 MiB 上限；同一上传必须串行。 */
export const ROM_CHUNK_BYTES = 1024 * 1024
export const MAX_LIBRARY_BYTES = 256 * 1024 * 1024
