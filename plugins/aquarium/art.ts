import { clamp, type Fish } from './school'
import { species } from './tank'

export type Ctx = CanvasRenderingContext2D
type Paint = string | CanvasGradient
export function oval(c: Ctx, x: number, y: number, rx: number, ry: number, paint: Paint, tilt = 0) {
  c.beginPath(); c.ellipse(x, y, rx, ry, tilt, 0, 2 * Math.PI); c.fillStyle = paint; c.fill()
}
const shapes = new Map<string, Path2D>()
export function path(c: Ctx, data: string, fill: Paint, edge?: string, width = 1) {
  let p = shapes.get(data)
  if (!p) { p = new Path2D(data); shapes.set(data, p) }
  c.fillStyle = fill; c.fill(p)
  if (edge) { c.strokeStyle = edge; c.lineWidth = width; c.stroke(p) }
  return p
}
export function gradient(c: Ctx, y: number, end: number, ...colors: string[]) {
  const g = c.createLinearGradient(0, y, 0, end)
  colors.forEach((color, i) => g.addColorStop(i / (colors.length - 1), color))
  return g
}
export function line(c: Ctx, color: string, width: number, ...points: number[]) {
  c.beginPath(); c.moveTo(points[0], points[1]); c.lineCap = 'round'
  for (let i = 2; i < points.length; i += 2) c.lineTo(points[i], points[i + 1])
  c.strokeStyle = color; c.lineWidth = width; c.stroke()
}

const ink = '#162d4a'
const white = '#fffde9'
const body = 'M-22 -4 Q-2 -24 17 -13 Q27 -9 29 0 Q15 21 -6 13 Q-16 9 -22 4Z'
const stripes = ['M-18 -13Q-9 0 -18 13L-11 16Q-3 0 -11 -16Z', 'M4 -20Q-6 -4 3 19L10 18Q2 -1 12 -18Z']
/** 头部、躯干、尾柄与尾鳍分别变换。转向时收窄侧面，尾鳍滞后半拍。 */
export function drawFish(c: Ctx, f: Fish, scale: number, approval = false) {
  const { kind, face, wave, bite } = f
  const [, , light, shade, , , length] = species[kind]
  const fin = kind === 1 ? '#ffe258' : light
  const width = scale * length * (approval ? 1.08 : 1)
  const tail = Math.sin(wave) * f.power, sway = Math.sin(wave - .9) * f.power
  c.save(); c.translate(f.x, f.y + Math.sin(wave * .51) * 1.4 * width)
  c.rotate((clamp(f.vy / (Math.abs(f.vx) + 45), -.36, .36) - f.tilt) * Math.sign(face))
  c.scale(width * (face < 0 ? -1 : 1) * (.22 + .78 * Math.abs(face)), width)
  if (kind === 7) {
    c.save(); c.rotate(.21 * tail)
    path(c, 'M-10 -2Q-39 -9 -53 6Q-36 -5 -10 3Z', '#73e7eb'); c.restore()
    c.save(); c.scale(1, .9 + tail * .17)
    path(c, 'M27 0Q24 -13 -17 -29Q-9 -12 -23 0Q-10 10 -18 29Q18 17 27 0', gradient(c, -27, 28, light, shade, '#aa95fc', light), '#adebfa')
    for (let n = 0; n < 18; n++) oval(c, -12 + n % 5 * 5, Math.sin(n * 13) * 15, 1.15, 1.15, '#bdfcff')
    c.restore()
  } else {
    c.scale(kind === 4 ? 1.15 : 1, kind === 3 ? 1.45 : kind === 2 || kind === 4 ? .7 : kind === 6 ? 1.2 : 1)
    c.save(); c.translate(-18, 0); c.rotate(.22 * tail); c.scale(.87 + .14 * sway, 1)
    if (kind === 5) {
      path(c, 'M0 0C-13 -26 -43 -21 -42 -8Q-34 -7 -46 6Q-32 9 -31 20Q-12 27 0 0', gradient(c, -20, 20, light, '#8e57d6', '#ff91ba'), '#ffd4ea')
    } else {
      path(c, 'M2 -2Q-9 -6 -19 -13Q-15 -2 -20 13Q-9 9 2 3Z', fin, '#153753aa', 1.4)
    }
    for (let i = -2; i <= 2; i++) line(c, '#ffffff66', .7, -2, 0, kind === 5 ? -31 : -16, i * 4 + sway)
    c.restore()
    c.save(); c.rotate(sway * .06)
    path(c, kind === 3 ? 'M-16 -7L-20 -30Q4 -21 12 -8M-14 7L-17 29Q4 20 11 9' : 'M-18 -6Q-11 -24 5 -18L14 -11Z', shade, '#ffffff80')
    if (kind === 3 || kind === 5) {
      line(c, light, 1.3, 7, 9, 3, 21, -3 + tail * 5, 32)
      line(c, light, 1, 3, 10, -3, 18, -10 + tail * 4, 30)
    }
    c.restore()
    const shape = path(c, body, gradient(c, -16, 16, light, shade, light, '#fffded'), '#143455bb', 1.5)
    c.save(); c.clip(shape)
    if (kind === 0 || kind === 3 || kind === 6) {
      for (const stripe of stripes) path(c, stripe, kind === 0 ? white : ink, kind === 0 ? ink : white, 1.5)
      if (kind === 6) oval(c, -11, -4, 5, 5, ink)
    } else if (kind === 1) {
      path(c, 'M-23 -4Q-5 -19 21 -7Q-2 -9 0 0Q-1 6 -23 4Z', '#102050')
      oval(c, -9, -4, 6.5, 3, light, -.26)
    } else if (kind === 2) {
      oval(c, -8, 7, 18, 8, '#ff425e'); line(c, '#70fff6', 4, -22, -1, 13, -3)
    } else if (kind === 4) {
      oval(c, -12, 3, 8, 8, '#ef5337'); oval(c, 6, -9, 11, 10, '#ff692c'); oval(c, 0, 6, 4, 4, ink)
    } else {
      for (let n = 0; n < 18; n++) oval(c, n % 6 * 4 - 14, Math.floor(n / 6) * 5 - 6, 1.1, 1, '#ffefe6aa')
    }
    oval(c, 3, -11, 12, 2, '#ffffff55', -.08); c.restore()
    c.save(); c.translate(9, 4); c.rotate(.22 * Math.sin(f.fin))
    path(c, 'M0 0Q-6 -3 -14 7Q-2 11 0 0', fin, '#10335988'); c.restore()
  }
  if (f.sleep || bite > .16) path(c, 'M14 -3Q18 1 22 -4', 'transparent', ink, 1.9)
  else {
    oval(c, 18, -4, 4.8, 5.1, white); oval(c, 19, -4, 3.65, 4, ink); oval(c, 20, -5.4, 1.35, 1.4, 'white')
  }
  if (bite > .26) oval(c, 27, 1, 2 + bite * 3, 3, '#842f3e')
  else path(c, 'M22 2Q24 5 28 1', 'transparent', ink, 1.15)
  c.restore()
}

