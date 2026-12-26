// 妆面使用 400 × 480 的正面投影坐标。左右眼共用轮廓，眼神与反光仍在相机坐标下移动。
type Pen = CanvasRenderingContext2D

function wash(c: Pen, x: number, y: number, rx: number, ry: number, rgba: string) {
  c.save()
  c.translate(x, y)
  c.scale(rx, ry)
  const fade = c.createRadialGradient(0, 0, 0, 0, 0, 1)
  fade.addColorStop(0, rgba)
  fade.addColorStop(1, rgba.slice(0, 7) + '00')
  c.fillStyle = fade
  c.fillRect(-1, -1, 2, 2)
  c.restore()
}

function path(c: Pen, tint: string | CanvasGradient, d: string) {
  c.fillStyle = tint
  c.fill(new Path2D(d))
}

function gradient(c: Pen, top: number, bottom: number, ...colors: string[]) {
  const g = c.createLinearGradient(0, top, 0, bottom)
  colors.forEach((color, i) => g.addColorStop(i / (colors.length - 1), color))
  return g
}

function complexion(c: Pen) {
  c.fillStyle = gradient(c, 130, 480, '#d9afbd', '#f7d9d8', '#ffdfda', '#fbe0df')
  c.fillRect(0, 0, 400, 480)
  wash(c, 200, 261, 104, 160, '#ffefec9c')
  wash(c, 201, 430, 55, 30, '#b9536a33')
  wash(c, 200, 452, 44, 19, '#fff6f4a0')
  for (const side of [-1, 1]) {
    c.save()
    c.translate(200, 0)
    c.scale(side, 1)
    wash(c, 144, 276, 86, 122, '#aa52704a')
    wash(c, 115, 307, 73, 43, '#ed759386')
    wash(c, 86, 284, 61, 16, '#fff3ed96')
    wash(c, 82, 236, 64, 33, '#9a4b6cb5')
    wash(c, 116, 244, 33, 26, '#9f3855a0')
    wash(c, 79, 263, 52, 15, '#bf617ba0')
    wash(c, 74, 267, 32, 6, '#ffefeac0')
    path(c, gradient(c, 192, 214, '#57415cbe', '#92677289'),
      'M34 210 Q48 204 74 197 Q99 191 129 204 Q106 198 91 200 Q69 202 38 216Z')
    path(c, '#69395192', 'M39 244 Q70 211 121 230 Q76 216 39 244')
    // 鼻梁仅在两侧压暗，鼻翼不描黑边。
    wash(c, 19, 294, 13, 44, '#bf777e42')
    wash(c, 22, 341, 10, 10, '#a05a6553')
    path(c, '#874757ae', 'M6 346 Q12 339 20 343 Q14 343 6 346')
    c.restore()
  }
  wash(c, 200, 345, 30, 8, '#b9687785')
  wash(c, 200, 331, 24, 14, '#f1959a75')
  wash(c, 200, 298, 8, 36, '#fff9f6a6')
  wash(c, 198, 328, 10, 6, '#fff9f6e0')
  wash(c, 200, 381, 59, 26, '#e3657d85')
  // 唇色集中在内缘，唇峰和下唇高光随轮廓消隐。
  path(c, gradient(c, 372, 386, '#ed839595', '#ce395d', '#992748'),
    'M151 378 Q166 381 187 373 Q195 371 200 375 Q207 371 215 373 Q235 379 251 375 Q233 386 201 386 Q170 385 151 378Z')
  path(c, gradient(c, 380, 401, '#d24361', '#fa7586', '#f995a040'),
    'M153 378 Q198 387 249 376 Q226 398 204 400 Q180 400 153 378Z')
  path(c, '#84213fa9', 'M151 377 Q182 384 201 381 Q226 381 250 375 Q233 383 200 385 Q169 384 151 377')
  wash(c, 196, 391, 16, 3, '#fff0efa6')
  wash(c, 210, 391, 5, 2, '#fff3f0b3')
}

function disc(c: Pen, x: number, y: number, r: number, fill: string | CanvasGradient) {
  c.fillStyle = fill
  c.beginPath()
  c.arc(x, y, r, 0, 2 * Math.PI)
  c.fill()
}

function paintEye(c: Pen, side: number, open: number, dx: number, dy: number) {
  c.save()
  c.translate(200 + side * 81, 247)
  c.scale(side, 1)
  // 上眼皮沿弧线落到下睑，不压扁眼球或虹膜。
  const top = 19 - 43 * open
  const corner = 1 - 7 * open
  const upper = `M-42 6 C-21 ${top} 16 ${top - 3} 42 ${corner}`
  if (open > .04) {
    c.save()
    const shape = new Path2D(`${upper} C16 20 -21 19 -42 6Z`)
    c.clip(shape)
    c.fillStyle = gradient(c, -16, 16, '#9b829e', '#efe4e8', '#fff8f5')
    c.fillRect(-46, -25, 92, 48)
    c.save()
    c.translate(side * dx - 2, dy - 3)
    disc(c, 0, 0, 21, '#211b38')
    disc(c, 0, 0, 18.7, gradient(c, -17, 18, '#10152e', '#2a4167', '#6197b8', '#b9e4f5'))
    for (let i = 0; i < 48; i++) {
      c.rotate(Math.PI / 24)
      c.fillStyle = i % 3 === 0 ? '#d0edf850' : '#122a532e'
      c.fillRect(0, 10, 1, 5 + 3 * Math.sin(19 * i))
    }
    disc(c, 0, 0, 10.8, '#0e1125')
    wash(c, 0, -10, 23, 18, '#080822aa')
    disc(c, -7 * side, -5, 4.4, '#ffffff')
    disc(c, 8 * side, 7, 2.2, '#d5efff')
    c.restore()
    c.restore()
  }
  path(c, '#382238', `${upper} Q50 ${corner + 1} 55 ${corner - 10} Q45 ${corner - 3} 36 ${corner - 9} C8 ${top - 9} -24 ${top - 6} -42 6Z`)
  path(c, '#71394cbb', `M42 ${corner} Q29 13 5 15 Q30 15 44 ${corner}`)
  if (open > .5) {
    path(c, '#412339', 'M28 -13 Q41 -13 46 -21 Q44 -13 36 -10 M34 -9 Q46 -9 51 -16 Q48 -9 39 -6')
    wash(c, -37, 6, 6, 3, '#f48c9ab3')
  }
  c.restore()
}

export function createPortraitMap() {
  const base = document.createElement('canvas')
  base.width = 400
  base.height = 480
  complexion(base.getContext('2d')!)
  const canvas = base.cloneNode() as HTMLCanvasElement
  const c = canvas.getContext('2d')!
  let last = -1
  function draw(lid: number, x: number, y: number) {
    const open = Math.round(24 * Math.min(1, Math.max(0, (1 - lid) * 1.21)))
    const dx = Math.round(8 * x), dy = Math.round(5 * y)
    const key = (open * 17 + dx + 8) * 11 + dy + 5
    if (key === last) return false
    last = key
    c.drawImage(base, 0, 0)
    for (const side of [-1, 1]) paintEye(c, side, open / 24, dx, dy)
    return true
  }
  draw(.2, 0, 0)
  return { canvas, draw }
}
