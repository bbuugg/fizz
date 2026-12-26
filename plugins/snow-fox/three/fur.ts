import * as THREE from 'three'
import type { Disposer } from './palette'

export const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v))
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t

/** 支持正反方向的 smoothstep（edge0 > edge1 时反向过渡）。 */
export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1)
  return t * t * (3 - 2 * t)
}

function hash3(ix: number, iy: number, iz: number): number {
  let h = Math.imul(ix, 374761393) ^ Math.imul(iy, 668265263) ^ Math.imul(iz, 1440662683)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  h = h ^ (h >>> 16)
  return (h >>> 0) / 2147483647.5 - 1
}

/** 确定性三维值噪声，返回 [-1, 1]。 */
export function noise3(x: number, y: number, z: number): number {
  const ix = Math.floor(x)
  const iy = Math.floor(y)
  const iz = Math.floor(z)
  const fx = x - ix
  const fy = y - iy
  const fz = z - iz
  const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10)
  const uy = fy * fy * fy * (fy * (fy * 6 - 15) + 10)
  const uz = fz * fz * fz * (fz * (fz * 6 - 15) + 10)

  const c000 = hash3(ix, iy, iz)
  const c100 = hash3(ix + 1, iy, iz)
  const c010 = hash3(ix, iy + 1, iz)
  const c110 = hash3(ix + 1, iy + 1, iz)
  const c001 = hash3(ix, iy, iz + 1)
  const c101 = hash3(ix + 1, iy, iz + 1)
  const c011 = hash3(ix, iy + 1, iz + 1)
  const c111 = hash3(ix + 1, iy + 1, iz + 1)

  const x00 = lerp(c000, c100, ux)
  const x10 = lerp(c010, c110, ux)
  const x01 = lerp(c001, c101, ux)
  const x11 = lerp(c011, c111, ux)
  return lerp(lerp(x00, x10, uy), lerp(x01, x11, uy), uz)
}

