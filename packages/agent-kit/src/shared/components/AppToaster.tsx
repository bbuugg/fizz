/**
 * 全局 toast 挂载点：web / desktop / 手机 / 扩展统一**顶部居中**，各调用方不再逐条覆盖 `position`。
 * 紧凑样式通过 `toastOptions.style` 全局下发，所有通知统一为自适应宽度的小号提示。
 *
 * `safeArea` 只有手机壳（Capacitor）与扩展传：toast 是 portal 到 `document.body` 的，不在外壳
 * 那条带 `--safe-area-*` 内边距的容器里 —— 不补的话顶部 toast 会压进状态栏。变量由 SystemBars
 * 注入 `<html>`，web / 桌面 fallback 0。
 *
 * 边距在安全区上**叠加** sonner 的默认值（底部：宽视口 24px / 窄视口 16px）。一旦传了
 * `offset` / `mobileOffset`，sonner 就不再替你填另一侧，所以四条都得写全；升级 sonner
 * 时回来对一眼那两个默认值。顶部沿用 0.5rem。
 */
import { Toaster } from '@fizz/ui/sonner'
import { COMPACT_TOAST_CENTER_FIX_CSS, COMPACT_TOAST_STYLE } from '@fizz/agent-kit/shared/lib/compact-toast'

const SAFE_AREA_OFFSET = {
  top: 'calc(var(--safe-area-inset-top, 0px) + 0.5rem)',
  bottom: 'calc(var(--safe-area-inset-bottom, 0px) + 24px)'
}

const SAFE_AREA_MOBILE_OFFSET = {
  top: 'calc(var(--safe-area-inset-top, 0px) + 0.5rem)',
  bottom: 'calc(var(--safe-area-inset-bottom, 0px) + 16px)'
}

export function AppToaster({
  theme,
  safeArea = false
}: {
  theme: 'light' | 'dark'
  safeArea?: boolean
}) {
  return (
    <>
      <style>{COMPACT_TOAST_CENTER_FIX_CSS}</style>
      {safeArea ? (
        <Toaster
          theme={theme}
          position="top-center"
          offset={SAFE_AREA_OFFSET}
          mobileOffset={SAFE_AREA_MOBILE_OFFSET}
          toastOptions={{ style: COMPACT_TOAST_STYLE }}
        />
      ) : (
        <Toaster
          theme={theme}
          position="top-center"
          toastOptions={{ style: COMPACT_TOAST_STYLE }}
        />
      )}
    </>
  )
}
