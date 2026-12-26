import * as React from 'react'
import * as THREE from 'three'
import { VRMUtils, type VRM } from '@pixiv/three-vrm'
import { createPlayer, loadMotions, localLoader } from './vrm/player'
import { createContactShadow } from './three/fox-model'
import { FoxScene, type FoxSceneProps } from './three/FoxScene'

export type Pack = { kind: 'model'; file: Blob; motions?: Map<string, Blob>; vrm?: boolean } | { kind: 'video'; clips: Map<string, Blob> }
export type Asset = { name: string; size: number; data: Uint8Array }
export function packFiles(files: Asset[]): Pack {
  if (files.reduce((total, f) => total + f.size, 0) > 96 * 1024 * 1024) throw new Error('size')
  const models = files.filter(f => /\.(glb|vrm)$/i.test(f.name))
  const animations = files.filter(f => /\.vrma$/i.test(f.name))
  if (models.length || animations.length) {
    if (models.length !== 1 || files.some(f => /\.webm$/i.test(f.name))) throw new Error('model')
    const vrm = /\.vrm$/i.test(models[0].name)
    const motions = new Map<string, Blob>()
    for (const f of animations) {
      const name = f.name.toLowerCase().match(/^((?:idle|walk|sit|pet|paw|eat|ball|dance|sleep|wake|working|approval|finished)(?:-(?:start|loop|end))?)\.vrma$/)?.[1]
      if (!vrm || !name || motions.has(name)) throw new Error('motion')
      motions.set(name, new Blob([f.data.slice()]))
    }
    return { kind: 'model', vrm, file: new Blob([models[0].data.slice()]), motions }
  }
  const clips = new Map<string, Blob>()
  for (const f of files) {
    const name = f.name.toLowerCase().match(/^([a-z]+(?:-(?:start|loop|end))?)\.webm$/)?.[1]
    if (name) clips.set(name, new Blob([f.data.slice()], { type: 'video/webm' }))
  }
  if (!clips.has('idle')) throw new Error('idle')
  return { kind: 'video', clips }
}

// IndexedDB 只存用户选中的本地包，重新打开工作台时直接读取。
export async function localPack(value?: Pack | null): Promise<Pack | null> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('fizz:snow-fox:assets', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('pack')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      const tx = db.transaction('pack', value === undefined ? 'readonly' : 'readwrite')
      const store = tx.objectStore('pack')
      const read = value === undefined ? store.get('active') : null
      if (value === null) store.delete('active')
      else if (value) store.put(value, 'active')
      tx.onabort = () => { db.close(); reject(tx.error) }
      tx.oncomplete = () => { db.close(); resolve(read?.result ?? value ?? null) }
    }
  })
}

type Props = FoxSceneProps & { hunger: number; stage: string; pack: Pack | null; failed(): void; turn: number }
function clipName(props: Props) {
  return props.pose !== 'idle' ? props.pose : props.work !== 'idle' ? props.work : props.seated ? 'sit' : props.walking ? 'walk' : 'idle'
}
export function Character(props: Props) {
  if (!props.pack) return <FoxScene {...props} />
  const name = clipName(props)
  if (props.pack.kind === 'model') return <Model {...props} pack={props.pack} name={name} />
  const clips = props.pack.clips
  return <Video clip={clips.get(`${name}-${props.stage}`) ?? clips.get(name) ?? clips.get('idle')!} failed={props.failed} turn={props.turn} />
}

