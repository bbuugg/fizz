import type { Point } from './life'

export type Sample = Point & { time: number }
export type Flight = Point & { vx: number; vy: number }
export function release(samples: Sample[], now: number, position: Point, power: number): Flight | null {
  const recent = samples.filter(p => now - p.time <= 110)
  const first = recent[0], last = recent.at(-1)
  if (!first || !last || now - last.time > 60 || last.time - first.time < 8) return null
  const dx = last.x - first.x, dy = last.y - first.y
  const distance = Math.hypot(dx, dy)
  const speed = Math.min(1900, distance * 1000 / (now - first.time))
  if (speed < 420 || !power) return null
  return { x: position.x, y: position.y, vx: dx / distance * speed * power, vy: dy / distance * speed * power }
}

/** CSS px / s；分步避免低帧率下穿墙；低速触地后只算水平摩擦。 */
export function integrate(body: Flight, bounds: { maxX: number; maxY: number }, elapsed: number) {
  let { x, y, vx, vy } = body
  let impact = 0
  for (let remaining = Math.min(elapsed, .1); remaining > 0;) {
    const dt = Math.min(1 / 120, remaining)
    remaining -= dt
    vy += 2450 * dt
    x += vx * dt
    y += vy * dt
    if (x < 0 || x > bounds.maxX) {
      x = Math.max(0, Math.min(bounds.maxX, x))
      vx *= -.42
    }
    if (y < 0) { y = 0; vy = Math.abs(vy) * .32 }
    if (y >= bounds.maxY) {
      y = bounds.maxY
      if (vy > 200) impact = Math.max(impact, Math.min(1, vy / 1250))
      vy = vy > 500 ? -vy * .22 : 0
      vx *= Math.exp(-10 * dt)
    }
  }
  return { body: { x, y, vx, vy }, impact, done: y === bounds.maxY && !vy && Math.abs(vx) < 8 }
}
