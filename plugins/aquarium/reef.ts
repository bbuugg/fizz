import { gradient, line, oval, path, type Ctx } from './art'
import { unit } from './school'
import type { Tank } from './tank'

export const palettes = [
  ['#71efdc', '#1696af', '#095281', '#073356', '#ffe9b3', '#cf966f'],
  ['#ffcf93', '#cd6f8b', '#624587', '#22295c', '#ffc490', '#ac6367'],
  ['#3289a6', '#144b81', '#142657', '#081738', '#859bc7', '#424b86']
]
export function lighting(theme: number, hour: number) {
  if (theme !== 3) return theme
  return hour < 6 || hour >= 20 ? 2 : hour < 8 || hour >= 17 ? 1 : 0
}
function coral(c: Ctx, x: number, y: number, length: number, angle: number, depth: number, color: string) {
  const tx = x + Math.sin(angle) * length, ty = y - Math.cos(angle) * length
  line(c, color, length * .34, x, y, tx, ty)
  if (!depth) { oval(c, tx, ty, length * .24, length * .24, '#ffdfbc'); return }
  coral(c, tx, ty, length * .74, angle - .42, depth - 1, color)
  coral(c, tx, ty, length * .69, angle + .55, depth - 1, color)
}

/** 远景、沙床、珊瑚与静态摆件只在尺寸或布景变化时重绘。 */
export function paintReef(c: Ctx, w: number, h: number, theme: number, visible: boolean[]) {
  const s = unit(w, h), colors = palettes[theme]
  c.fillStyle = gradient(c, 0, h, ...colors.slice(0, 4)); c.fillRect(0, 0, w, h)
  for (let n = 0; n < 3; n++) {
    c.fillStyle = ['#05285625', '#092b573d', '#031d444d'][n]
    c.beginPath(); c.moveTo(0, h)
    for (let x = 0; x <= w + 4; x += 4) {
      const u = x / w
      c.lineTo(x, h * (.68 + n * .095 - .27 * (2 * u - 1) ** 2 + .06 * Math.sin(15 * u + n * 8) + .015 * Math.cos(x / s * .22)))
    }
    c.lineTo(w, h); c.fill()
  }
  if (visible[2]) {
    c.save(); c.translate(w * .72, h * .87); c.scale(s, s); c.rotate(.07)
    for (const i of [-1, 0, 1]) {
      c.fillStyle = gradient(c, -78, 0, '#7bb7bb', '#345677'); c.fillRect(i * 34 - 9, -78, 18, 84)
      for (let j = 0; j < 3; j++) line(c, '#2f566e9c', 2, i * 34 + j * 5 - 5, -72, i * 34 + j * 5 - 5, 1)
      c.fillRect(i * 34 - 13, -78, 26, 8)
    }
    path(c, 'M-55 -78L0 -104L55 -78Z', '#5f92a6', '#9edbca', 4); c.restore()
  }
  if (visible[1]) {
    c.save(); c.translate(.266 * w, h * .87); c.scale(s, s); c.rotate(-.19)
    line(c, '#6c4342', 5, 0, -92, 0, -12); line(c, '#844e41', 4, -32, -70, 32, -70)
    path(c, 'M-26 -69L28 -69Q17 -53 30 -34L6 -39L-5 -33L-27 -35Q-18 -50 -26 -69', '#e4cb9c')
    path(c, 'M-58 -32Q0 -15 57 -28L35 13L-36 18Z', '#884452', '#efae79', 3)
    for (let j = -2; j <= 2; j++) oval(c, j * 15, -10, 5, 5, '#273152')
    c.restore()
  }
  for (let i = 0; i < 10; i++) {
    const x = (i % 2 ? w : 0) + (i % 2 ? -1 : 1) * (i * 22 + 12) * s
    const y = h * (.79 + .05 * Math.sin(i))
    oval(c, x, y + 18 * s, 46 * s, 41 * s, gradient(c, y - 18 * s, y + 34 * s, '#407c89', '#192e58'), i)
    if (i < 7) coral(c, x, y - 4 * s, (19 + i % 3 * 5) * s, Math.cos(i) * .33, 4, i % 2 ? '#fb877c' : '#d574aa')
  }
  c.fillStyle = gradient(c, .84 * h, h, colors[4], colors[5]); c.beginPath(); c.moveTo(0, h)
  for (let x = 0; x <= w + 5; x += 5) c.lineTo(x, h * (.88 + .024 * Math.cos(x / w * 10)))
  c.lineTo(w, h); c.fill()
  for (let i = 0; i < 185; i++) {
    const x = (i * .618 % 1) * w, y = (.943 + .047 * Math.sin(i * 7.47)) * h
    oval(c, x, y, s * (1 + (i % 4)), s * 1.14, i % 3 ? '#91626166' : '#fff9c49c', .32 * Math.cos(i))
  }
  if (visible[0]) {
    c.save(); c.translate(w * .37, h * .93); c.scale(s, s)
    oval(c, 0, 3, 30, 5, '#70357855')
    for (let j = -3; j <= 3; j++) oval(c, j * 5.6, -11 - (3 - Math.abs(j)) * 1.6, 6, 15, j % 2 ? '#cc74af' : '#f7afc8', j * .32)
    oval(c, 0, -8, 12, 12, gradient(c, -20, 4, 'white', '#d8fdff', '#ad9dea')); oval(c, -4, -13, 3, 3, 'white')
    oval(c, 0, -1, 23, 4, '#f390ae'); c.restore()
  }
  c.save(); c.translate(w * .64, h * .947); c.scale(.82 * s, .64 * s); c.rotate(.4)
  path(c, 'M0 -24L6 -6L24 -5L9 5L14 21L0 10L-16 21L-10 4L-23 -5L-6 -6Z', '#ff7158', '#ffb17a', 3)
  for (let j = 0; j < 5; j++) { oval(c, 0, -10, 2, 2, '#ffd599'); c.rotate(2 * Math.PI / 5) }
  c.restore()
}

