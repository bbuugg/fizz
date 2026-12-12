/**
 * 消息里图片预览框的尺寸计算。
 *
 * 图片加载前不知道固有宽高比，旧实现用一个 15rem 高的固定方框兜底 —— 框确实不跳，
 * 但宽图上下、竖图左右会留出一大片空白。现在按「真实比例 + 上限」算框：加载中先用
 * 4:3 占位，`onLoad` 拿到固有尺寸后把框过渡到真实比例（CSS `aspect-ratio` 可插值），
 * 图片 `object-contain` 始终填满框，最终没有多余空白。
 */
const MAX_WIDTH = 256
const MAX_HEIGHT = 240

export type MessageImageBox = {
  /** 预览框宽度（px） */
  width: number
  /** 宽高比，直接喂给 CSS `aspect-ratio` */
  ratio: number
}

/**
 * 按上限等比缩放，并且**不放大**超过原图（小图保持原尺寸，避免糊）。
 * 尺寸拿不到（0 / NaN，例如没有固有尺寸的 SVG）时返回 `null`，调用方保持 4:3 占位。
 */
export function fitMessageImageSize(width: number, height: number): MessageImageBox | null {
  if (!(width > 0) || !(height > 0)) return null
  const scale = Math.min(MAX_WIDTH / width, MAX_HEIGHT / height, 1)
  const fittedWidth = Math.max(1, Math.round(width * scale))
  const fittedHeight = Math.max(1, Math.round(height * scale))
  return { width: fittedWidth, ratio: fittedWidth / fittedHeight }
}
