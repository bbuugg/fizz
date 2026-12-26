// 防止舞蹈和坐姿屈膝时，大腿、小腿的分件接缝重新露出来。
import * as THREE from 'three'
import { expect, it } from 'vitest'
import { createLeg } from './fox-model'
import { createDisposer } from './palette'
import { createStudio } from './studio'

it('用同一张蒙皮跨过膝和踝，屈腿时仍随脚跟闭合', () => {
  const disposer = createDisposer()
  try {
    const hips = new THREE.Group()
    const { leg, knee, ankle } = createLeg(createStudio(disposer), hips, 1)
    const mesh = leg.children.find((child): child is THREE.SkinnedMesh => child instanceof THREE.SkinnedMesh)
    expect(mesh).toBeDefined()
    if (!mesh) return
    knee.rotation.x = 1.48
    ankle.rotation.x = .7
    hips.updateMatrixWorld(true)
    const positions = mesh.geometry.getAttribute('position')
    const moved = mesh.getVertexPosition(positions.count - 1, new THREE.Vector3())
    ankle.worldToLocal(mesh.localToWorld(moved))
    // 蒙皮的末端伸入跟骨，而不是在踝轴上截断。
    expect(moved.distanceTo(new THREE.Vector3(0, -.022, -.006))).toBeLessThan(.015)
  } finally {
    disposer.dispose()
  }
})
