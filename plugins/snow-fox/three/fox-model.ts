import * as THREE from 'three'
import { buildLoft, createFurTextures, furMaterial, knotSpline, smoothstep } from './fur'
import { createGuardHair } from './guard-hair'
import { createMaiden } from './maiden'
import { createSkirt } from './skirt'
import { createOutfits } from './outfits'
import { createDisposer } from './palette'
import { createStudio, type Studio } from './studio'

/** 沿用桌宠的舞台单位，脚底在 y=0，面朝 +Z。 */
export const RIG = { hipY: .7, chestY: .1, headY: .598, headZ: .012 }
export type FoxModel = ReturnType<typeof createFoxModel>

export function createLeg(s: Studio, hips: THREE.Group, side: number) {
  const leg = new THREE.Bone(), knee = new THREE.Bone(), ankle = new THREE.Bone()
  leg.position.set(side * .084,0,0)
  knee.position.set(0,-.325,.009)
  ankle.position.set(0,-.316,-.009)
  hips.add(leg)
  leg.add(knee)
  knee.add(ankle)

  // 一张连续皮肤从大腿包到跟骨；在膝、踝两侧逐渐混合骨骼权重，不让弯曲露出截面。
  const { skin, oval } = s
  const top = .035, bottom = knee.position.y + ankle.position.y - .022
  const white = new THREE.Color(0xffffff)
  const geometry = s.track(buildLoft({
    uSegs: 48, vSegs: 32,
    point(u, a) {
      const y = THREE.MathUtils.lerp(top, bottom, u)
      const width = knotSpline([.054,.074,.072,.059,.046,.047,.05,.042,.027,.028,.006], u)
      const depth = knotSpline([.057,.082,.08,.068,.05,.05,.054,.044,.029,.03,.006], u)
      const z = knotSpline([0,0,.002,.004,.008,.009,-.009,-.014,-.005,0,-.006], u)
      return [Math.sin(a) * width + side * .004 * Math.sin(Math.PI * u) ** 2 * u, y, z + Math.cos(a) * depth]
    },
    color: () => white
  }))
  const pos = geometry.getAttribute('position')
  const indices = new Uint16Array(pos.count * 4), weights = new Float32Array(pos.count * 4)
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i), offset = i * 4
    const toCalf = smoothstep(knee.position.y + .07, knee.position.y - .065, y)
    const toHeel = smoothstep(knee.position.y + ankle.position.y + .073, bottom + .007, y)
    // 每个顶点至多受两根相邻骨骼影响，两段过渡区不重叠。
    indices.set([0, 1, 2, 0], offset)
    weights.set([1 - toCalf, toCalf - toHeel, toHeel, 0], offset)
  }
  geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(indices, 4))
  geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(weights, 4))
  const surface = new THREE.SkinnedMesh(geometry, skin)
  surface.frustumCulled = false // 静态包围盒不包含屈腿和抬脚后的蒙皮。
  leg.add(surface)
  leg.updateWorldMatrix(true, true)
  surface.bind(s.track(new THREE.Skeleton([leg, knee, ankle])))
  // 跟骨、足弓与前掌共用踝关节，静止时足底在局部 y=-.059。
  oval(ankle, skin, [0,-.022,-.006], [.034,.037,.043])
  oval(ankle, skin, [0,-.019,.035], [.035,.029,.066]).rotation.x = .31
  oval(ankle, skin, [-side * .002,-.039,.081], [.046,.02,.047])
  for (let i = 0; i < 5; i++) {
    const r = .0118 - i * .0012
    const x = side * [-.033,-.012,.006,.022,.036][i]
    oval(ankle, skin, [x,-.058 + r,.129 - .0017 * i * i], [r,r,.022 - .002 * i])
  }
  return { leg, knee, ankle }
}

function createPlume(s: Studio, hips: THREE.Group, fur: THREE.Material, grow: ReturnType<typeof createGuardHair>) {
  const tail = s.group(hips, [0,-.03,-.1])
  const spine = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0,0,.05), new THREE.Vector3(-.045,-.06,-.16), new THREE.Vector3(-.19,-.015,-.36),
    new THREE.Vector3(-.34,.26,-.48), new THREE.Vector3(-.39,.59,-.46), new THREE.Vector3(-.32,.84,-.39),
    new THREE.Vector3(-.17,.98,-.34)
  ])
  const tint = new THREE.Color(), tip = new THREE.Color(0xfffdf7)
  const geo = buildLoft({
    uSegs: 54, vSegs: 28,
    point(u, a) {
      const p = spine.getPointAt(u), tangent = spine.getTangentAt(u)
      const side = new THREE.Vector3(1,0,0).addScaledVector(tangent, -tangent.x).normalize()
      const front = new THREE.Vector3().crossVectors(side, tangent)
      const r = knotSpline([.034,.097,.17,.216,.208,.158,.085,.003], u)
      p.addScaledVector(side, -Math.sin(a) * r).addScaledVector(front, Math.cos(a) * r)
      return [p.x,p.y,p.z]
    },
    color: (_x,_y,_z,u,a) => tint.setHex(0xbac9e4).lerp(tip, .24 + .7 * smoothstep(.46,.84,u + .04 * Math.cos(a * 7)))
  })
  const uv = geo.getAttribute('uv')
  const curl = new THREE.BufferAttribute(new Float32Array(uv.count * 3),3)
  for (let i = 0; i < uv.count; i++) {
    const weight = uv.getY(i) ** 3
    curl.setXYZ(i, .19 * weight, -.085 * weight, 0)
  }
  geo.morphTargetsRelative = true
  geo.morphAttributes.position = [curl]
  const plume = s.mesh(tail, geo, fur)
  grow(plume)
  return { tail, flexTail(amount: number) {
    if (plume.morphTargetInfluences) plume.morphTargetInfluences[0] = amount
  } }
}

