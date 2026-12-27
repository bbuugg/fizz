/** EmulatorJS 默认控制器的共享校验、默认值与比较逻辑（服务端配置与前端设置共用）。 */

export interface ControlBinding {
  /** 键盘 keyCode；null / 缺省 = 未绑定 */
  key: number | null
  /** EmulatorJS 手柄标签（BUTTON_2 / DPAD_UP / LEFT_STICK_X:+1 等）；null = 未绑定 */
  pad: string | null
}

export type DefaultControlMap = Record<string, ControlBinding>

export interface EmulatorControlEntry {
  value?: number
  value2?: string
}

export type EmulatorControllers = Record<string, Record<string, EmulatorControlEntry>>

export interface ControlSlot {
  id: number
  label: string
  hotkey?: boolean
}

export const CONTROL_SLOTS: readonly ControlSlot[] = [
  { id: 0, label: 'B' },
  { id: 1, label: 'Y' },
  { id: 2, label: '选择 / 投币' },
  { id: 3, label: '开始' },
  { id: 4, label: '上' },
  { id: 5, label: '下' },
  { id: 6, label: '左' },
  { id: 7, label: '右' },
  { id: 8, label: 'A' },
  { id: 9, label: 'X' },
  { id: 10, label: 'L' },
  { id: 11, label: 'R' },
  { id: 12, label: 'L2' },
  { id: 13, label: 'R2' },
  { id: 14, label: 'L3' },
  { id: 15, label: 'R3' },
  { id: 16, label: '左摇杆 右' },
  { id: 17, label: '左摇杆 左' },
  { id: 18, label: '左摇杆 下' },
  { id: 19, label: '左摇杆 上' },
  { id: 20, label: '右摇杆 右' },
  { id: 21, label: '右摇杆 左' },
  { id: 22, label: '右摇杆 下' },
  { id: 23, label: '右摇杆 上' },
  { id: 24, label: '快速存档', hotkey: true },
  { id: 25, label: '快速读档', hotkey: true },
  { id: 26, label: '切换存档槽', hotkey: true },
  { id: 27, label: '快进', hotkey: true },
  { id: 28, label: '倒带', hotkey: true },
  { id: 29, label: '慢动作', hotkey: true }
]

/** 与 EmulatorJS 4.2.3 内置默认控制器一致。 */
export const DEFAULT_CONTROL_BINDINGS: DefaultControlMap = {
  '0': { key: 88, pad: 'BUTTON_2' },
  '1': { key: 83, pad: 'BUTTON_4' },
  '2': { key: 86, pad: 'SELECT' },
  '3': { key: 13, pad: 'START' },
  '4': { key: 38, pad: 'DPAD_UP' },
  '5': { key: 40, pad: 'DPAD_DOWN' },
  '6': { key: 37, pad: 'DPAD_LEFT' },
  '7': { key: 39, pad: 'DPAD_RIGHT' },
  '8': { key: 90, pad: 'BUTTON_1' },
  '9': { key: 65, pad: 'BUTTON_3' },
  '10': { key: 81, pad: 'LEFT_TOP_SHOULDER' },
  '11': { key: 69, pad: 'RIGHT_TOP_SHOULDER' },
  '12': { key: 9, pad: 'LEFT_BOTTOM_SHOULDER' },
  '13': { key: 82, pad: 'RIGHT_BOTTOM_SHOULDER' },
  '14': { key: null, pad: 'LEFT_STICK' },
  '15': { key: null, pad: 'RIGHT_STICK' },
  '16': { key: 72, pad: 'LEFT_STICK_X:+1' },
  '17': { key: 70, pad: 'LEFT_STICK_X:-1' },
  '18': { key: 71, pad: 'LEFT_STICK_Y:+1' },
  '19': { key: 84, pad: 'LEFT_STICK_Y:-1' },
  '20': { key: 76, pad: 'RIGHT_STICK_X:+1' },
  '21': { key: 74, pad: 'RIGHT_STICK_X:-1' },
  '22': { key: 75, pad: 'RIGHT_STICK_Y:+1' },
  '23': { key: 73, pad: 'RIGHT_STICK_Y:-1' },
  '24': { key: 49, pad: null },
  '25': { key: 50, pad: null },
  '26': { key: 51, pad: null },
  '27': { key: null, pad: null },
  '28': { key: null, pad: null },
  '29': { key: null, pad: null }
}

