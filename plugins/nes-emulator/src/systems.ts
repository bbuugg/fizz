/**
 * 支持的模拟器平台（EmulatorJS 的 system 键 + 对应 WASM 核心 + 可接受扩展名）。
 *
 * 前端与插件服务端共用这一份白名单：服务端加载核心时只接受这里的 id，
 * 避免把请求里的字符串拼进文件路径。
 */
import type { MessageKey } from './client/messages'

export type SystemId = 'nes' | 'snes' | 'gba' | 'gb' | 'segaMD' | 'arcade'

export interface SystemDef {
  id: SystemId
  /** 界面显示名（中文源文案，经 ctx.i18n 翻译） */
  labelKey: MessageKey
  /** EmulatorJS 核心名（vendor/emulatorjs/cores/<core>-legacy-wasm.data） */
  core: string
  extensions: readonly string[]
}

export const SYSTEMS: readonly SystemDef[] = [
  { id: 'nes', labelKey: 'FC / NES', core: 'fceumm', extensions: ['nes', 'unf', 'zip', '7z'] },
  { id: 'snes', labelKey: 'SFC / SNES', core: 'snes9x', extensions: ['sfc', 'smc', 'zip', '7z'] },
  { id: 'gba', labelKey: 'GBA', core: 'mgba', extensions: ['gba', 'zip', '7z'] },
  { id: 'gb', labelKey: 'GB / GBC', core: 'gambatte', extensions: ['gb', 'gbc', 'zip', '7z'] },
  { id: 'segaMD', labelKey: 'MD / Genesis', core: 'genesis_plus_gx', extensions: ['md', 'gen', 'smd', 'bin', 'zip', '7z'] },
  { id: 'arcade', labelKey: '街机', core: 'fbneo', extensions: ['zip', '7z'] }
]

export const DEFAULT_SYSTEM: SystemId = 'nes'

const BY_ID = new Map<SystemId, SystemDef>(SYSTEMS.map(def => [def.id, def]))

export function isSystemId(value: unknown): value is SystemId {
  return typeof value === 'string' && BY_ID.has(value as SystemId)
}

export function getSystem(id: SystemId): SystemDef {
  return BY_ID.get(id) ?? BY_ID.get(DEFAULT_SYSTEM)!
}

/** 仅取最后一个点之后的扩展名（小写、不含点）；无扩展名返回空串。 */
export function fileExtension(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? ''
  const dot = base.lastIndexOf('.')
  return dot <= 0 ? '' : base.slice(dot + 1).toLowerCase()
}

/**
 * 按文件名推断平台：扩展名唯一命中时直接用该平台；
 * zip / 7z（多平台共用）或未知扩展名则回落到调用方选定的平台。
 */
export function resolveRomSystem(name: string, fallback: SystemId = DEFAULT_SYSTEM): SystemId {
  const ext = fileExtension(name)
  if (!ext) return fallback
  const matched = SYSTEMS.filter(def => def.extensions.includes(ext))
  return matched.length === 1 ? matched[0]!.id : fallback
}

/** 文件选择框 accept 用：全部平台扩展名去重。 */
export const ALL_ROM_EXTENSIONS: readonly string[] = [...new Set(SYSTEMS.flatMap(def => [...def.extensions]))]
