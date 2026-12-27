/**
 * 支持的模拟器平台（EmulatorJS 核心 + 独立运行时 + 可接受扩展名）。
 *
 * 前端与插件服务端共用这一份白名单：服务端加载资源时只接受这里的 id，
 * 避免把请求里的字符串拼进文件路径。
 */
import type { MessageKey } from './client/messages'

export type SystemId = 'nes' | 'snes' | 'gba' | 'gb' | 'segaMD' | 'arcade' | 'dos' | 'flash' | 'j2me'

/** 独立运行时 id（与 `runtime.load` RPC 白名单一致）。 */
export type RuntimeId = 'dos' | 'flash' | 'j2me'

/** emulatorjs 使用 libretro WASM 核心；其它平台各自走独立运行时。 */
export type SystemKind = 'emulatorjs' | RuntimeId

export interface SystemDef {
  id: SystemId
  /** 界面显示名（中文源文案，经 ctx.i18n 翻译） */
  labelKey: MessageKey
  kind: SystemKind
  /** EmulatorJS 核心名（仅 kind === 'emulatorjs'，vendor/emulatorjs/cores/<core>-legacy-wasm.data） */
  core?: string
  extensions: readonly string[]
}

export const SYSTEMS: readonly SystemDef[] = [
  { id: 'nes', labelKey: 'FC / NES', kind: 'emulatorjs', core: 'fceumm', extensions: ['nes', 'unf', 'zip', '7z'] },
  { id: 'snes', labelKey: 'SFC / SNES', kind: 'emulatorjs', core: 'snes9x', extensions: ['sfc', 'smc', 'zip', '7z'] },
  { id: 'gba', labelKey: 'GBA', kind: 'emulatorjs', core: 'mgba', extensions: ['gba', 'zip', '7z'] },
  { id: 'gb', labelKey: 'GB / GBC', kind: 'emulatorjs', core: 'gambatte', extensions: ['gb', 'gbc', 'zip', '7z'] },
  { id: 'segaMD', labelKey: 'MD / Genesis', kind: 'emulatorjs', core: 'genesis_plus_gx', extensions: ['md', 'gen', 'smd', 'bin', 'zip', '7z'] },
  { id: 'arcade', labelKey: '街机', kind: 'emulatorjs', core: 'fbneo', extensions: ['zip', '7z'] },
  { id: 'dos', labelKey: 'DOS', kind: 'dos', extensions: ['zip', 'jsdos'] },
  { id: 'flash', labelKey: 'Flash', kind: 'flash', extensions: ['swf'] },
  { id: 'j2me', labelKey: 'J2ME', kind: 'j2me', extensions: ['jar'] }
]

export const DEFAULT_SYSTEM: SystemId = 'nes'

/** J2ME 默认画布尺寸与可选尺寸（与运行时配置里的 size-<宽>x<高> 对应）。 */
export const J2ME_SIZES = [
  'size-128x128', 'size-176x220', 'size-240x320', 'size-240x400', 'size-360x640',
  'size-480x800', 'size-320x240', 'size-400x240', 'size-640x360', 'size-800x480'
] as const
export const DEFAULT_J2ME_SIZE = 'size-240x320'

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
