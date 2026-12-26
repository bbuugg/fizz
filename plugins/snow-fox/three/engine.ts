import * as THREE from 'three'
import type { Outfit } from '../life'
import type { Pose, WalkDirection, Work } from '../pose'
import { createAnimator, damp, type Animator } from './animations'
import { createFoxModel, type FoxModel } from './fox-model'
import { createDanceStage, type DanceStage } from './dance-stage'
import { createLighting, type LightingRig } from './lighting'

export interface LookRef {
  readonly current: { x: number; y: number }
}

const DANCE_BPM = 112

/** 小麦的 3D 渲染引擎：模型 / 动画 / 舞台 / 相机 / 渲染循环都收在这里，组件只负责挂载与同步状态。 */
export class FoxEngine {
  private readonly canvas: HTMLCanvasElement
  private readonly renderer: THREE.WebGLRenderer
  private readonly scene = new THREE.Scene()
  private readonly camera: THREE.PerspectiveCamera
  private readonly model: FoxModel
  private readonly animator: Animator
  private readonly stage: DanceStage
  private readonly lighting: LightingRig
  private readonly look: LookRef
  private raf = 0
  private last = 0
  private energy = 0
  private elapsed = 0
  private danceTime = 0
  private pose: Pose = 'idle'
  private disposed = false

  constructor(host: HTMLElement, look: LookRef) {
    this.look = look
    // 每次挂载都新建 canvas：StrictMode 的「挂载 → 清理 → 再挂载」若复用同一个
    // canvas，前一个引擎 forceContextLoss 后第二个就拿不到可用上下文了。
    const canvas = document.createElement('canvas')
    canvas.className = 'wc-webgl'
    canvas.setAttribute('aria-hidden', 'true')
    canvas.style.display = 'block'
    canvas.style.width = '100%'
    canvas.style.height = '100%'
    host.appendChild(canvas)
    this.canvas = canvas

    let renderer: THREE.WebGLRenderer
    try {
      renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'low-power' })
    } catch (error) {
      canvas.remove()
      throw error
    }
    this.renderer = renderer
    this.renderer.setClearColor(0x000000, 0)
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    this.renderer.toneMapping = THREE.NeutralToneMapping
    this.renderer.toneMappingExposure = .99
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))

    this.camera = new THREE.PerspectiveCamera(30, 1, 0.1, 30)
    this.camera.position.set(0, 1.14, 4.38)
    this.camera.lookAt(0, 0.93, 0)

    this.model = createFoxModel()
    this.animator = createAnimator(this.model)
    this.stage = createDanceStage()
    this.scene.add(this.model.root, this.model.shadow, this.stage.group)
    this.lighting = createLighting(this.scene, this.renderer)

    this.raf = requestAnimationFrame(this.frame)
  }

  resize(width: number, height: number): void {
    if (this.disposed || width < 1 || height < 1) return
    this.renderer.setSize(width, height, false)
    this.camera.aspect = width / height
    this.camera.updateProjectionMatrix()
  }

  setPose(pose: Pose): void {
    if (pose === 'dance' && this.pose !== pose) this.danceTime = 0
    this.pose = pose
    this.animator.setPose(pose)
  }

  setOutfit(outfit: Outfit): void {
    this.model.setOutfit(outfit)
  }

  setWork(work: Work): void {
    this.animator.setWork(work)
  }

  setWalking(direction: WalkDirection, seated: boolean): void {
    this.animator.setWalking(direction, seated)
  }

  setReducedMotion(reduced: boolean): void {
    this.animator.setReducedMotion(reduced)
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    cancelAnimationFrame(this.raf)
    this.stage.dispose()
    this.lighting.dispose()
    this.model.dispose()
    this.renderer.dispose()
    this.renderer.forceContextLoss()
    this.canvas.remove()
  }

  private frame = (now: number): void => {
    if (this.disposed) return
    this.raf = requestAnimationFrame(this.frame)
    if (document.hidden) {
      this.last = now
      return
    }
    const dt = this.last ? Math.min((now - this.last) / 1000, 0.05) : 0.016
    this.last = now
    this.elapsed += dt
    this.danceTime += dt
    const time = this.elapsed

    this.energy = damp(this.energy, this.pose === 'dance' ? 1 : 0, 4.5, dt)
    this.animator.update(dt, time, this.look.current ?? { x: 0, y: 0 })
    this.stage.update(this.danceTime, this.danceTime * (DANCE_BPM / 60), this.energy)
    this.lighting.setEnergy(this.energy)

    // 跳舞时镜头后拉并轻微游移，把舞台一起收进画面
    const cam = this.camera
    cam.position.x = damp(cam.position.x, Math.sin(time * 0.85) * 0.42 * this.energy, 3, dt)
    cam.position.y = damp(cam.position.y, 1.14 + Math.sin(time * 1.7) * 0.07 * this.energy, 3, dt)
    cam.position.z = damp(cam.position.z, 4.38 + 1.42 * this.energy, 3, dt)
    cam.lookAt(0, 0.93, 0)

    this.renderer.render(this.scene, cam)
  }
}
