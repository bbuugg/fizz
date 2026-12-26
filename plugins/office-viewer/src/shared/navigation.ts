/** 宿主 header 与隔离预览器共用的窄消息协议，数据不含 HTML 或宿主能力。 */
export interface NavigationState {
  page: number
  totalPages: number
  sheets: string[]
  sheetIndex: number
}
export type NavigationCommand = { type: 'page'; direction: -1 | 1 } | { type: 'sheet'; index: number }

export function readNavigationState(value: unknown): NavigationState | null {
  if (!value || typeof value !== 'object') return null
  const state = value as Record<string, unknown>
  const { page, totalPages, sheets, sheetIndex } = state
  if (!Number.isSafeInteger(page) || !Number.isSafeInteger(totalPages) || !Number.isSafeInteger(sheetIndex)) return null
  if (!Array.isArray(sheets) || sheets.length > 4000 || sheets.some((name) => typeof name !== 'string')) return null
  if ((totalPages as number) < 0 || (totalPages as number) > 10000 || (page as number) < 0 || (page as number) > (totalPages as number)) return null
  if (totalPages !== 0 && page === 0) return null
  if ((sheetIndex as number) < 0 || (sheetIndex as number) >= Math.max(1, sheets.length)) return null
  return { page: page as number, totalPages: totalPages as number, sheets, sheetIndex: sheetIndex as number }
}

export function readNavigationCommand(value: unknown): NavigationCommand | null {
  if (!value || typeof value !== 'object') return null
  const command = value as Record<string, unknown>
  if (command.type === 'page' && (command.direction === -1 || command.direction === 1)) return { type: 'page', direction: command.direction }
  if (command.type === 'sheet' && Number.isSafeInteger(command.index) && (command.index as number) >= 0 && (command.index as number) < 4000) return { type: 'sheet', index: command.index as number }
  return null
}

/** 内部页号从 0 开始；消息延迟或快速连点也不能越过首尾页。 */
export function movePage(page: number, totalPages: number, direction: -1 | 1): number {
  return Math.max(0, Math.min(Math.max(0, totalPages - 1), page + direction))
}

export interface NavigationBridge {
  publish: (state: NavigationState) => void
  onCommand: (handler: (command: NavigationCommand) => void) => void
}
