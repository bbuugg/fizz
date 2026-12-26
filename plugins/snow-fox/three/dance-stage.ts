import * as THREE from 'three'
import { createDisposer } from './palette'

export interface DanceStage {
  group: THREE.Group
  update(time: number, beat: number, energy: number): void
  dispose(): void
}

const RING_COLORS = [0xff4fd8, 0x4fe3ff, 0xffd84f]

function canvasTexture(size: number, draw: (ctx: CanvasRenderingContext2D, size: number) => void): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')
  if (ctx) draw(ctx, size)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}

function glowTexture(): THREE.CanvasTexture {
  return canvasTexture(64, (ctx, size) => {
    const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2)
    gradient.addColorStop(0, 'rgba(255,255,255,1)')
    gradient.addColorStop(0.35, 'rgba(255,255,255,0.65)')
    gradient.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = gradient
    ctx.fillRect(0, 0, size, size)
  })
}

function backdropTexture(): THREE.CanvasTexture {
  return canvasTexture(256, (ctx, size) => {
    const gradient = ctx.createRadialGradient(size / 2, size * 0.55, 10, size / 2, size / 2, size * 0.55)
    gradient.addColorStop(0, 'rgba(92,38,158,0.95)')
    gradient.addColorStop(0.55, 'rgba(42,18,86,0.72)')
    gradient.addColorStop(1, 'rgba(16,8,38,0)')
    ctx.fillStyle = gradient
    ctx.fillRect(0, 0, size, size)
  })
}

