/** 桌面挂件的几何计算：多显示器边界与透明画布的可点击轮廓。 */
export type Rect = { x: number; y: number; width: number; height: number }
export type StageRect = { left: number; top: number; width: number; height: number }

export const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

/** 选与挂件窗口重叠最多的显示器工作区；完全不重叠时取中心最近的一块。 */
export function pickDisplay(windowRect: Rect, displays: Rect[]): Rect | null {
  let best: Rect | null = null
  let bestArea = 0
  for (const area of displays) {
    const w = Math.min(windowRect.x + windowRect.width, area.x + area.width) - Math.max(windowRect.x, area.x)
    const h = Math.min(windowRect.y + windowRect.height, area.y + area.height) - Math.max(windowRect.y, area.y)
    const overlap = Math.max(0, w) * Math.max(0, h)
    if (overlap > bestArea) {
      bestArea = overlap
      best = area
    }
  }
  if (best) return best
  const cx = windowRect.x + windowRect.width / 2
  const cy = windowRect.y + windowRect.height / 2
  let nearest: Rect | null = null
  let distance = Infinity
  for (const area of displays) {
    const d = Math.hypot(cx - (area.x + area.width / 2), cy - (area.y + area.height / 2))
    if (d < distance) {
      distance = d
      nearest = area
    }
  }
  return nearest
}

/** 桌宠轮廓是椭圆：画布四角透明，桌面挂件里不挡住桌面点击。 */
export function inPetShape(x: number, y: number, rect: StageRect): boolean {
  const dx = (x - (rect.left + rect.width / 2)) / (rect.width * .46)
  const dy = (y - (rect.top + rect.height * .48)) / (rect.height * .48)
  return dx * dx + dy * dy <= 1
}