export function water(c: Ctx, w: number, h: number, t: number, state: Tank, night: boolean) {
  const size = unit(w, h)
  c.save()
  for (let i = 0; i < 6; i++) {
    const x = w * (i * .22 + Math.sin(t * .28 + i) * .045)
    c.fillStyle = gradient(c, 0, h * .9, night ? '#9cfaff14' : '#ffffcf36', '#ccffff00')
    c.beginPath(); c.moveTo(x, 0); c.lineTo(x + w * .058, 0); c.lineTo(x - w * .12, h); c.lineTo(x - w * .26, h); c.fill()
  }
  for (let i = 0; i < 75; i++) {
    const x = (i * .618 % 1) * w + Math.sin(t + i) * size * 14
    const y = h * (1 - (i * .47 + t * (i % 3 + 1) * .012) % 1)
    oval(c, x, y, 1.3 * size, 1.3 * size, i % 4 ? '#ffffff69' : '#fcffc5cc')
  }
  for (let i = 0; i < 4; i++) {
    c.beginPath()
    for (let x = 0; x < w + 8; x += 8) c.lineTo(x, size * (4 + 4 * i + Math.sin(x * .05 + i + t) * 3 + Math.cos(x * .11 - t) * 2))
    c.lineWidth = (4 - i) * size; c.strokeStyle = '#dfffff55'; c.stroke()
  }
  if (state.rain) for (let i = 0; i < 30; i++) {
    const p = (i * .337 + t * .89) % 1, x = w * (i * .618 % 1), y = h * (.02 + (i % 5) * .017)
    if (p < .42) line(c, '#f4fdff96', size, x + 4, y * (p / .42) - size * 15, x, y * p / .42)
    else {
      c.globalAlpha = 1 - p; c.beginPath(); c.ellipse(x, y, 22 * size * p, 5 * size * p, 0, 0, Math.PI * 2)
      c.strokeStyle = 'white'; c.stroke(); c.globalAlpha = 1
    }
  }
  if (state.visible[3]) for (let i = 0; i < 3; i++) {
    c.save(); c.translate(w * (.15 + .33 * i) + size * 40 * Math.sin(t * .33 + i), h * (.25 + .09 * Math.sin(t + i * 5)))
    c.scale(size, size); c.globalAlpha = .72
    for (let k = -2; k <= 2; k++) {
      c.beginPath(); c.moveTo(k * 5, 0); c.bezierCurveTo(k * 5 + 10, 12, k * 5 - 12, 14, k * 6 + 6 * Math.sin(t * 2 + k), 33 + k * 3)
      c.strokeStyle = '#ffcbff'; c.lineWidth = 1.6; c.stroke()
    }
    c.scale(1 + .12 * Math.sin(t * 2), 1)
    path(c, 'M-19 0C-18 -30 17 -30 19 0Q10 6 0 0Q-10 6 -19 0', gradient(c, -22, 5, '#fefeff', '#e793ff', '#73fbff'))
    c.restore()
  }
  c.restore()
}

export function kelp(c: Ctx, w: number, h: number, t: number) {
  const s = unit(w, h)
  for (let i = 0; i < 29; i++) {
    const side = i % 2 ? 1 : -1, x = (i % 2 ? 0 : w) + side * (i * i * .177 + 4) * s
    const length = (42 + (1 + Math.cos(i * 4)) * 40) * s
    c.save(); c.translate(x, h * (.935 + .026 * Math.sin(i))); c.rotate(Math.sin(t * .9 + i) * .12 + .24 * Math.cos(i))
    c.beginPath(); c.moveTo(0, 0)
    c.bezierCurveTo(-24 * s, -length * .6, 16 * s, -length * .72, 6 * s, -length)
    c.bezierCurveTo(29 * s, -length * .76, -4 * s, -length * .44, 6 * s, 0)
    c.fillStyle = gradient(c, -length, 0, i % 3 ? '#66d9ad' : '#cde36e', '#09596c'); c.fill(); c.restore()
  }
}
