import * as THREE from 'three'
import { knotSpline, lerp, smoothstep } from './fur'
import type { Studio } from './studio'

export const hairColors = { shadow: 0xb7b8bd, light: 0xf8f8f9 }

// 细丝沿 UV 纵向延伸，缩小到桌宠尺寸后由 mipmap 滤掉高频噪点。
export function createHairMaterial(s: Studio) {
  const size = 256
  const pixels = new Uint8Array(size * 4)
  for (let i = 0; i < size; i++) {
    const a = i * Math.PI * 2 / size
    const strand = Math.sin(13 * a + Math.sin(7 * a)) * 5 + Math.sin(49 * a) * 4 + Math.cos(93 * a) * 3
    const value = 240 + strand
    pixels.set([value, value, value, 255], i * 4)
  }
  const map = s.track(new THREE.DataTexture(pixels, size, 1))
  map.wrapS = THREE.RepeatWrapping
  map.generateMipmaps = true
  map.minFilter = THREE.LinearMipmapLinearFilter
  map.magFilter = THREE.LinearFilter
  map.needsUpdate = true
  return s.track(new THREE.MeshPhysicalMaterial({
    vertexColors: true, map, roughness: .54, anisotropy: .55,
    sheen: .2, sheenColor: 0xffffff, specularIntensity: .45, side: THREE.DoubleSide
  }))
}

// 一条引导线串联六个有速度的关节。限制积分步长，低帧率下也能保留回摆而不发散。
const joints = 6
function guide(phase: number) {
  const angle = new Float32Array(joints + 1), speed = new Float32Array(joints + 1)
  const pitch = new Float32Array(joints + 1), pitchSpeed = new Float32Array(joints + 1)
  const x = new Float32Array(joints + 1), y = new Float32Array(joints + 1), z = new Float32Array(joints + 1)
  function advance(time: number, dt: number, impulse: number, breeze: number) {
    const steps = Math.max(1, Math.ceil(dt * 120)), h = dt / steps
    const wind = breeze * (.32 * Math.sin(time * 1.63 + phase * .4) + .14 * Math.sin(time * 2.43 + phase)
      + .1 * Math.sin(time * .71 + 1.3))
    const lift = breeze * (.26 * Math.sin(time * 1.31 + phase * .52) + .08 * Math.cos(time * 2.6 + phase))
    for (let step = 0; step < steps; step++) {
      for (let i = 1; i <= joints; i++) {
        const u = i / joints, omega = 17 - 9 * u + .65 * Math.cos(phase)
        const target = angle[i - 1] * .68 + (wind + .88 * impulse) * (.06 + .53 * u)
        const rise = pitch[i - 1] * .61 + (lift + .17 * Math.abs(impulse)) * (.04 + .45 * u)
        speed[i] += ((target - angle[i]) * omega ** 2 - 1.05 * omega * speed[i]) * h
        pitchSpeed[i] += ((rise - pitch[i]) * omega ** 2 - 1.12 * omega * pitchSpeed[i]) * h
        angle[i] += speed[i] * h
        pitch[i] += pitchSpeed[i] * h
      }
    }
    for (let i = 1; i <= joints; i++) {
      const a = angle[i], p = pitch[i]
      x[i] = x[i - 1] + Math.sin(a) * Math.cos(p) / joints
      y[i] = y[i - 1] + (1 - Math.cos(a) * Math.cos(p) + .26 * Math.sin(p)) / joints
      z[i] = z[i - 1] - Math.sin(p) / joints
    }
  }
  return { advance, x, y, z }
}

function sample(l: Float32Array, right: Float32Array, k: number, h: number, f: number) {
  return lerp(lerp(l[k], l[k + 1], h), lerp(right[k], right[k + 1], h), f)
}

