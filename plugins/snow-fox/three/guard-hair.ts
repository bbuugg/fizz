import * as THREE from 'three'
import type { Disposer } from './palette'
import { smoothstep } from './fur'

/** 只在影响剪影的部位长披毛。每个部位合批为一个网格，不逐帧重建或排序透明片。 */
export function createGuardHair(disposer: Disposer) {
  const material = disposer.track(new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.93
  }))
  let seed = 91347
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
  return (skin: THREE.Mesh) => {
    const geo = skin.geometry
    const index = geo.getIndex()!
    const { position, normal, color, uv } = geo.attributes
    const delta = geo.morphAttributes.position?.[0]
    const positions: number[] = [], normals: number[] = [], colors: number[] = [], bends: number[] = []
    const p = new THREE.Vector3(), n = new THREE.Vector3(), tint = new THREE.Vector3()
    const flow = new THREE.Vector3(), across = new THREE.Vector3(), bend = new THREE.Vector3()
    const v = new THREE.Vector3()
    const count = 5500
    for (let i = 0; i < count; i++) {
      const start = 3 * Math.floor(random() * index.count / 3)
      const a = Math.sqrt(random()), b = random()
      const weights = [1 - a, a * (1 - b), a * b]
      let u = 0
      p.setScalar(0); n.setScalar(0); tint.setScalar(0); bend.setScalar(0)
      for (let k = 0; k < 3; k++) {
        const j = index.getX(start + k), w = weights[k]
        p.addScaledVector(flow.fromBufferAttribute(position, j), w)
        n.addScaledVector(flow.fromBufferAttribute(normal, j), w)
        tint.addScaledVector(flow.fromBufferAttribute(color, j), w)
        if (delta) bend.addScaledVector(flow.fromBufferAttribute(delta, j), w)
        u += uv.getY(j) * w
      }
      n.normalize()
      // 取同一条经线上的相邻截面，避免三角面索引顺序影响梳理方向。
      const j = index.getX(start + (start % 6 === 0 ? 0 : 2)), next = index.getX(start + 1)
      flow.fromBufferAttribute(position, next).sub(across.fromBufferAttribute(position, j))
      const length = .09 * smoothstep(.02, .3, u) * smoothstep(1, .85, u) * (.55 + random() * .55)
      if (length < .005) continue
      flow.normalize().addScaledVector(n, .78 + random() * .36).normalize()
      across.crossVectors(flow, n).normalize().applyAxisAngle(flow, (random() - .5) * 2.6)
      const width = .0014 + length * (.045 + random() * .06)
      tint.multiplyScalar(.81 + random() * .2)
      for (const side of [-1, 1, 0]) {
        v.copy(across).multiplyScalar(side * width).add(p)
        if (side) v.addScaledVector(n, -.0018)
        else v.addScaledVector(flow, length)
        positions.push(v.x, v.y, v.z)
        normals.push(n.x, n.y, n.z)
        const light = side ? .88 : 1.15
        colors.push(tint.x * light, tint.y * light, tint.z * light)
        if (delta) bends.push(bend.x, bend.y, bend.z)
      }
    }
    const hair = disposer.track(new THREE.BufferGeometry())
    hair.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    hair.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3))
    hair.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
    if (delta) {
      hair.morphTargetsRelative = true
      hair.morphAttributes.position = [new THREE.Float32BufferAttribute(bends, 3)]
    }
    const mesh = new THREE.Mesh(hair, material)
    if (delta) mesh.morphTargetInfluences = skin.morphTargetInfluences
    skin.add(mesh)
  }
}