function noteTexture(symbol: string): THREE.CanvasTexture {
  return canvasTexture(64, (ctx, size) => {
    ctx.clearRect(0, 0, size, size)
    ctx.font = `bold ${Math.round(size * 0.78)}px "Segoe UI Symbol", "Noto Sans Symbols", sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = '#ffffff'
    ctx.fillText(symbol, size / 2, size / 2 + 2)
  })
}

/** 跳舞时的动感舞台：霓虹地台、旋转镜球、摆动光束、彩色点光、漂浮音符与星屑。 */
export function createDanceStage(): DanceStage {
  const disposer = createDisposer()
  const track = <T extends { dispose(): void }>(item: T): T => disposer.track(item)
  const group = new THREE.Group()
  group.visible = false

  // 背景光晕
  const backdropMat = track(
    new THREE.MeshBasicMaterial({ map: track(backdropTexture()), transparent: true, depthWrite: false, opacity: 0 })
  )
  const backdrop = new THREE.Mesh(track(new THREE.CircleGeometry(1.85, 48)), backdropMat)
  backdrop.position.set(0, 1.0, -1.55)
  group.add(backdrop)

  // 地台与霓虹圆环
  const floorMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x1d1138,
      emissive: 0x4b2596,
      emissiveIntensity: 0.5,
      roughness: 0.45,
      metalness: 0.25,
      transparent: true,
      opacity: 0
    })
  )
  const floor = new THREE.Mesh(track(new THREE.CylinderGeometry(1.18, 1.3, 0.1, 48)), floorMat)
  floor.position.y = -0.05
  group.add(floor)

  const rings = [1.2, 0.82, 0.46].map((radius, i) => {
    const mat = track(
      new THREE.MeshBasicMaterial({
        color: RING_COLORS[i],
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      })
    )
    const mesh = new THREE.Mesh(track(new THREE.TorusGeometry(radius, 0.028 - i * 0.005, 8, 64)), mat)
    mesh.rotation.x = Math.PI / 2
    mesh.position.y = 0.02
    group.add(mesh)
    return mesh
  })

  // 旋转镜球
  const disco = new THREE.Group()
  disco.position.set(0, 2.0, -0.45)
  const discoMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xe6efff,
      metalness: 0.95,
      roughness: 0.12,
      emissive: 0x8fa8ff,
      emissiveIntensity: 0.5,
      flatShading: true
    })
  )
  const discoBall = new THREE.Mesh(track(new THREE.IcosahedronGeometry(0.24, 1)), discoMat)
  disco.add(discoBall)
  const stringMat = track(new THREE.MeshBasicMaterial({ color: 0xcfd8ff, transparent: true, opacity: 0.5 }))
  const string = new THREE.Mesh(track(new THREE.CylinderGeometry(0.008, 0.008, 0.55, 6)), stringMat)
  string.position.y = 0.42
  disco.add(string)
  group.add(disco)

  // 摆动光束
  const beamGeo = track(new THREE.ConeGeometry(0.42, 2.6, 24, 1, true))
  const beamDefs = [
    { pos: [-0.85, 2.25, -0.55], rotZ: -0.42, phase: 0 },
    { pos: [0.85, 2.25, -0.55], rotZ: 0.42, phase: 2.1 },
    { pos: [0, 2.3, -1.05], rotZ: 0, phase: 4.2 }
  ] as const
  const beams = beamDefs.map((def, i) => {
    const mat = track(
      new THREE.MeshBasicMaterial({
        color: RING_COLORS[i],
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide
      })
    )
    const pivot = new THREE.Group()
    pivot.position.set(def.pos[0], def.pos[1], def.pos[2])
    const beam = new THREE.Mesh(beamGeo, mat)
    beam.position.y = -1.3
    pivot.add(beam)
    group.add(pivot)
    return { pivot, mat, base: def.rotZ, phase: def.phase }
  })

  // 彩色点光：给小麦染上舞台色
  const lightA = new THREE.PointLight(0xff4fd8, 0, 6, 2)
  const lightB = new THREE.PointLight(0x4fe3ff, 0, 6, 2)
  lightA.position.set(-1.1, 1.4, 1.3)
  lightB.position.set(1.1, 1.35, 1.2)
  group.add(lightA, lightB)

  // 漂浮音符
  const noteTextures = [track(noteTexture('♪')), track(noteTexture('♫'))]
  const notes = Array.from({ length: 6 }, (_, i) => {
    const mat = track(
      new THREE.SpriteMaterial({
        map: noteTextures[i % 2],
        transparent: true,
        depthWrite: false,
        color: new THREE.Color(RING_COLORS[i % 3]),
        opacity: 0
      })
    )
    const sprite = new THREE.Sprite(mat)
    sprite.scale.setScalar(0.3)
    group.add(sprite)
    return { sprite, mat, phase: i / 6, side: i % 2 === 0 ? -1 : 1, column: i % 3 }
  })

  // 星屑
  const sparkleCount = 48
  const positions = new Float32Array(sparkleCount * 3)
  for (let i = 0; i < sparkleCount; i++) {
    positions[i * 3] = (Math.random() - 0.5) * 2.4
    positions[i * 3 + 1] = 0.1 + Math.random() * 2.0
    positions[i * 3 + 2] = (Math.random() - 0.5) * 1.4 - 0.2
  }
  const sparkleGeo = track(new THREE.BufferGeometry())
  sparkleGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  const sparkleMat = track(
    new THREE.PointsMaterial({
      size: 0.11,
      map: track(glowTexture()),
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      color: 0xffffff,
      sizeAttenuation: true
    })
  )
  const sparkles = new THREE.Points(sparkleGeo, sparkleMat)
  group.add(sparkles)

  function update(time: number, beat: number, energy: number) {
    group.visible = energy > 0.012
    if (!group.visible) return
    const beatPulse = Math.pow(Math.abs(Math.sin(beat * Math.PI)), 2)

    backdropMat.opacity = 0.9 * energy
    backdrop.scale.setScalar(0.94 + 0.06 * energy)

    floorMat.opacity = 0.92 * energy
    floorMat.emissiveIntensity = (0.35 + 0.35 * beatPulse) * energy

    rings.forEach((ring, i) => {
      const mat = ring.material as THREE.MeshBasicMaterial
      mat.opacity = (0.55 + 0.4 * beatPulse) * energy
      mat.color.setHSL((time * 0.12 + i * 0.18) % 1, 0.9, 0.62)
      ring.scale.setScalar(1 + beatPulse * 0.06 - i * 0.01)
    })

    discoBall.rotation.y = time * 2.4
    discoBall.rotation.x = Math.sin(time * 1.3) * 0.25
    discoMat.emissiveIntensity = (0.35 + 0.45 * beatPulse) * energy

    for (const beam of beams) {
      beam.pivot.rotation.z = beam.base + Math.sin(time * 1.9 + beam.phase) * 0.42
      beam.pivot.rotation.x = Math.sin(time * 1.4 + beam.phase * 0.7) * 0.16
      beam.mat.opacity = (0.1 + 0.12 * beatPulse) * energy
      beam.mat.color.setHSL((time * 0.09 + beam.phase * 0.08) % 1, 0.9, 0.65)
    }

    lightA.intensity = energy * (7 + 5 * beatPulse)
    lightB.intensity = energy * (6 + 4 * beatPulse)
    lightA.position.set(Math.sin(time * 1.3) * 1.25, 1.35 + Math.sin(time * 2.1) * 0.25, 1.2)
    lightB.position.set(Math.sin(time * 1.3 + Math.PI) * 1.25, 1.3 + Math.cos(time * 2.1) * 0.25, 1.15)
    lightA.color.setHSL((time * 0.07) % 1, 0.85, 0.6)
    lightB.color.setHSL((time * 0.07 + 0.45) % 1, 0.85, 0.6)

    for (const [i, note] of notes.entries()) {
      const p = (time * 0.32 + note.phase) % 1
      const fade = Math.sin(p * Math.PI)
      note.sprite.position.set(
        note.side * (0.35 + note.column * 0.28) + Math.sin(p * 6 + i) * 0.12,
        0.35 + p * 1.75,
        0.6
      )
      note.sprite.scale.setScalar(0.3 * (0.55 + 0.45 * fade))
      note.mat.opacity = energy * fade
    }

    sparkles.rotation.y = time * 0.35
    sparkleMat.opacity = energy * (0.45 + 0.35 * beatPulse)
    sparkles.scale.setScalar(0.95 + 0.05 * energy)
  }

  return {
    group,
    update,
    dispose() {
      disposer.dispose()
    }
  }
}
