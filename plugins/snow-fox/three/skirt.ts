import * as THREE from 'three'
import { lerp, smoothstep } from './fur'
import type { Studio } from './studio'

const rings = 20, count = 64
const clamp = THREE.MathUtils.clamp

// 将裙面投成圆环，接缝两侧复用同一纹样；弯腿和旋转时刺绣与布面一起变形。
function silkMap(s: Studio, geo: THREE.BufferGeometry) {
  const uv = new THREE.BufferAttribute(new Float32Array((rings + 1) * count * 2), 2)
  for (let r = 0; r <= rings; r++) for (let j = 0; j < count; j++) {
    const a = j * Math.PI * 2 / count, radius = (72 + r * 9) / 512
    uv.setXY(r * count + j, .5 + Math.sin(a) * radius, .5 + Math.cos(a) * radius)
  }
  geo.setAttribute('uv', uv)
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 512
  const ctx = canvas.getContext('2d')!
  ctx.translate(256, 256)
  const wash = ctx.createRadialGradient(0, 0, 72, 0, 0, 225)
  wash.addColorStop(0, '#e5e6f4')
  wash.addColorStop(.42, '#ffffff')
  wash.addColorStop(1, '#cfdff3')
  ctx.fillStyle = wash
  ctx.fillRect(-256, -256, 512, 512)
  for (let i = 0; i < 12; i++) {
    ctx.save()
    ctx.translate(0, i % 2 ? -198 : -181)
    ctx.rotate(i % 2 ? .38 : -.38)
    ctx.strokeStyle = '#bb9468'
    ctx.lineWidth = 2.5
    ctx.beginPath()
    ctx.moveTo(-16, -14)
    ctx.bezierCurveTo(14, -25, 6, 32, 29, 38)
    ctx.stroke()
    ctx.fillStyle = '#8396bd'
    ctx.beginPath()
    ctx.ellipse(16, 17, 4, 10, .63, 0, Math.PI * 2)
    ctx.fill()
    for (let j = 0; j < 5; j++) {
      ctx.rotate(Math.PI * 2 / 5)
      ctx.beginPath()
      ctx.ellipse(0, -9, 6, 10, 0, 0, Math.PI * 2)
      ctx.fillStyle = '#fff9f2'
      ctx.fill()
      ctx.stroke()
    }
    ctx.restore()
    ctx.rotate(Math.PI / 6)
  }
  const texture = s.track(new THREE.CanvasTexture(canvas))
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}