export const PAD_OPTIONS: readonly { value: string; label: string }[] = [
  { value: 'BUTTON_1', label: '手柄键 1' },
  { value: 'BUTTON_2', label: '手柄键 2' },
  { value: 'BUTTON_3', label: '手柄键 3' },
  { value: 'BUTTON_4', label: '手柄键 4' },
  { value: 'LEFT_TOP_SHOULDER', label: '左肩键' },
  { value: 'RIGHT_TOP_SHOULDER', label: '右肩键' },
  { value: 'LEFT_BOTTOM_SHOULDER', label: '左扳机' },
  { value: 'RIGHT_BOTTOM_SHOULDER', label: '右扳机' },
  { value: 'SELECT', label: '选择键' },
  { value: 'START', label: '开始键' },
  { value: 'LEFT_STICK', label: '左摇杆按下' },
  { value: 'RIGHT_STICK', label: '右摇杆按下' },
  { value: 'DPAD_UP', label: '方向键上' },
  { value: 'DPAD_DOWN', label: '方向键下' },
  { value: 'DPAD_LEFT', label: '方向键左' },
  { value: 'DPAD_RIGHT', label: '方向键右' },
  { value: 'LEFT_STICK_X:+1', label: '左摇杆右' },
  { value: 'LEFT_STICK_X:-1', label: '左摇杆左' },
  { value: 'LEFT_STICK_Y:+1', label: '左摇杆下' },
  { value: 'LEFT_STICK_Y:-1', label: '左摇杆上' },
  { value: 'RIGHT_STICK_X:+1', label: '右摇杆右' },
  { value: 'RIGHT_STICK_X:-1', label: '右摇杆左' },
  { value: 'RIGHT_STICK_Y:+1', label: '右摇杆下' },
  { value: 'RIGHT_STICK_Y:-1', label: '右摇杆上' }
]

const PAD_VALUES = new Set(PAD_OPTIONS.map((option) => option.value))

export function cloneDefaultControls(): DefaultControlMap {
  return Object.fromEntries(
    Object.entries(DEFAULT_CONTROL_BINDINGS).map(([id, binding]) => [id, { ...binding }])
  )
}

/** 校验并补齐 0~29 的全局默认映射；空 / 非对象 / 没有槽位键 = 未配置（返回 undefined）。 */
export function normalizeDefaultControls(raw: unknown): DefaultControlMap | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const record = raw as Record<string, unknown>
  const hasSlot = Object.keys(record).some((key) => /^(?:[0-9]|[12][0-9])$/.test(key))
  if (!hasSlot) return undefined
  const result: DefaultControlMap = {}
  for (const slot of CONTROL_SLOTS) {
    const entry = record[String(slot.id)]
    const binding: ControlBinding = { key: null, pad: null }
    if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
      const value = entry as Record<string, unknown>
      if (typeof value.key === 'number' && Number.isInteger(value.key) && value.key > 0 && value.key <= 255) {
        binding.key = value.key
      }
      if (typeof value.pad === 'string' && PAD_VALUES.has(value.pad)) binding.pad = value.pad
    }
    result[String(slot.id)] = binding
  }
  return result
}

/** 转成 EmulatorJS 的 `config.defaultControllers`（玩家 0~3 的完整对象，避免 SDK 内部索引报错）。 */
export function toEmulatorControllers(map: DefaultControlMap): EmulatorControllers {
  const player0: Record<string, EmulatorControlEntry> = {}
  for (const slot of CONTROL_SLOTS) {
    const binding = map[String(slot.id)] ?? { key: null, pad: null }
    const entry: EmulatorControlEntry = {}
    if (binding.key !== null) entry.value = binding.key
    if (binding.pad !== null) entry.value2 = binding.pad
    player0[String(slot.id)] = entry
  }
  return { '0': player0, '1': {}, '2': {}, '3': {} }
}

