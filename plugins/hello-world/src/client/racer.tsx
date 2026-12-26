export { messages } from '../locales'
/**
 * 自定义页面示例：用 three.js 做的第三人称赛车小游戏。
 *
 * 前端依赖写在插件根的 `package.json`（`three`），构建时由 Vite 打进 `client.js`；
 * `node_modules` 只在构建期存在，不随插件分发。
 *
 * 操作：←/→ 或 A/D 转向，↑/↓ 或 W/S 加减速，空格开始 / 重新开始。
 */
import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { Badge } from '@fizz/ui/badge'
import { Button } from '@fizz/ui/button'

const BEST_KEY = 'fizz.hello-world.racer-best'
const ROAD_HALF = 5.2
const LANES = [-3.2, 0, 3.2]
const CAR_HALF_W = 1.5
const CAR_HALF_L = 2.9
const MIN_SPEED = 14
const MAX_SPEED = 58
const BASE_SPEED = 26

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}

export function RacerGame({ notify, openView, i18n }: any) {
  const t = i18n.t
  const mountRef = useRef<HTMLDivElement | null>(null)
  const keysRef = useRef<any>({ left: false, right: false, up: false, down: false })
  const stateRef = useRef<any>({
    phase: 'idle',
    distance: 0,
    speed: BASE_SPEED,
    targetSpeed: BASE_SPEED,
    playerX: 0,
    spawnIn: 1.1,
    best: 0,
    shownScore: 0,
    shownSpeed: 0,
    obstacles: [],
    scene: null,
    camera: null,
    playerCar: null,
    raf: 0
  })
  const [phase, setPhase] = useState<'idle' | 'running' | 'over'>('idle')
  const [score, setScore] = useState(0)
  const [speed, setSpeed] = useState(Math.round(BASE_SPEED * 3.6))
  const [best, setBest] = useState(0)

  const clearObstacles = () => {
    const s = stateRef.current
    if (s.scene) {
      for (const ob of s.obstacles) s.scene.remove(ob.mesh)
    }
    s.obstacles = []
  }

  const start = () => {
    const s = stateRef.current
    clearObstacles()
    s.phase = 'running'
    s.distance = 0
    s.shownScore = 0
    s.shownSpeed = 0
    s.speed = BASE_SPEED
    s.targetSpeed = BASE_SPEED
    s.playerX = 0
    s.spawnIn = 1.1
    if (s.playerCar) {
      s.playerCar.position.x = 0
      s.playerCar.rotation.z = 0
    }
    setPhase('running')
    setScore(0)
    setSpeed(Math.round(BASE_SPEED * 3.6))
  }

  const action = () => {
    const s = stateRef.current
    if (s.phase !== 'running') start()
  }

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(BEST_KEY)
      const value = raw ? Number(raw) : 0
      if (Number.isFinite(value) && value > 0) {
        stateRef.current.best = value
        setBest(value)
      }
    } catch {
      // localStorage 不可用时最高分只保留在内存里
    }
  }, [])

  useEffect(() => {
    const setKey = (code: string, value: boolean) => {
      const keys = keysRef.current
      if (code === 'ArrowLeft' || code === 'KeyA') keys.left = value
      else if (code === 'ArrowRight' || code === 'KeyD') keys.right = value
      else if (code === 'ArrowUp' || code === 'KeyW') keys.up = value
      else if (code === 'ArrowDown' || code === 'KeyS') keys.down = value
    }
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return
      }
      if (
        e.code === 'ArrowLeft' ||
        e.code === 'ArrowRight' ||
        e.code === 'ArrowUp' ||
        e.code === 'ArrowDown' ||
        e.code === 'Space'
      ) {
        e.preventDefault()
      }
      if (e.code === 'Space') {
        if (!e.repeat) action()
        return
      }
      setKey(e.code, true)
    }
    const onKeyUp = (e: KeyboardEvent) => setKey(e.code, false)
    const onBlur = () => {
      keysRef.current = { left: false, right: false, up: false, down: false }
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onBlur)
    }
  }, [])

  useEffect(() => {
    const mount = mountRef.current
    if (!mount) return

    const scene = new THREE.Scene()
    scene.background = new THREE.Color('#0b1220')
    scene.fog = new THREE.Fog('#0b1220', 38, 115)

    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 300)
    camera.position.set(0, 5.2, 10.5)
    camera.lookAt(0, 1.1, -18)

    const renderer = new THREE.WebGLRenderer({ antialias: true })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    renderer.domElement.style.display = 'block'
    renderer.domElement.style.width = '100%'
    renderer.domElement.style.height = '100%'
    mount.appendChild(renderer.domElement)

    const resize = () => {
      const width = mount.clientWidth || 800
      const height = mount.clientHeight || 420
      renderer.setSize(width, height, false)
      camera.aspect = width / height
      camera.updateProjectionMatrix()
    }
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(mount)

    // 灯光：环境光 + 主方向光，足够看清低多边形车与路面
    scene.add(new THREE.AmbientLight(0xffffff, 1.4))
    const dirLight = new THREE.DirectionalLight(0xffffff, 2.2)
    dirLight.position.set(12, 24, 8)
    scene.add(dirLight)

    // 路面与两侧地面
    const roadGeo = new THREE.PlaneGeometry(ROAD_HALF * 2, 260)
    const roadMat = new THREE.MeshStandardMaterial({ color: 0x1f2937, roughness: 0.95 })
    const road = new THREE.Mesh(roadGeo, roadMat)
    road.rotation.x = -Math.PI / 2
    road.position.set(0, 0, -110)
    scene.add(road)

    const groundGeo = new THREE.PlaneGeometry(140, 280)
    const groundMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 1 })
    const ground = new THREE.Mesh(groundGeo, groundMat)
    ground.rotation.x = -Math.PI / 2
    ground.position.set(0, -0.08, -110)
    scene.add(ground)

    // 车道虚线：沿 z 重复，跑起来时向摄像机方向移动并循环
    const stripeGeo = new THREE.BoxGeometry(0.12, 0.02, 2.6)
    const stripeMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0 })
    const stripes: THREE.Mesh[] = []
    for (const x of [-1.6, 1.6]) {
      for (let i = 0; i < 20; i++) {
        const stripe = new THREE.Mesh(stripeGeo, stripeMat)
        stripe.position.set(x, 0.02, 8 - i * 8)
        scene.add(stripe)
        stripes.push(stripe)
      }
    }

    // 路肩与路灯柱：给速度感
    const edgeGeo = new THREE.BoxGeometry(0.18, 0.18, 260)
    const edgeMat = new THREE.MeshStandardMaterial({ color: 0x38bdf8 })
    for (const x of [-ROAD_HALF, ROAD_HALF]) {
      const edge = new THREE.Mesh(edgeGeo, edgeMat)
      edge.position.set(x, 0.09, -110)
      scene.add(edge)
    }
    const pillarGeo = new THREE.BoxGeometry(0.35, 3.2, 0.35)
    const pillarMat = new THREE.MeshStandardMaterial({ color: 0x64748b })
    const pillars: THREE.Mesh[] = []
    for (let i = 0; i < 18; i++) {
      for (const x of [-ROAD_HALF - 1.4, ROAD_HALF + 1.4]) {
        const pillar = new THREE.Mesh(pillarGeo, pillarMat)
        pillar.position.set(x, 1.6, 8 - i * 9)
        scene.add(pillar)
        pillars.push(pillar)
      }
    }

    // 玩家车
    const playerCar = new THREE.Group()
    const bodyGeo = new THREE.BoxGeometry(1.7, 0.55, 3.4)
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x0ea5e9, roughness: 0.4, metalness: 0.2 })
    const body = new THREE.Mesh(bodyGeo, bodyMat)
    body.position.y = 0.65
    playerCar.add(body)
    const cabinGeo = new THREE.BoxGeometry(1.3, 0.45, 1.5)
    const cabinMat = new THREE.MeshStandardMaterial({ color: 0x0b1220, roughness: 0.3 })
    const cabin = new THREE.Mesh(cabinGeo, cabinMat)
    cabin.position.set(0, 1.1, -0.15)
    playerCar.add(cabin)
    const wheelGeo = new THREE.BoxGeometry(0.32, 0.42, 0.72)
    const wheelMat = new THREE.MeshStandardMaterial({ color: 0x020617 })
    for (const x of [-0.92, 0.92]) {
      for (const z of [-1.05, 1.05]) {
        const wheel = new THREE.Mesh(wheelGeo, wheelMat)
        wheel.position.set(x, 0.36, z)
        playerCar.add(wheel)
      }
    }
    scene.add(playerCar)

    // 障碍车共享几何 / 材质，避免每次生成都新建资源
    const obBodyGeo = new THREE.BoxGeometry(1.7, 0.55, 3.2)
    const obCabinGeo = new THREE.BoxGeometry(1.3, 0.42, 1.4)
    const obWheelGeo = wheelGeo
    const obMats = [0xf97316, 0xef4444, 0xeab308].map(
      (color) => new THREE.MeshStandardMaterial({ color, roughness: 0.45, metalness: 0.15 })
    )
    const createObstacle = (laneX: number, z: number) => {
      const group = new THREE.Group()
      const mat = obMats[Math.floor(Math.random() * obMats.length)]
      const obBody = new THREE.Mesh(obBodyGeo, mat)
      obBody.position.y = 0.65
      group.add(obBody)
      const obCabin = new THREE.Mesh(obCabinGeo, cabinMat)
      obCabin.position.set(0, 1.08, 0.2)
      group.add(obCabin)
      for (const x of [-0.92, 0.92]) {
        for (const oz of [-1, 1]) {
          const wheel = new THREE.Mesh(obWheelGeo, wheelMat)
          wheel.position.set(x, 0.36, oz)
          group.add(wheel)
        }
      }
      group.position.set(laneX + (Math.random() - 0.5) * 0.7, 0, z)
      return group
    }

    const s = stateRef.current
    s.scene = scene
    s.camera = camera
    s.playerCar = playerCar

    const clock = new THREE.Clock()
    const loop = () => {
      const dt = Math.min(clock.getDelta(), 0.05)
      const keys = keysRef.current

      if (s.phase === 'running') {
        const steer = (keys.left ? -1 : 0) + (keys.right ? 1 : 0)
        const throttle = (keys.up ? 1 : 0) + (keys.down ? -1 : 0)
        s.targetSpeed = clamp(s.targetSpeed + throttle * 18 * dt, MIN_SPEED, MAX_SPEED)
        s.speed += (s.targetSpeed - s.speed) * Math.min(1, dt * 3)
        s.distance += s.speed * dt

        s.playerX = clamp(
          s.playerX + steer * 11 * dt,
          -ROAD_HALF + CAR_HALF_W,
          ROAD_HALF - CAR_HALF_W
        )
        playerCar.position.x = s.playerX
        playerCar.rotation.z += (-steer * 0.08 - playerCar.rotation.z) * Math.min(1, dt * 8)

        const move = s.speed * dt
        for (const stripe of stripes) {
          stripe.position.z += move
          if (stripe.position.z > 12) stripe.position.z -= 160
        }
        for (const pillar of pillars) {
          pillar.position.z += move
          if (pillar.position.z > 14) pillar.position.z -= 162
        }

        s.spawnIn -= dt
        if (s.spawnIn <= 0) {
          const lane = LANES[Math.floor(Math.random() * LANES.length)]
          const mesh = createObstacle(lane, -140)
          scene.add(mesh)
          s.obstacles.push({ mesh })
          s.spawnIn = Math.max(0.5, 1.35 - s.speed * 0.012) + Math.random() * 0.45
        }

        for (const ob of s.obstacles) ob.mesh.position.z += move
        for (let i = s.obstacles.length - 1; i >= 0; i--) {
          const ob = s.obstacles[i]
          if (ob.mesh.position.z > 10) {
            scene.remove(ob.mesh)
            s.obstacles.splice(i, 1)
            continue
          }
          if (
            Math.abs(ob.mesh.position.z) < CAR_HALF_L &&
            Math.abs(ob.mesh.position.x - s.playerX) < CAR_HALF_W
          ) {
            s.phase = 'over'
            setPhase('over')
            const final = Math.floor(s.distance)
            if (final > s.best) {
              s.best = final
              setBest(final)
              try {
                window.localStorage.setItem(BEST_KEY, String(final))
              } catch {
                // 存不了最高分不影响游戏
              }
              notify.success(t("新纪录：{final} 米", { final: final }))
            }
            break
          }
        }

        const shownScore = Math.floor(s.distance)
        if (shownScore !== s.shownScore) {
          s.shownScore = shownScore
          setScore(shownScore)
        }
        const shownSpeed = Math.round(s.speed * 3.6)
        if (shownSpeed !== s.shownSpeed) {
          s.shownSpeed = shownSpeed
          setSpeed(shownSpeed)
        }
      }

      camera.position.x += (s.playerX * 0.35 - camera.position.x) * Math.min(1, dt * 4)
      camera.lookAt(s.playerX * 0.25, 1.1, -18)
      renderer.render(scene, camera)
      s.raf = requestAnimationFrame(loop)
    }
    s.raf = requestAnimationFrame(loop)

    return () => {
      cancelAnimationFrame(s.raf)
      observer.disconnect()
      clearObstacles()
      renderer.dispose()
      if (renderer.domElement.parentNode === mount) mount.removeChild(renderer.domElement)
      for (const geometry of [
        roadGeo,
        groundGeo,
        stripeGeo,
        edgeGeo,
        pillarGeo,
        bodyGeo,
        cabinGeo,
        wheelGeo,
        obBodyGeo,
        obCabinGeo
      ]) {
        geometry.dispose()
      }
      for (const material of [roadMat, groundMat, stripeMat, edgeMat, pillarMat, bodyMat, cabinMat, wheelMat, ...obMats]) {
        material.dispose()
      }
      s.scene = null
      s.camera = null
      s.playerCar = null
    }
  }, [notify])

  const holdKey = (key: string, value: boolean) => {
    keysRef.current[key] = value
  }

  return (
    <div className="flex h-full flex-col gap-4 overflow-auto p-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold text-foreground">{t("Three.js 赛车")}</h1>
        <p className="text-sm text-muted-foreground">{' '}{t("←/→ 或 A/D 转向，↑/↓ 或 W/S 加减速，空格开始 / 重新开始。")}{' '}</p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="secondary">{t("距离：{score} 米", { score: score })}</Badge>
        <Badge variant="outline">{t("时速：{speed} km/h", { speed: speed })}</Badge>
        <Badge variant="outline">{t("最高：{best} 米", { best: best })}</Badge>
        <Button size="sm" onClick={action}>
          {phase === 'running' ? t("行驶中") : phase === 'over' ? t("重新开始") : t("开始游戏")}
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() =>
            openView({ surfaceId: 'main', label: 'Hello World', title: 'Hello World' })
          }
        >{' '}{t("回到 Hello World")}{' '}</Button>
      </div>

      <div className="relative w-full max-w-4xl overflow-hidden rounded-lg border bg-[#0b1220]">
        <div
          ref={mountRef}
          className="h-[320px] w-full sm:h-[420px]"
          onPointerDown={() => {
            if (stateRef.current.phase !== 'running') action()
          }}
        />
        {phase !== 'running' ? (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-1 bg-black/50 text-center">
            <div className="text-base font-medium text-white">
              {phase === 'idle' ? t("按空格或点击开始") : t("撞车了！")}
            </div>
            <div className="text-xs text-slate-300">
              {phase === 'idle'
                ? t("躲开前方车辆，尽量跑得更远")
                : t("距离 {score} 米 · 按空格或点击重新开始", { score: score })}
            </div>
          </div>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant="outline"
          onPointerDown={() => holdKey('left', true)}
          onPointerUp={() => holdKey('left', false)}
          onPointerLeave={() => holdKey('left', false)}
          onPointerCancel={() => holdKey('left', false)}
        >{' '}{t("左转")}{' '}</Button>
        <Button
          size="sm"
          variant="outline"
          onPointerDown={() => holdKey('right', true)}
          onPointerUp={() => holdKey('right', false)}
          onPointerLeave={() => holdKey('right', false)}
          onPointerCancel={() => holdKey('right', false)}
        >{' '}{t("右转")}{' '}</Button>
        <Button
          size="sm"
          variant="outline"
          onPointerDown={() => holdKey('up', true)}
          onPointerUp={() => holdKey('up', false)}
          onPointerLeave={() => holdKey('up', false)}
          onPointerCancel={() => holdKey('up', false)}
        >{' '}{t("加速")}{' '}</Button>
        <Button
          size="sm"
          variant="outline"
          onPointerDown={() => holdKey('down', true)}
          onPointerUp={() => holdKey('down', false)}
          onPointerLeave={() => holdKey('down', false)}
          onPointerCancel={() => holdKey('down', false)}
        >{' '}{t("刹车")}{' '}</Button>
      </div>
    </div>
  )
}
