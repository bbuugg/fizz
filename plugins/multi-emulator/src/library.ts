import type { SystemId } from './systems'

export type SavedRom = { id: string; name: string; size: number; savedAt: string; system: SystemId }
export type StoredRom = SavedRom & { base64: string }
export const MAX_ROM_BYTES = 32 * 1024 * 1024
export const MAX_LIBRARY_BYTES = 256 * 1024 * 1024
