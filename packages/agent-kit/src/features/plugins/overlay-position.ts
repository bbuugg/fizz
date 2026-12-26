export type Point = { x: number; y: number }
type Size = { width: number; height: number }

export function clampWidget(point: Point, area: Size, widget: Size): Point {
  const fit = (value: number, max: number) => Math.max(0, Math.min(Number.isFinite(value) ? value : 0, max))
  return { x: fit(point.x, area.width - widget.width), y: fit(point.y, area.height - widget.height) }
}

export function nextCorner(point: Point, max: Point): Point {
  const right = point.x > max.x / 2
  const bottom = point.y > max.y / 2
  if (!max.x) return { x: 0, y: bottom ? 0 : max.y }
  if (!max.y) return { x: right ? 0 : max.x, y: 0 }
  return { x: bottom ? 0 : max.x, y: right ? max.y : 0 }
}