/** 均匀节点 Catmull-Rom 样条：values 首尾即 u=0 / u=1 的端点值。 */
export function knotSpline(values: readonly number[], u: number): number {
  const n = values.length
  const pos = clamp(u, 0, 1) * (n - 1)
  const i = Math.min(n - 2, Math.floor(pos))
  const t = pos - i
  const p0 = values[Math.max(0, i - 1)]
  const p1 = values[i]
  const p2 = values[i + 1]
  const p3 = values[Math.min(n - 1, i + 2)]
  return 0.5 * (
    2 * p1 +
    (-p0 + p2) * t +
    (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t +
    (-p0 + 3 * p1 - 3 * p2 + p3) * t * t * t
  )
}

type Vec3Tuple = [number, number, number]

export interface LoftOptions {
  uSegs: number
  vSegs: number
  /** 参数域起点（默认 0） */
  uMin?: number
  /** 参数域终点（默认 1） */
  uMax?: number
  /** u ∈ [uMin, uMax]，theta ∈ [0, 2π]（theta=0 通常在截面顶部 +Y） */
  point: (u: number, theta: number) => Vec3Tuple
  /** 顶点色函数 */
  color: (x: number, y: number, z: number, u: number, theta: number) => THREE.Color
  /** UV 重复尺度（默认 [1, 1]） */
  uvRepeat?: [number, number]
}

/**
 * 参数曲面放样：带有限差分解析法线（接缝与极点都平滑，不依赖顶点焊接），
 * 三角面绕序保证与解析外法线一致（n = tu × tt，所以 point 的参数方向决定法线朝内还是朝外）。
 */
export function buildLoft(opts: LoftOptions): THREE.BufferGeometry {
  const { uSegs, vSegs, point, color } = opts
  const uMin = opts.uMin ?? 0
  const uMax = opts.uMax ?? 1
  const [ru, rv] = opts.uvRepeat ?? [1, 1]
  const cols = vSegs + 1
  const rows = uSegs + 1
  const count = rows * cols

  const positions = new Float32Array(count * 3)
  const normals = new Float32Array(count * 3)
  const colors = new Float32Array(count * 3)
  const uvs = new Float32Array(count * 2)
  const indices: number[] = []

  const epsU = Math.max(1e-4, (uMax - uMin) * 1e-4)
  const epsT = 1e-4

  for (let i = 0; i < rows; i++) {
    const u = lerp(uMin, uMax, i / uSegs)
    // 差分在端点内缩，避免极点处切向量退化
    const ua = Math.max(uMin, u - epsU)
    const ub = Math.min(uMax, u + epsU)
    for (let j = 0; j <= vSegs; j++) {
      const theta = (j / vSegs) * Math.PI * 2
      const p = point(u, theta)
      const idx = i * cols + j

      positions[idx * 3] = p[0]
      positions[idx * 3 + 1] = p[1]
      positions[idx * 3 + 2] = p[2]

      const a = point(ua, theta)
      const b = point(ub, theta)
      const tuX = b[0] - a[0]
      const tuY = b[1] - a[1]
      const tuZ = b[2] - a[2]

      const c = point(u, theta - epsT)
      const d = point(u, theta + epsT)
      const ttX = d[0] - c[0]
      const ttY = d[1] - c[1]
      const ttZ = d[2] - c[2]

      // n = tu × tt（配合 (a, d, c) 绕序朝外）
      let nx = tuY * ttZ - tuZ * ttY
      let ny = tuZ * ttX - tuX * ttZ
      let nz = tuX * ttY - tuY * ttX
      let len = Math.hypot(nx, ny, nz)
      if (len < 1e-10) {
        // 极点兜底：用附近截面法线或轴向法线
        const nearU = u < (uMin + uMax) / 2 ? uMin + (uMax - uMin) * 0.01 : uMax - (uMax - uMin) * 0.01
        const e0 = point(nearU, theta - epsT)
        const e1 = point(nearU, theta + epsT)
        const f0 = point(nearU - epsU, theta)
        const f1 = point(nearU + epsU, theta)
        const ax = f1[0] - f0[0]
        const ay = f1[1] - f0[1]
        const az = f1[2] - f0[2]
        const bx = e1[0] - e0[0]
        const by = e1[1] - e0[1]
        const bz = e1[2] - e0[2]
        nx = ay * bz - az * by
        ny = az * bx - ax * bz
        nz = ax * by - ay * bx
        len = Math.hypot(nx, ny, nz) || 1
        if (Math.abs(nz) > Math.abs(ny)) {
          // 极点法线朝向轴向外侧
          if ((u <= uMin && nz > 0) || (u >= uMax && nz < 0)) {
            nx = -nx
            ny = -ny
            nz = -nz
          }
        }
      }
      normals[idx * 3] = nx / len
      normals[idx * 3 + 1] = ny / len
      normals[idx * 3 + 2] = nz / len

      const col = color(p[0], p[1], p[2], u, theta)
      colors[idx * 3] = col.r
      colors[idx * 3 + 1] = col.g
      colors[idx * 3 + 2] = col.b

      uvs[idx * 2] = (j / vSegs) * ru
      uvs[idx * 2 + 1] = (i / uSegs) * rv
    }
  }

  for (let i = 0; i < uSegs; i++) {
    for (let j = 0; j < vSegs; j++) {
      const a = i * cols + j
      const b = a + 1
      const d = (i + 1) * cols + j
      const c = d + 1
      indices.push(a, d, c, a, c, b)
    }
  }

  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3))
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2))
  geo.setIndex(indices)
  geo.computeBoundingSphere()
  return geo
}

export interface FurTextures {
  albedo: THREE.CanvasTexture
  bump: THREE.CanvasTexture
}

