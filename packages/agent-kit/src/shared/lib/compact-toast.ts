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
 * 全局紧凑 toast 的配套 CSS：
 * - 窄屏居中修正：sonner 在 ≤600px 给 `<ol>` 同时设 `left: var(--mobile-offset-left)` 与
 *   `width: 100%`，使列表盒子中心比视口中心偏右 16px；紧凑样式按 `left: 50%` 相对列表居中
 *   就会跟着偏右。窄屏把居中列表宽度改为 `auto`（由左右偏移对称约束），让列表自身严格居中。
 * - 图标与第一行文字对齐：sonner 默认让图标在整条 toast 里垂直居中，多行长文本时图标悬在中间；
 *   改为顶对齐并按第一行行高（1.5em）补偿 16px 图标的高度差。
 */
export const COMPACT_TOAST_CSS = `
@media (max-width: 600px) {
  ol[data-sonner-toaster][data-x-position='center'] { width: auto; }
  ol[data-sonner-toaster][data-x-position='center'] [data-sonner-toast] { width: auto; }
}
ol[data-sonner-toaster] [data-sonner-toast][data-styled='true'] [data-icon] {
  align-self: flex-start;
  margin-top: calc((1.5em - 16px) / 2);
}
`
