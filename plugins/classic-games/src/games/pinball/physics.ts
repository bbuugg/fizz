/** 原创的通用弹球物理，不包含原版 Space Cadet 资源、音轨或球台布局。 */
export interface Ball { x: number; y: number; vx: number; vy: number }
export interface Point { x: number; y: number }
export const TABLE_WIDTH = 360
export const TABLE_HEIGHT = 560
export const BALL_RADIUS = 7

export function reflectSegment(ball: Ball, start: Point, end: Point, kick = 0): boolean {
  const dx = end.x - start.x, dy = end.y - start.y
  const length = dx * dx + dy * dy
  if (length === 0) return false
  const t = Math.max(0, Math.min(1, ((ball.x - start.x) * dx + (ball.y - start.y) * dy) / length))
  const x = ball.x - (start.x + t * dx), y = ball.y - (start.y + t * dy)
  const distance = Math.hypot(x, y)
  if (distance >= BALL_RADIUS || distance === 0) return false
  const nx = x / distance, ny = y / distance
  ball.x += nx * (BALL_RADIUS - distance)
  ball.y += ny * (BALL_RADIUS - distance)
  const dot = ball.vx * nx + ball.vy * ny
  if (dot >= 0) return false
  ball.vx -= 1.85 * dot * nx
  ball.vy -= 1.85 * dot * ny
  if (kick) { ball.vy = Math.min(ball.vy, -kick); ball.vx += nx * kick * 0.25 }
  return true
}

export function hitBumper(ball: Ball, bumper: Point & { radius: number }): boolean {
  const dx = ball.x - bumper.x, dy = ball.y - bumper.y
  const distance = Math.hypot(dx, dy), minimum = BALL_RADIUS + bumper.radius
  if (distance >= minimum || distance === 0) return false
  const nx = dx / distance, ny = dy / distance
  ball.x = bumper.x + nx * minimum
  ball.y = bumper.y + ny * minimum
  if (ball.vx * nx + ball.vy * ny >= 0) return false
  ball.vx = nx * 310
  ball.vy = ny * 310
  return true
}

/** 采用子步和速度上限，避免帧率下降时穿过细挡板。 */
export function integrate(ball: Ball, dt: number): void {
  ball.vy = Math.min(540, ball.vy + 430 * dt)
  const speed = Math.hypot(ball.vx, ball.vy)
  if (speed > 600) { ball.vx *= 600 / speed; ball.vy *= 600 / speed }
  ball.x += ball.vx * dt
  ball.y += ball.vy * dt
}
