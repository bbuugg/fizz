/** 浏览器共享显示状态的本地写入意图。服务器快照只下行，不能反过来当作新的用户操作。 */
import type { BrowserDisplay } from '@fizz/workspace/browser-types'

/** 只发有变化的草稿字段；其它客户端更新过的未编辑字段保留服务器最新值。 */
export function browserDisplayPatch(display: BrowserDisplay, draft: Partial<BrowserDisplay>): Partial<BrowserDisplay> {
  return Object.fromEntries(Object.entries(draft).filter(([key, value]) => value !== undefined && display[key as keyof BrowserDisplay] !== value))
}

export interface BrowserThemeIntent { scope: string; theme: 'light' | 'dark' }
export function nextBrowserThemeIntent(previous: BrowserThemeIntent | null, current: BrowserThemeIntent & {
  visible: boolean; readOnly: boolean; display?: BrowserDisplay
}): { intent: BrowserThemeIntent | null; patch?: Partial<BrowserDisplay> } {
  if (!current.display) return { intent: null }
  if (!current.visible || current.readOnly) return { intent: previous }
  if (previous?.scope === current.scope && previous.theme === current.theme) return { intent: previous }
  // 一个客户端在首次可用 / 本地主题真正变化时最多写一次。远端反向更新不触发重新争抢。
  return {
    intent: { scope: current.scope, theme: current.theme },
    ...(current.display.scheme === null && current.display.systemScheme !== current.theme
      ? { patch: { systemScheme: current.theme } } : {})
  }
}
