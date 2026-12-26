// 桌宠尺寸下优先读清轮廓：用简洁的色块、眼线和两点高光代替写实妆面。
type Pen = CanvasRenderingContext2D
const width = 400, height = 480
const ink = '#302838'
// 对应头部局部坐标：眼睛 .020、鼻底 -.044、嘴 -.072。
const mouthY = 389
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

function fill(c: Pen, shape: string, color: string | CanvasGradient) {
  c.fillStyle = color
  c.fill(new Path2D(shape))
}

function stroke(c: Pen, shape: string, color: string, weight: number) {
  c.strokeStyle = color
  c.lineWidth = weight
  c.lineCap = 'round'
  c.lineJoin = 'round'
  c.stroke(new Path2D(shape))
}

function oval(c: Pen, x: number, y: number, rx: number, ry: number, color: string | CanvasGradient) {
  c.fillStyle = color
  c.beginPath()
  c.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2)
  c.fill()
}

function paintBase(c: Pen, skin: string) {
  c.fillStyle = skin
  c.fillRect(0, 0, width, height)
  for (const side of [-1, 1]) {
    c.save()
    c.translate(200, 0)
    c.scale(side, 1)
    // 少量暖杏色只点在颊顶，底色仍与腿脚一致。
    oval(c, 94, 318, 21, 8, '#d8896d28')
    stroke(c, 'M36 222 Q66 207 94 220', '#8d6d6f', 5)
    c.restore()
  }
  // 鼻尖的体积来自网格，贴图只在鼻底留很短的阴影。
  stroke(c, 'M194 351 Q199 354 205 351', '#9f6756', 3.5)
}

function paintEye(c: Pen, side: number, open: number, dx: number, dy: number, joy: number) {
  c.save()
  c.translate(200 + side * 69, 264)
  c.scale(side * .96, .98)
  if (open <= .06) {
    stroke(c, `M-34 1 Q0 ${13 - 38 * joy} 33 -3`, ink, 7)
    c.restore()
    return
  }

  // 合眼时只让眼皮收拢，虹膜不拉伸；视线也不超出眼眶。
  const top = 4 - 31 * open, bottom = 5 + 22 * open
  const upper = `M-35 4 C-24 ${top} 11 ${top - 5 * open} 34 -3`
  const shape = new Path2D(`${upper} C28 ${bottom} -20 ${bottom} -35 4Z`)
  c.fillStyle = '#fff9ef'
  c.fill(shape)
  c.save()
  c.clip(shape)
  const iris = c.createLinearGradient(0, -20, 0, 26)
  iris.addColorStop(0, '#233347')
  iris.addColorStop(.65, '#427c93')
  iris.addColorStop(1, '#95d1d3')
  const x = side * dx, y = dy - 1
  oval(c, x, y, 20, 22, '#273447')
  oval(c, x, y, 18, 19, iris)
  // 虹膜下缘透光，瞳孔上方保留上睑投影；眼睛移动时反光不随瞳孔等距平移。
  stroke(c, `M${x-13} ${y+9} Q${x} ${y+23} ${x+13} ${y+9}`, '#c2fff592', 2.2)
  oval(c, x, y - 2, 10, 12, '#202a3e')
  const shade = c.createLinearGradient(0, top, 0, 3)
  shade.addColorStop(0, '#211933b0')
  shade.addColorStop(1, '#21193300')
  c.fillStyle = shade
  c.fillRect(-36, top, 72, 34)
  oval(c, x * .65 - side * 6, y * .65 - 8, 4.8, 5.3, '#ffffff')
  oval(c, x + side * 8, y + 7, 2.5, 2.5, '#e7ffff')
  c.restore()
  stroke(c, `M33 -2 C28 ${bottom} -18 ${bottom} -34 5`, '#795563', 2.5)
  stroke(c, upper, ink, 6)
  stroke(c, 'M31 -4 Q37 -3 40 -8', ink, 4)
  c.restore()
}

function paintMouth(c: Pen, jaw: number, joy: number) {
  c.save()
  c.translate(200, mouthY)
  if (jaw > 0) {
    const w = 8 + 12 * jaw, h = 3 + 11 * jaw
    fill(c, `M${-w} -2 Q0 ${3 + joy * 5} ${w} -3 Q${w * .7} ${h} 0 ${h} Q${-w * .7} ${h} ${-w} -2Z`, '#693d48')
    oval(c, 0, h * .67, w * .38, h * .22, '#d88a85')
  } else {
    const w = 12 + 9 * joy
    stroke(c, `M${-w} -2 Q0 ${7 + joy * 8} ${w} -3`, '#855153', 5)
  }
  c.restore()
}

export function createPortraitMap(skin: string) {
  const base = document.createElement('canvas')
  base.width = width
  base.height = height
  paintBase(base.getContext('2d')!, skin)
  const canvas = base.cloneNode() as HTMLCanvasElement
  const c = canvas.getContext('2d')!
  let last = -1
  function draw(lid: number, x: number, y: number, mouth = 0, joy = 0) {
    const open = Math.round(24 * clamp((1 - lid) * 1.22, 0, 1))
    const dx = Math.round(7 * clamp(x, -1, 1)), dy = Math.round(5 * clamp(y, -1, 1))
    const jaw = Math.round(12 * clamp(mouth, 0, 1)), smile = Math.round(6 * clamp(joy, 0, 1))
    const key = ((((open * 15 + dx + 7) * 11 + dy + 5) * 13 + jaw) * 7 + smile)
    if (key === last) return false
    last = key
    c.drawImage(base, 0, 0)
    for (const side of [-1, 1]) paintEye(c, side, open / 24, dx, dy, smile / 6)
    paintMouth(c, jaw / 12, smile / 6)
    return true
  }
  draw(.19, 0, 0)
  return { canvas, draw }
}
