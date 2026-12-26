import { cadence, wander, type Move } from './behavior'
import { species } from './tank'

export type Status = 'idle' | 'working' | 'approval'
export interface Point { x: number; y: number }
export interface Fish extends Point {
  kind: number; serial: number; vx: number; vy: number; goal: Point; until: number
  face: number; wave: number; bite: number; shy: number; sleep: boolean
  move: Move; started: number; tempo: number; power: number; tilt: number; bank: number; fin: number
}
export interface Pellet extends Point { age: number }
export const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n))
export const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
export const unit = (w: number, h: number) => clamp(Math.min(w / 650, h / 360), .28, 1.65)
export function syncSchool(old: Fish[], residents: number[], w: number, h: number): Fish[] {
  return residents.flatMap((count, kind) => Array.from({ length: count }, (_, serial) => {
    const found = old.find(f => f.kind === kind && f.serial === serial)
    if (found) return found
    const face = Math.random() < .5 ? -1 : 1
    const x = (.15 + .7 * Math.random()) * w, y = (species[kind][5] + Math.random() * .26 - .13) * h
    return { x, y, vx: face * 12, vy: 0, wave: Math.random() * 6, face, kind, serial,
      move: 'cruise' as const, started: 0, tempo: .84 + Math.random() * .32,
      power: .8, tilt: 0, bank: 0, fin: Math.random() * 6,
      goal: { x, y }, until: 0, bite: 0, shy: Math.random(), sleep: false }
  }))
}

/** 使用 CSS 像素与秒；鱼嘴碰到饲料才移除，同一颗只能被一条鱼吃到。 */
export function swim(school: Fish[], food: Pellet[], pointer: Point | null, status: Status,
  night: boolean, w: number, h: number, dt: number, time: number, motion: boolean, eat: (p: Point) => void) {
  if (!motion) {
    food.length = 0
    for (const f of school) f.bite = 0
    return
  }
  const size = unit(w, h)
  for (let i = food.length - 1; i >= 0; i--) {
    const p = food[i]
    p.age += dt
    p.y = Math.min(h * .82, p.y + dt * size * 23)
    p.x = clamp(p.x + Math.sin(p.age * 3 + i) * dt * 10 * size, size * 25, w - size * 25)
    if (p.age > 14) food.splice(i, 1)
  }
  const leader = school.find(f => f.kind === 2)
  for (const [i, f] of school.entries()) {
    const info = species[f.kind], radius = size * info[6] * 29
    const nearest = f.bite > .18 ? null : food.reduce<Pellet | null>((a, b) => {
      if (b.age < f.shy * .55 && distance(f, b) > radius * 2) return a
      return !a || distance(f, a) > distance(f, b) ? b : a
    }, null)
    const approval = status === 'approval'
    const curious = pointer && distance(f, pointer) < Math.max(w, h) * (.32 + .65 * f.shy)
    f.sleep = night && status === 'idle' && !nearest && !curious && Math.sin(time * .16 * f.tempo + f.shy * 6) < .35
    let { target, speed, power, tilt, bank } = wander(f, leader, w, h, size, time)
    if (nearest || approval || curious || f.sleep) {
      tilt = 0; bank = 0
      if (nearest) {
        target = nearest; speed = 145; power = 1.35
      } else if (approval) {
        target = { x: w * (.5 + .31 * Math.sin(i * 2.4)), y: h * (.36 + .12 * Math.cos(i * 2.4)) }
        speed = 80; power = .8
      } else if (pointer && curious) {
        target = pointer; speed = 64; power = .95
      } else {
        target = { x: (.15 + f.shy * .9) * w, y: h * .77 }
        speed = 9; power = .15
      }
    } else if (status === 'working') speed *= 1.45
    let dx = target.x - f.x, dy = target.y - f.y
    const d = Math.hypot(dx, dy) || 1
    const k = Math.min(size * info[4] * speed / d, nearest ? 5 : 1.8)
    dx *= k
    dy *= k
    for (const other of school) {
      if (f === other) continue
      const gap = distance(f, other) || .01
      if (gap < radius * 2 && !nearest) {
        const force = (radius * 2 - gap) / gap * 1.55
        dx += (f.x - other.x) * force
        dy += (f.y - other.y) * force
      } else if (f.kind === 2 && other.kind === 2 && gap < size * 190 && !pointer && !nearest) {
        dx += (other.vx - f.vx) * .15 + (other.x - f.x) * .11
        dy += (other.y - f.y) * .12
      }
    }
    const response = nearest || f.move === 'dart' ? 6 : f.move === 'glide' ? 1.3 : 2.6
    const blend = 1 - Math.exp(-dt * response)
    f.tilt += (tilt - f.tilt) * blend
    f.bank += (bank - f.bank) * blend
    f.power += (power - f.power) * blend
    f.vx += (dx - f.vx) * blend
    f.vy += (dy - f.vy) * blend
    f.x = clamp(f.x + f.vx * dt, radius * 1.18, w - radius * 1.18)
    f.y = clamp(f.y + f.vy * dt, radius + h * .05, h * .84)
    const pace = cadence[f.kind] * f.tempo
    const turn = dt * 5 * pace
    if (Math.abs(f.vx) > size * 4) f.face += clamp(Math.sign(f.vx) - f.face, -turn, turn)
    f.wave += dt * pace * (f.sleep ? 1 : 1.7 + f.power * 2 + Math.hypot(f.vx, f.vy) / size * .055)
    f.fin += dt * pace * (f.sleep ? 1.5 : 6 + 4 * (1 - Math.min(1, f.power)))
    f.bite = Math.max(0, f.bite - dt)
    if (nearest && (distance(nearest, { x: f.x + f.face * radius, y: f.y }) < radius * .65 || d < radius * .55)) {
      food.splice(food.indexOf(nearest), 1)
      f.bite = .44
      eat(nearest)
    }
  }
}