// 面内共用顶点和法线，不再给每束头发绕一圈独立的明暗边界。
function curtain(s: Studio, parent: THREE.Group, mat: THREE.Material, temple: number) {
  const rows = 24, width = temple ? 16 : 96
  const guides = Array.from({ length: 9 }, (_, i) => guide(i * .47 + temple * 2))
  const points: number[] = [], colors: number[] = [], uv: number[] = [], indices: number[] = []
  const shade = new THREE.Color(hairColors.shadow), light = new THREE.Color(hairColors.light), tint = new THREE.Color()
  const cols = width + 1, strength = temple ? .23 : 1
  const widths = [.15,.183,.203,.21,.221,.235,.292]
  const sweep = [0,0,.012,.032,.059,.075,.083]
  const depth = [.049,-.006,-.069,-.121,-.175,-.217,-.248]
  const sideX = [.131,.149,.15,.161,.207]
  const sideZ = [.053,.086,.112,.123,.111]
  // 主发面从两鬓绕到后脑；细丝只保留在纹理中，轮廓不再叠独立发丝。
  for (let r = 0; r <= rows; r++) {
    const u = r / rows, tip = smoothstep(.66, 1, u)
    const w = knotSpline(widths, u), center = knotSpline(sweep, u), back = knotSpline(depth, u)
    for (let j = 0; j < cols; j++) {
      const v = 2 * j / width - 1
      const a = v * 1.48
      const outward = tip ** 2 * Math.abs(v) ** 1.6
      let x = center + w * Math.sin(a)
      let y = .043 - u * (.99 - .17 * v * v) + tip * .03 * Math.sin(9 * v) + .055 * outward
      let z = back - (.15 - .07 * u) * Math.cos(a) - .035 * outward + .008 * Math.sin(10 * v + 4 * u)
      if (temple) {
        x = temple * (knotSpline(sideX, u) + .028 * v * (1 - .98 * u ** 3))
        y = .166 - u * (.34 + .025 * v) + .024 * tip ** 2
        z = knotSpline(sideZ, u) - .012 * v ** 2
      }
      points.push(x, y, z)
      tint.copy(shade).lerp(light, .56 + .16 * Math.sin(Math.PI * u) + .025 * Math.sin(18 * v + u))
      colors.push(tint.r, tint.g, tint.b)
      uv.push(j / width * (temple ? 1 : 5), u)
      if (r && j) {
        const k = r * cols + j
        indices.push(k - cols - 1, k - cols, k, k - cols - 1, k, k - 1)
      }
    }
  }
  const geo = new THREE.BufferGeometry()
  const pos = new THREE.Float32BufferAttribute(points, 3).setUsage(THREE.DynamicDrawUsage)
  geo.setAttribute('position', pos)
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  geo.setIndex(indices)
  geo.computeVertexNormals()
  s.mesh(parent, geo, mat).frustumCulled = false
  return (time: number, dt: number, impulse: number, breeze: number) => {
    for (const g of guides) g.advance(time, dt, impulse, breeze)
    for (let j = 0; j < cols; j++) {
      const q = j * 8 / width
      const left = Math.min(7, Math.floor(q)), f = q - left
      const a = guides[left], b = guides[left + 1]
      for (let r = 1; r <= rows; r++) {
        const i = r * cols + j, t = r * joints / rows
        const k = Math.min(joints - 1, Math.floor(t)), h = t - k
        pos.setXYZ(i, points[i * 3] + strength * sample(a.x, b.x, k, h, f),
          points[i * 3 + 1] + strength * sample(a.y, b.y, k, h, f),
          points[i * 3 + 2] + strength * sample(a.z, b.z, k, h, f))
      }
    }
    pos.needsUpdate = true
    geo.computeVertexNormals()
  }
}

export function createLocks(s: Studio, mane: THREE.Group, head: THREE.Group, mat: THREE.Material) {
  const motions = [curtain(s, mane, mat, 0), curtain(s, head, mat, -1), curtain(s, head, mat, 1)]
  return (time: number, dt: number, impulse: number, breeze: number) => {
    for (const move of motions) move(time, dt, impulse, breeze)
  }
}