/** 双缓冲：新视频首帧解码后才隐藏上一帧；切换或卸载即撤销失效 URL。 */
function Video({ clip, failed, turn }: { clip: Blob; failed(): void; turn: number }) {
  const host = React.useRef<HTMLDivElement>(null)
  const active = React.useRef(0)
  React.useEffect(() => {
    const videos = host.current!.querySelectorAll('video')
    const next = 1 - active.current
    const video = videos[next]
    const url = URL.createObjectURL(clip)
    const reduced = matchMedia('(prefers-reduced-motion: reduce)')
    function show() {
      videos[active.current].style.visibility = 'hidden'
      video.style.visibility = 'visible'
      active.current = next
    }
    function sync() { if (reduced.matches) video.pause(); else void video.play().catch(() => {}) }
    video.style.visibility = 'hidden'
    video.onloadeddata = show
    video.onerror = failed
    video.src = url
    sync()
    reduced.addEventListener('change', sync)
    return () => {
      reduced.removeEventListener('change', sync)
      video.onloadeddata = video.onerror = null
      video.pause()
      URL.revokeObjectURL(url)
    }
  }, [clip, turn, failed])
  return <div ref={host} className="wc-canvas" style={{ position: 'relative' }} aria-hidden>
    {[0, 1].map(i => <video key={i} playsInline muted loop preload="auto" style={{ visibility: 'hidden', position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain' }} />)}
  </div>
}

function Model(props: Props & { pack: Extract<Pack, { kind: 'model' }>; name: string }) {
  const host = React.useRef<HTMLCanvasElement>(null)
  const latest = React.useRef(props)
  latest.current = props
  const { pack, failed } = props
  React.useEffect(() => {
    let disposed = false, raf = 0
    let renderer: THREE.WebGLRenderer | undefined
    let player: ReturnType<typeof createPlayer> | undefined
    const scene = new THREE.Scene()
    const loader = localLoader()
    async function load() {
      const buffer = await pack.file.arrayBuffer()
      if (disposed) return
      const gltf = await loader.parseAsync(buffer, '')
      const model = gltf.scene
      const group = new THREE.Group()
      group.add(model)
      scene.add(group)
      if (disposed) return disposeScene(scene)
      const vrm: VRM | undefined = gltf.userData.vrm
      if (!vrm && (pack.vrm || pack.motions?.size)) throw new Error('Invalid VRM')
      if (vrm) VRMUtils.rotateVRM0(vrm)
      const motions = vrm && pack.motions?.size ? await loadMotions(loader, vrm, pack.motions, () => disposed) : new Map<string, THREE.AnimationClip>()
      if (disposed) return
      const box = new THREE.Box3().setFromObject(model)
      const size = box.getSize(new THREE.Vector3())
      const extent = Math.max(size.x * 1.04, size.y)
      if (!Number.isFinite(extent) || !extent) throw new Error('Invalid model')
      group.position.sub(box.getCenter(new THREE.Vector3()))
      group.updateMatrixWorld(true)
      vrm?.springBoneManager?.reset()
      const camera = new THREE.PerspectiveCamera(30, 200 / 208, .001 * extent, 12 * extent)
      camera.position.z = extent * 2.2
      const hip = vrm?.humanoid.getRawBoneNode('hips')
      const center = new THREE.Vector3()
      // 由 disposeScene 统一回收；坐下时按实际髋高对齐 perch.ts 的 67% 接触线。
      const shadow = vrm ? createContactShadow(item => item) : null
      if (shadow) {
        shadow.position.y = -size.y / 2
        shadow.scale.setScalar(size.y / 1.85)
        scene.add(shadow)
      }
      scene.add(new THREE.HemisphereLight(0xffffff, 0xffe5eb, 2))
      const sun = new THREE.DirectionalLight(0xffffff, 2)
      sun.position.set(3, 5, 4)
      scene.add(sun)
      renderer = new THREE.WebGLRenderer({ canvas: host.current!, alpha: true, antialias: true })
      renderer.setSize(400, 416, false)
      const rim = new THREE.DirectionalLight(0xc3ddff, 1.35)
      rim.position.set(-3, 2, -4)
      scene.add(rim)
      player = createPlayer(group, model, vrm, gltf.animations, motions)
      const reduced = matchMedia('(prefers-reduced-motion: reduce)')
      let last = 0
      function draw(time: number) {
        raf = requestAnimationFrame(draw)
        if (time - last < 32 || document.hidden) return
        try {
          const dt = Math.min(.066, (time - last) / 1000)
          player!.update(latest.current, dt, reduced.matches)
          if (hip && shadow) {
            const seated = latest.current.seated && !['dance', 'ball'].includes(latest.current.pose)
            hip.getWorldPosition(center)
            const height = 2 * (camera.position.z - center.z) * Math.tan(camera.fov * Math.PI / 360)
            const offset = seated ? center.y + .17 * height - .05 * size.y : 0
            camera.position.y = reduced.matches ? offset : THREE.MathUtils.damp(camera.position.y, offset, 14, dt)
            shadow.visible = !seated
            shadow.position.x = center.x
          }
          renderer!.render(scene, camera)
          last = time
        } catch {
          cancelAnimationFrame(raf)
          failed()
        }
      }
      raf = requestAnimationFrame(draw)
    }
    void load().catch(() => { if (!disposed) failed() })
    return () => {
      disposed = true
      cancelAnimationFrame(raf)
      player?.dispose()
      disposeScene(scene)
      renderer?.dispose()
    }
  }, [pack, failed])
  return <canvas className="wc-canvas" ref={host} aria-hidden />
}

function disposeScene(scene: THREE.Scene) {
  scene.traverse(node => {
    if (!(node instanceof THREE.Mesh)) return
    node.geometry.dispose()
    if (node instanceof THREE.SkinnedMesh) node.skeleton.dispose()
    for (const material of [node.material].flat()) {
      for (const map of Object.values(material)) if (map instanceof THREE.Texture) map.dispose()
      material.dispose()
    }
  })
}
