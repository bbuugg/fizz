/**
 * 紧凑提示样式：按内容自适应宽度的小号提示。
 * 由 `AppToaster` 通过 `toastOptions.style` 挂到全局，所有 `toast()` 通知统一使用。
 */
export const COMPACT_TOAST_STYLE = {
  width: 'max-content',
  maxWidth: 'min(92vw, 420px)',
  left: '50%',
  translate: '-50% 0',
  padding: '6px 12px',
  // rem 跟着根字号缩放（手机端根字号更大，写死 px 会显得特别小）
  fontSize: '0.75rem'
} as const

/**
 * 紧凑提示共用的逐条选项（git 操作、会话进度 / 重连）：位置与全局 `AppToaster` 一致（顶部居中）。
 */
export const COMPACT_TOAST_OPTIONS = {
  position: 'top-center',
  style: COMPACT_TOAST_STYLE
} as const

/**
 * sonner 在 ≤600px 窄屏给 `<ol>` 同时设 `left: var(--mobile-offset-left)` 与 `width: 100%`，
 * 使列表盒子中心比视口中心偏右 16px；紧凑样式按 `left: 50%` 相对列表居中就会跟着偏右。
 * 窄屏把居中列表宽度改为 `auto`（由左右偏移对称约束），让列表自身严格居中。
 */
export const COMPACT_TOAST_CENTER_FIX_CSS = `
@media (max-width: 600px) {
  ol[data-sonner-toaster][data-x-position='center'] { width: auto; }
  ol[data-sonner-toaster][data-x-position='center'] [data-sonner-toast] { width: auto; }
}
`