export function octopus(c: Ctx, x: number, y: number, size: number, t: number, inkAge: number) {
  c.save(); c.translate(x, y); c.scale(size, size)
  for (let i = -3; i <= 3; i++) {
    const tip = i * 10 + Math.sin(i + t * 2) * 3
    c.beginPath(); c.moveTo(i * 4, -5); c.quadraticCurveTo(i * 7, 19, tip, 5 + 4 * Math.sin(t * 2 + i))
    c.lineWidth = 7; c.lineCap = 'round'; c.strokeStyle = i % 2 ? '#be5ea5' : '#ff94ae'; c.stroke()
  }
  oval(c, 0, -12, 19, 18 + Math.sin(t), gradient(c, -30, 6, '#ffbdba', '#eb679d', '#ab4aa0'))
  oval(c, -7, -23, 6, 2.7, '#ffffff77', -.4)
  for (const i of [-1, 1]) {
    oval(c, i * 8, -11, 4.5, 5, white); oval(c, i * 8, -10, 2.8, 3.4, ink); oval(c, i * 8 + 1, -11, 1, 1, white)
  }
  oval(c, 0, -5, 3.5, inkAge < 1 ? 4 : 2, '#852d60')
  c.restore()
  drawInk(c, x, y, size, inkAge)
}

export function drawInk(c: Ctx, x: number, y: number, size: number, inkAge: number) {
  if (inkAge >= 3) return
  c.save(); c.translate(x, y); c.scale(size, size)
  for (let i = 0; i < 16; i++) {
    c.globalAlpha = .7 * (1 - inkAge / 3)
    oval(c, (Math.sin(i * 4) * 26 - 27) * inkAge, -6 - (20 + i * 3) * inkAge, 4 + inkAge * 12, 6 + inkAge * 12, '#242055')
  }
  c.restore()
}
