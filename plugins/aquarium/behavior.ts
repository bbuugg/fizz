import type { Fish, Point } from './school'
import { species } from './tank'

// 自主行为按鱼种加权。短冲后强制滑行，避免每一帧都重新抽签。
export type Move = 'cruise' | 'dart' | 'glide' | 'hover' | 'circle' | 'graze' | 'rise' | 'shoal' | 'sweep'
const habits: Move[][] = [
  ['circle', 'hover', 'circle', 'dart', 'cruise'],
  ['cruise', 'sweep', 'dart', 'sweep', 'glide'],
  ['shoal', 'dart', 'shoal', 'hover'],
  ['rise', 'hover', 'cruise', 'rise', 'glide'],
  ['graze', 'cruise', 'graze', 'glide'],
  ['hover', 'circle', 'rise', 'hover', 'dart'],
  ['dart', 'graze', 'circle', 'cruise'],
  ['sweep', 'glide', 'sweep', 'cruise']
]
// 时长范围（秒）、目标速度、推进时的摆幅。
const moves: Record<Move, [number, number, number, number]> = {
  cruise: [2.8, 6, 42, .84], dart: [.45, 1.05, 139, 1.5], glide: [1.1, 2.8, 30, .18],
  hover: [1.5, 3.8, 10, .27], circle: [4, 7, 60, .95], graze: [4, 7, 43, .58],
  rise: [3, 5, 35, .65], shoal: [2, 5, 66, .9], sweep: [4, 8, 63, 1.05]
}
export const cadence = [1.1, .96, 1.48, .77, .72, .86, 1.16, .58]

function choose(f: Fish, w: number, h: number, size: number, time: number, random: () => number) {
  const choices = habits[f.kind].filter(move => move !== f.move)
  f.move = f.move === 'dart' ? 'glide' : choices[Math.floor(random() * choices.length)]
  const [min, max] = moves[f.move]
  f.started = time
  f.until = time + (min + random() * (max - min)) / f.tempo
  const sign = f.x < .22*w ? 1 : f.x > .78*w ? -1 : Math.sign(f.vx || f.face || 1)
  const depth = species[f.kind][5]
  let x = (.13 + random() * .74) * w, y = (depth + random() * .36 - .18) * h
  switch (f.move) {
    case 'hover': x = f.x; y = f.y; break
    case 'dart': x = f.x + sign * size * 165; break
    case 'glide': x = f.x + sign * size * 115; y = f.y + f.vy * .38; break
    case 'circle': x = f.x + sign * 43 * size; y = f.y; break
    case 'graze': x = f.x + sign * 65 * size; y = h * (f.kind === 4 ? .79 : .68); break
    case 'rise': x = f.x + sign * 55 * size; y = h * (.16 + random() * .14); break
    case 'sweep': x = f.x < w / 2 ? w * .91 : w * .09; break
  }
  f.goal = { x: Math.max(.1*w, Math.min(.9*w, x)), y: Math.max(.13*h, Math.min(.8*h, y)) }
}

export function wander(f: Fish, leader: Fish | undefined, w: number, h: number, size: number, time: number, random = Math.random) {
  if (time >= f.until) choose(f, w, h, size, time, random)
  const progress = Math.min(1, (time - f.started) / (f.until - f.started))
  const angle = progress * 2 * Math.PI
  let { x, y } = f.goal
  let [, , speed, power] = moves[f.move]
  let tilt = 0, bank = 0
  const phase = time * f.tempo + f.shy * 6
  switch (f.move) {
    case 'circle':
      x += size * 48 * Math.cos(angle + f.shy * 6)
      y += size * 30 * Math.sin(angle + f.shy * 6)
      bank = .29 * Math.cos(angle + f.shy * 6)
      break
    case 'sweep':
      y += size * 68 * Math.sin(angle)
      bank = .36 * Math.sin(angle)
      power *= .65 + .55 * Math.cos(angle * 2)
      break
    case 'dart': speed *= 1.3 - progress * .65; break
    case 'glide': speed *= 1.35 - progress; break
    case 'hover':
      y += size * 6 * Math.sin(phase * 2)
      tilt = .16 + .07 * Math.sin(phase * 2)
      break
    case 'graze': {
      const peck = Math.max(0, Math.sin(angle * 3)) ** 3
      x += size * 18 * Math.sin(angle + f.shy * 6)
      y += size * 12 * peck
      tilt = -.13 - .45 * peck
      break
    }
    case 'rise': tilt = .23 * Math.sin(progress * Math.PI); break
    case 'shoal':
      if (leader && leader !== f) {
        x = leader.x - leader.face * size * (34 + f.serial % 3 * 19)
        y = leader.y + size * (f.serial % 2 ? 23 : -23) + size * 7 * Math.sin(phase)
      }
      break
    case 'cruise':
      y += size * 16 * Math.sin(phase * 1.4)
      speed *= .85 + .32 * Math.sin(phase * 2)
      break
  }
  const target: Point = { x: Math.max(.05*w, Math.min(.95*w, x)), y: Math.max(.1*h, Math.min(.83*h, y)) }
  return { target, speed: speed * f.tempo, power, tilt, bank }
}
