/**
 * 全局快捷键（Electron `globalShortcut`）的可用性判定（纯函数，设置页录制用）。
 *
 * 与应用内快捷键（`shortcuts.ts`）的差异：
 * - 仍然要求带 Ctrl / Alt / CommandOrControl 或功能键（裸字母会抢走系统里所有输入）；
 * - **不允许单个修饰键**（如 `AltRight`）：那只是应用内「按住说话」用的，Electron
 *   的 `globalShortcut.register` 不接受「只有修饰键、没有主键」的加速键。
 */
import { isUsableAccelerator } from './shortcuts'

const SINGLE_MODIFIER = /^(Alt|Control|Shift|Meta)(Left|Right)$/i

export function isUsableGlobalAccelerator(accelerator: string): boolean {
  if (!accelerator || !isUsableAccelerator(accelerator)) return false
  return !SINGLE_MODIFIER.test(accelerator)
}