export function createProps(s: Studio, root: THREE.Group, chest: THREE.Group) {
  const fish = s.group(chest), ball = s.group(root)
  const blue = s.fabric(0x98bdd5)
  s.oval(fish, blue,[0,0,0],[.069,.032,.018])
  for (const side of [-1, 1]) {
    s.oval(fish, blue,[-.071,side * .016,0],[.024,.012,.009]).rotation.z = -side * .6
    s.oval(fish, s.pearl,[.039,.009,side * .016],[.009,.009,.004])
    s.oval(fish, s.fabric(0x292338),[.041,.009,side * .019],[.005,.005,.003])
  }
  s.oval(fish, s.pearl,[.006,-.014,0],[.051,.019,.016])
  const seam = s.fabric(0x362228)
  s.oval(ball,s.fabric(0xe46827),[0,0,0],[.132,.132,.132])
  for (const yaw of [0, Math.PI / 2, .68, -.68]) {
    s.mesh(ball,new THREE.TorusGeometry(.131,.0035,6,40),seam).rotation.y = yaw
  }
  s.mesh(ball,new THREE.TorusGeometry(.131,.0035,6,40),seam).rotation.x = Math.PI / 2
  const shape = new THREE.Shape()
  shape.moveTo(0,-.25)
  shape.bezierCurveTo(-.5,.07,-.18,.38,0,.17)
  shape.bezierCurveTo(.18,.38,.5,.07,0,-.25)
  const heartInk = s.fabric(0xff527e)
  const hearts = Array.from({length: 3}, () => s.mesh(root,new THREE.ExtrudeGeometry(shape,{depth:.035,bevelSize:.016,bevelThickness:.012}),heartInk))
  for (const prop of [fish, ball, ...hearts]) prop.visible = false
  return { fish, ball, hearts }
}

export function createFoxModel() {
  const disposer = createDisposer()
  const s = createStudio(disposer)
  const root = new THREE.Group()
  const hips = s.group(root,[0,RIG.hipY,0])
  const chest = s.group(hips,[0,RIG.chestY,0])
  const head = s.group(chest,[0,RIG.headY,RIG.headZ])
  head.scale.setScalar(1.09)
  const textures = createFurTextures(disposer)
  const fur = s.track(furMaterial({ textures, vertexColors: false }))
  const plume = createPlume(s, hips, s.track(furMaterial({ textures })), createGuardHair(disposer))
  const maiden = createMaiden(s,head,fur)
  const outfit = createOutfits(s,chest)
  const legs = [-1,1].map(side => createLeg(s, hips, side))
  const shadow = createContactShadow(s.track)
  return {
    root, hips, chest, head, shadow, ...plume, ...maiden,
    legs: legs.map(l => l.leg), knees: legs.map(l => l.knee), ankles: legs.map(l => l.ankle),
    skirt: createSkirt(s, hips, chest, legs.map(l => l.leg)),
    arms: outfit.arms, forearms: outfit.forearms, gesture: outfit.gesture, dress: outfit.pose, sleeves: outfit.sleeves, setOutfit: outfit.apply,
    props: createProps(s,root,chest), dispose: () => disposer.dispose()
  }
}

export function createContactShadow(track: Studio['track']) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 64
  const ctx = canvas.getContext('2d')!
  const gradient = ctx.createRadialGradient(32,32,0,32,32,32)
  gradient.addColorStop(0,'rgba(37,20,43,.43)')
  gradient.addColorStop(1,'rgba(37,20,43,0)')
  ctx.fillStyle = gradient
  ctx.fillRect(0,0,64,64)
  const shadow = new THREE.Mesh(track(new THREE.CircleGeometry(.59,40)),track(new THREE.MeshBasicMaterial({
    map: track(new THREE.CanvasTexture(canvas)), transparent: true, depthWrite: false
  })))
  shadow.rotation.x = -Math.PI / 2
  shadow.position.y = .006
  return shadow
}
