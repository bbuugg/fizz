import { BufferGeometry, Color, Float32BufferAttribute } from 'three'
import { species } from './tank'

// 局部 +X 朝鱼嘴，+Y 向背鳍，±Z 是左右两侧。每一圈有独立的高度和厚度。
type Section = [x: number, y: number, z: number, height: number, depth: number]
export function fishGeometry(kind: number) {
  const positions: number[] = [], colors: number[] = [], parts: number[] = [], indices: number[] = []
  const [, , light, shade] = species[kind]
  const ray = kind === 7
  const height = [14, 15, 8, 19, 10, 12, 17, 5][kind]
  const depth = [10, 8, 6, 7, 9, 8, 8, 13][kind]
  function surface(part: number, paint: string, slices: number, sides: number, section: (u: number) => Section) {
    const color = new Color(paint)
    for (let i = 0; i <= slices; i++) {
      const [x, y, z, h, d] = section(i / slices)
      const start = parts.length
      for (let j = 0; j < sides; j++) {
        const a = j * Math.PI * 2 / sides
        positions.push(x, y + h * Math.cos(a), z + d * Math.sin(a))
        colors.push(color.r, color.g, color.b)
        parts.push(part)
        if (!i) continue
        const b = start + j, c = start + (j + 1) % sides
        indices.push(b - sides, c - sides, b, b, c - sides, c)
      }
    }
  }
  function oval(part: number, paint: string, x: number, y: number, z: number, rx: number, ry: number, rz: number, skew = 0) {
    surface(part, paint, 10, 12, u => {
      const t = -Math.cos(u * Math.PI), r = Math.sin(u * Math.PI)
      return [x + t * rx, y + skew * t, z, ry * r, rz * r]
    })
  }
  surface(0, light, 32, 24, u => {
    const t = -Math.cos(u * Math.PI), r = Math.sin(u * Math.PI) * (1 + .35 * t)
    return [2 + 25 * t, 1.2 * r, 0, height * r, depth * r]
  })
  if (ray) {
    oval(1, shade, -32, 0, 0, 23, 1.2, 1.2)
    for (const side of [-1, 1]) {
      surface(4, shade, 20, 12, u => {
        const r = Math.sin(Math.PI * u), span = 30 * r ** 2.4
        return [-20 + 40 * u, 0, side * (.5 * span + 4), 2 * r, span * .5 + 3 * r]
      })
    }
  } else {
    const tail = kind === 1 ? '#ffe441' : kind === 4 ? '#ff7959' : light
    const fan = kind === 5
    for (const side of [-1, 1]) {
      oval(1, tail, fan ? -30 : -27, side * 5, 0, fan ? 16 : 11, fan ? 11 : 6, 1.6, -side * 5)
      oval(2, shade, -1, -3, side * depth * .95, 8, 4, 1.5, 3)
    }
    oval(1, shade, -4, height, 0, 13, kind === 3 ? 9 : 5, 1.8, -4)
    oval(1, shade, -8, -height * .82, 0, 9, kind === 3 ? 8 : 4, 1.5, 4)
  }
  for (const side of [-1, 1]) {
    const z = side * depth * (ray ? .53 : .8), y = ray ? 4.7 : 1 + height * .28
    oval(3, '#fff6d0', 17, y, z, 3.8, 3.9, 3.4)
    oval(3, '#0c1838', 18, y, z + side * 1.3, 3.15, 3.2, 2.8)
    oval(3, '#ffffff', 19.4, y + 1.3, z + side * 3.2, .95, .95, .9)
  }
  oval(5, '#53203b', 26.5, -.6, 0, .85, .55, 2.4)
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setAttribute('pigment', new Float32BufferAttribute(colors, 3))
  geometry.setAttribute('part', new Float32BufferAttribute(parts, 1))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  return geometry
}