/**
 * EmulatorJS 保存的 `controlSettings` 是否仍等于给定的默认映射。
 *
 * EmulatorJS 会按平台删掉当前控制方案用不到的槽位（例如 NES 没有 X/Y/L2/R2），
 * 因此保存对象里缺失的槽位跳过比较；用户清空或改键后的槽位仍在对象里，会判为已自定义。
 */
export function matchesDefaultControls(controlSettings: unknown, controllers: EmulatorControllers): boolean {
  if (!controlSettings || typeof controlSettings !== 'object' || Array.isArray(controlSettings)) return false
  const saved = controlSettings as Record<string, unknown>
  const player = saved['0']
  if (!player || typeof player !== 'object' || Array.isArray(player)) return false
  const expectedPlayer = controllers['0'] ?? {}
  for (const slot of CONTROL_SLOTS) {
    const key = String(slot.id)
    if (!Object.prototype.hasOwnProperty.call(player, key)) continue
    const actual = (player as Record<string, unknown>)[key]
    const a = actual && typeof actual === 'object' && !Array.isArray(actual)
      ? actual as Record<string, unknown> : {}
    const e = expectedPlayer[key] ?? {}
    const actualKey = typeof a.value === 'number' && Number.isFinite(a.value) && a.value > 0 ? a.value : 0
    const expectedKey = typeof e.value === 'number' ? e.value : 0
    if (actualKey !== expectedKey) return false
    const actualPad = typeof a.value2 === 'string' && a.value2 ? a.value2 : null
    const expectedPad = typeof e.value2 === 'string' && e.value2 ? e.value2 : null
    if (actualPad !== expectedPad) return false
  }
  // 其余玩家只要保存过绑定，就说明用户改过单游戏配置，不能被全局默认覆盖。
  for (const playerKey of ['1', '2', '3']) {
    const extra = saved[playerKey]
    if (!extra || typeof extra !== 'object' || Array.isArray(extra)) continue
    for (const entry of Object.values(extra as Record<string, unknown>)) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue
      const value = entry as Record<string, unknown>
      const boundKey = typeof value.value === 'number' && Number.isFinite(value.value) && value.value > 0
      const boundPad = typeof value.value2 === 'string' && value.value2.length > 0
      if (boundKey || boundPad) return false
    }
  }
  return true
}

const KEY_LABELS: Record<number, string> = {
  8: 'Backspace', 9: 'Tab', 13: 'Enter', 16: 'Shift', 17: 'Ctrl', 18: 'Alt', 19: 'Pause',
  20: 'Caps Lock', 27: 'Esc', 32: 'Space', 33: 'Page Up', 34: 'Page Down', 35: 'End', 36: 'Home',
  37: '←', 38: '↑', 39: '→', 40: '↓', 45: 'Insert', 46: 'Delete',
  48: '0', 49: '1', 50: '2', 51: '3', 52: '4', 53: '5', 54: '6', 55: '7', 56: '8', 57: '9',
  96: 'Num 0', 97: 'Num 1', 98: 'Num 2', 99: 'Num 3', 100: 'Num 4',
  101: 'Num 5', 102: 'Num 6', 103: 'Num 7', 104: 'Num 8', 105: 'Num 9',
  106: 'Num *', 107: 'Num +', 109: 'Num -', 110: 'Num .', 111: 'Num /',
  186: ';', 187: '=', 188: ',', 189: '-', 190: '.', 191: '/', 192: '`',
  219: '[', 220: '\\', 221: ']', 222: "'"
}

export function keyboardLabel(code: number | null | undefined): string {
  if (code === null || code === undefined || code <= 0) return ''
  if (code >= 65 && code <= 90) return String.fromCharCode(code)
  if (code >= 112 && code <= 123) return `F${code - 111}`
  return KEY_LABELS[code] ?? `Key ${code}`
}

export function padLabel(value: string | null | undefined): string {
  if (!value) return ''
  return PAD_OPTIONS.find((option) => option.value === value)?.label ?? value
}
