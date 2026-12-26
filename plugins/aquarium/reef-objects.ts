import { Color, DirectionalLight, HemisphereLight, InstancedMesh, MeshPhongMaterial, Object3D, SphereGeometry, type Scene } from 'three'
import type { Pellet } from './school'

/** 章鱼、触手和饲料共用一批椭球，避免每条触手单独提交绘制。 */
export function createReefObjects(scene: Scene) {
  const geometry = new SphereGeometry(1, 16, 12)
  const material = new MeshPhongMaterial({ shininess: 45, specular: 0x454354 })
  const batch = new InstancedMesh(geometry, material, 128)
  batch.frustumCulled = false
  const sun = new DirectionalLight(0xfff8eb, 2.4)
  sun.position.set(-4, 8, 5)
  const sky = new HemisphereLight(0xe4faff, 0xb8a0f8, 1.8)
  scene.add(batch, sun, sky)
  const transform = new Object3D(), color = new Color()
  let i = 0
  function ball(x: number, y: number, z: number, a: number, b: number, d: number, paint: number) {
    transform.position.set(x, y, z)
    transform.scale.set(a, b, d)
    transform.updateMatrix()
    batch.setMatrixAt(i, transform.matrix)
    batch.setColorAt(i++, color.setHex(paint))
  }
  return {
    update(w: number, h: number, size: number, t: number, inkAge: number, food: Pellet[], tint: Color) {
      i = 0
      material.color.copy(tint)
      const s = size * 1.18, x = w * .78, y = h * .13, z = 100
      const breath = Math.sin(t)
      for (let arm = 0; arm < 8; arm++) {
        const angle = Math.PI * (arm + .5) / 4
        for (let j = 0; j < 10; j++) {
          const reach = 9 + j * 2.55
          const lift = -7 * Math.sin(Math.PI * j / 11) + Math.sin(t * 2 + arm) * j * .48
          const radius = s * (5 - j * .3)
          ball(x + Math.cos(angle) * reach * s, y + lift * s, z + Math.sin(angle) * reach * s,
            radius, radius, radius, arm % 2 ? 0xe668ab : 0xff92a9)
        }
      }
      ball(x, y + 12*s, z, 19*s, (18 + breath)*s, 16*s, 0xf77da9)
      for (const side of [-1, 1]) {
        const ex = x + side * 7.6*s, ey = y + (12 + .4 * breath)*s
        ball(ex, ey, z + 14*s, 4.8*s, 5.4*s, 3.3*s, 0xfffbea)
        ball(ex - .5*s, ey, z + 16*s, 3.1*s, 3.7*s, 2.4*s, 0x142044)
        ball(ex + .4*s, ey + 1.5*s, z + 18*s, s, s, s, 0xffffff)
      }
      ball(x, y + 5*s, z + 15*s, 3*s, (inkAge < 1 ? 4 : 1.6)*s, 2*s, 0x852d60)
      for (const p of food) ball(p.x, h - p.y, 0, 4.3*size, 4.3*size, 4.3*size, 0xffb444)
      batch.count = i
      batch.instanceMatrix.needsUpdate = true
      batch.instanceColor!.needsUpdate = true
    },
    dispose() { batch.dispose(); geometry.dispose(); material.dispose() }
  }
}