// 以髋部为坐标原点。裙身、衬边和金线共用顶点，变形时不会分离。
export function createSkirt(s: Studio, hips: THREE.Group, chest: THREE.Group, legs: THREE.Object3D[]) {
  const geo = new THREE.BufferGeometry()
  const pos = new THREE.BufferAttribute(new Float32Array((rings + 1) * count * 3), 3)
  pos.setUsage(THREE.DynamicDrawUsage)
  geo.setAttribute('position', pos)
  const indices: number[] = []
  for (let r = 0; r < rings; r++) {
    for (let j = 0; j < count; j++) {
      const a = r * count + j, b = r * count + (j + 1) % count
      indices.push(a, a + count, b, b, a + count, b + count)
    }
  }
  geo.setIndex(indices)
  const band = (start: number, end: number, mat: number) => geo.addGroup(start * count * 6, (end - start) * count * 6, mat)
  band(0, 17, 0)
  band(17, 18, 1)
  band(18, 19, 2)
  band(19, 20, 1)
  const materials = [s.silk, s.coral, s.gold].map(source => {
    const mat = s.track(source.clone())
    mat.side = THREE.DoubleSide
    return mat
  })
  materials[0].map = silkMap(s, geo)
  const mesh = new THREE.Mesh(s.track(geo), materials)
  hips.add(mesh)
  const point = new THREE.Vector3(), waist = new THREE.Vector3(), local = new THREE.Vector3()
  const inverse = legs.map(() => new THREE.Quaternion())
  const inertia = new THREE.Vector3(), velocity = new THREE.Vector3(), target = new THREE.Vector3()
  const sectors = Array.from({ length: count }, (_, j) => {
    const a = 2 * Math.PI * j / count
    return { a, x: Math.sin(a), z: Math.cos(a) }
  })

  // 在各腿自身的坐标里约束裙面。大腿前侧随屈髋转向上方，不能只在世界 Z 轴推开。
  function clearThigh(i: number, front: number) {
    const leg = legs[i]
    local.copy(point).sub(leg.position).applyQuaternion(inverse[i])
    const t = clamp(-local.y / .325, 0, 1)
    const radius = .086 - .032 * smoothstep(.26, 1, t)
    const dz = local.z - .009 * t
    const d2 = local.x ** 2 + (local.y + .325 * t) ** 2
    if (d2 >= radius * radius) return
    const limit = Math.sqrt(radius * radius - d2)
    if (Math.abs(dz) >= limit) return
    local.z = .009 * t + (front > .32 ? limit : front < -.32 ? -limit : Math.sign(dz || 1) * limit)
    point.copy(local).applyQuaternion(leg.quaternion).add(leg.position)
  }

  return (dt: number, turn: number, sway: number, rise: number) => {
    materials[1].color.copy(s.coral.color)
    chest.updateMatrix()
    for (let i = 0; i < 2; i++) inverse[i].copy(legs[i].quaternion).invert()
    // 横移、扭转、垂直拖曳分别积累速度。子步限制在 1/90 秒以内。
    target.set(-.045 * Math.tanh(sway * 2), -.28 * Math.tanh(turn * .24), -.025 * Math.tanh(rise))
    const steps = Math.max(1, Math.ceil(dt * 90)), h = dt / steps
    for (let i = 0; i < steps; i++) {
      velocity.addScaledVector(target, 144 * h).addScaledVector(inertia, -144 * h).multiplyScalar(Math.exp(-15 * h))
      inertia.addScaledVector(velocity, h)
    }
    const left = -legs[0].rotation.x, right = -legs[1].rotation.x
    const lap = smoothstep(.52, 1.43, Math.min(left, right))
    const flare = .048 * Math.min(1, Math.abs(turn) / 6) * (1 - lap)
    for (let j = 0; j < count; j++) {
      const { a, x, z } = sectors[j]
      const flex = lerp(left, right, smoothstep(-.45, .45, x))
      const front = smoothstep(-.12, .76, z)
      const step = clamp(flex, -.5, .94) * (1 - lap)
      waist.set(.151 * x, .014, .13 * z).applyMatrix4(chest.matrix)
      for (let r = 0; r <= rings; r++) {
        const u = r === 19 ? .928 : r === 18 ? .907 : r / rings
        const free = u * u * (1 - .86 * lap)
        const fold = .013 * u * Math.cos(12 * a + .7 * u + 4 * free * inertia.y)
        const angle = a + inertia.y * free
        const radius = .152 + .055 * u + (.066 + flare) * u * u + fold
        const travel = .205 * step * (step > 0 ? front : 1 - front) * u * u
        const px = Math.sin(angle) * radius + inertia.x * free
        const py = .114 - .405 * u + free * (inertia.z + flare * .46) + .32 * Math.abs(travel)
        const pz = Math.cos(angle) * (radius - .02) + travel
        // 坐下时前片沿腿面铺向膝盖，再顺膝弯垂下；侧片和后片仍受重力约束。
        const edge = smoothstep(.78, 1, u)
        const lapX = x * (.15 + .076 * u + fold)
        const lapZ = z * (.13 + .04 * u) + (.212 * u + .035 * edge) * smoothstep(-.94, .68, z)
        // 沿股骨轴线估计腿面高度，边缘离开大腿后再放开；睡姿前伸和垂腿坐姿共用。
        const along = clamp(lapZ / .325, 0, 1)
        const support = .095 - .031 * smoothstep(.26, 1, along) - .325 * along * Math.cos(flex)
        const contact = smoothstep(0, .38, u) * (1 - smoothstep(.12, .205, Math.abs(lapX)))
        const top = lerp(.114 - .066 * u, support, contact) - .084 * edge + fold * .36
        const lapY = lerp(.114 - .196 * u, top, front) - .074 * u * (1 - z * z) * (1 - contact)
        point.set(lerp(px, lapX, lap), lerp(py, lapY, lap), lerp(pz, lapZ, lap))
        point.x += (waist.x - .151 * x) * (1 - u) ** 3
        point.y += (waist.y - .114) * (1 - u) ** 3
        point.z += (waist.z - .13 * z) * (1 - u) ** 3
        if (!r) point.copy(waist)
        else {
          clearThigh(0, z)
          clearThigh(1, z)
        }
        pos.setXYZ(r * count + j, point.x, point.y, point.z)
      }
    }
    pos.needsUpdate = true
    geo.computeVertexNormals()
    geo.computeBoundingSphere()
  }
}
