import * as THREE from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'

export interface LightingRig {
  /** energy：跳舞舞台的进入程度（0..1），越接近 1 越压暗基础灯，让舞台彩光更突出 */
  setEnergy(energy: number): void
  dispose(): void
}

/**
 * 常驻的中性主光与冷色轮廓光 + RoomEnvironment 环境贴图：
 * 环境反射给湿亮的眼睛/鼻头提供真实高光，并让绒毛边缘有柔和的环境漫射过渡。
 */
export function createLighting(scene: THREE.Scene, renderer: THREE.WebGLRenderer): LightingRig {
  const hemi = new THREE.HemisphereLight(0xfffbf6, 0x99a5bd, 1.15)
  const key = new THREE.DirectionalLight(0xffecd6, 2.05)
  key.position.set(3.8, 3.3, 2.4)
  const rim = new THREE.DirectionalLight(0xb8dfff, 1.85)
  rim.position.set(-2.8, 2.6, -2.4)
  const fill = new THREE.DirectionalLight(0xc9e6ff, 0.5)
  fill.position.set(-2.2, 1.4, 2.8)
  scene.add(hemi, key, rim, fill)

  const pmrem = new THREE.PMREMGenerator(renderer)
  const envScene = new RoomEnvironment()
  const envRT = pmrem.fromScene(envScene, 0.04)
  envScene.dispose()
  scene.environment = envRT.texture
  scene.environmentIntensity = 0.55

  return {
    setEnergy(energy) {
      hemi.intensity = 1.15 - energy * 0.4
      key.intensity = 2.05 - energy * 0.45
      rim.intensity = 1.85 + energy * 0.35
      fill.intensity = 0.5 - energy * 0.1
      scene.environmentIntensity = 0.55 - energy * 0.2
    },
    dispose() {
      scene.remove(hemi, key, rim, fill)
      scene.environment = null
      envRT.dispose()
      pmrem.dispose()
      hemi.dispose()
      key.dispose()
      rim.dispose()
      fill.dispose()
    }
  }
}