/** 可无缝平铺的程序化毛丝纹理：albedo 只做轻微明暗，bump 提供毛丝凹凸。 */
export function createFurTextures(disposer: Disposer): FurTextures {
  const size = 256
  let seed = 20261227
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }

  const makeCanvas = () => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = size
    return canvas
  }

  const albedoCanvas = makeCanvas()
  const actx = albedoCanvas.getContext('2d')
  const bumpCanvas = makeCanvas()
  const bctx = bumpCanvas.getContext('2d')

  if (actx && bctx) {
    actx.fillStyle = '#f6f8fc'
    actx.fillRect(0, 0, size, size)
    bctx.fillStyle = '#808080'
    bctx.fillRect(0, 0, size, size)

    const strands = 5200
    for (let i = 0; i < strands; i++) {
      const x = rand() * size
      const y = rand() * size
      const len = 5 + rand() * 11
      const bend = (rand() - 0.5) * 3.2
      const tilt = (rand() - 0.5) * 2.4
      const bright = rand() > 0.45

      for (const [ctx, style, width] of [
        [actx, bright ? 'rgba(255,255,255,0.52)' : 'rgba(146,163,189,0.28)', 1.1],
        [bctx, bright ? 'rgba(228,228,228,0.42)' : 'rgba(42,42,42,0.40)', 1.2]
      ] as const) {
        ctx.strokeStyle = style
        ctx.lineWidth = width
        ctx.lineCap = 'round'
        // 九宫格偏移绘制，保证平铺边界连续
        for (const ox of [-size, 0, size]) {
          for (const oy of [-size, 0, size]) {
            ctx.beginPath()
            ctx.moveTo(x + ox, y + oy)
            ctx.quadraticCurveTo(x + ox + bend, y + oy + len * 0.55, x + ox + tilt, y + oy + len)
            ctx.stroke()
          }
        }
      }
    }
  }

  const albedo = disposer.track(new THREE.CanvasTexture(albedoCanvas))
  albedo.colorSpace = THREE.SRGBColorSpace
  albedo.wrapS = albedo.wrapT = THREE.RepeatWrapping
  albedo.repeat.set(2.5, 2.5)
  albedo.anisotropy = 4

  const bump = disposer.track(new THREE.CanvasTexture(bumpCanvas))
  bump.wrapS = bump.wrapT = THREE.RepeatWrapping
  bump.repeat.copy(albedo.repeat)
  bump.anisotropy = 4

  return { albedo, bump }
}

export interface FurMaterialOptions {
  vertexColors?: boolean
  color?: number
  roughness?: number
  sheenColor?: number
  bumpScale?: number
  textures: FurTextures
}

/** 带绒光边缘（sheen）与毛丝凹凸的短绒材质：手办质感，不做壳层毛发。 */
export function furMaterial(opts: FurMaterialOptions): THREE.MeshPhysicalMaterial {
  return new THREE.MeshPhysicalMaterial({
    color: opts.color ?? 0xffffff,
    vertexColors: opts.vertexColors ?? true,
    map: opts.textures.albedo,
    bumpMap: opts.textures.bump,
    bumpScale: opts.bumpScale ?? 0.008,
    roughness: opts.roughness ?? 0.78,
    metalness: 0,
    sheen: 0.9,
    sheenRoughness: 0.6,
    sheenColor: new THREE.Color(opts.sheenColor ?? 0xe7efff),
    specularIntensity: 0.3
  })
}

/** 给普通 BufferGeometry 写顶点色属性。 */
export function applyVertexColors(
  geo: THREE.BufferGeometry,
  fn: (x: number, y: number, z: number) => THREE.Color
): THREE.BufferGeometry {
  const pos = geo.getAttribute('position')
  const colors = new Float32Array(pos.count * 3)
  for (let i = 0; i < pos.count; i++) {
    const c = fn(pos.getX(i), pos.getY(i), pos.getZ(i))
    colors[i * 3] = c.r
    colors[i * 3 + 1] = c.g
    colors[i * 3 + 2] = c.b
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  return geo
}
