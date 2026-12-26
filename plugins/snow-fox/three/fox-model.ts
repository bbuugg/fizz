import * as THREE from 'three'
import { buildLoft, createFurTextures, furMaterial, knotSpline, smoothstep } from './fur'
import { createGuardHair } from './guard-hair'
import { createMaiden } from './maiden'
import { createOutfits } from './outfits'
import { createDisposer } from './palette'
import { createStudio, type Studio } from './studio'

/** 沿用桌宠的舞台单位，脚底在 y=0，面朝 +Z。 */
export const RIG = { hipY: .7, chestY: .1, headY: .598, headZ: .012 }
export type FoxModel = ReturnType<typeof createFoxModel>

function createLeg(s: Studio, hips: THREE.Group, side: number) {
  const leg = s.group(hips, [side * .084,0,0])
  const knee = s.group(leg, [0,-.325,.009])
  const ankle = s.group(knee, [0,-.316,-.009])
  s.oval(leg, s.silk, [0,-.144,0], [.073,.222,.076])
  s.oval(knee, s.pearl, [0,-.014,0], [.05,.056,.053])
  s.drape(knee, s.pearl, 0, -.34, [.048,.054,.045,.035,.035], [.051,.059,.046,.036,.038], [0,0],[0,-.012])
  for (let i = 0; i < 3; i++) {
    const rib = s.mesh(knee, new THREE.TorusGeometry(.053,.003,6,28), s.silk)
    rib.rotation.x = Math.PI / 2
    rib.position.y = -.067 - i * .009
  }
  s.oval(ankle, s.pearl, [0,-.021,.047], [.048,.038,.107])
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

function createProps(s: Studio, root: THREE.Group, head: THREE.Group) {
  const fish = s.group(head), ball = s.group(root)
  const blue = s.fabric(0x98bdd5)
  s.oval(fish, blue,[0,0,0],[.069,.032,.018])
  s.oval(fish, blue,[-.065,0,0],[.016,.033,.008])
  s.oval(fish, s.fabric(0x292338),[.041,.009,.016],[.005,.005,.005])
  s.oval(ball,s.red,[0,0,0],[.132,.132,.132])
  s.mesh(ball,new THREE.TorusGeometry(.132,.012,8,32),s.gold).rotation.y = Math.PI / 2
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
  const outfit = createOutfits(s,chest,hips)
  const legs = [-1,1].map(side => createLeg(s, hips, side))
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 64
  const ctx = canvas.getContext('2d')!
  const gradient = ctx.createRadialGradient(32,32,0,32,32,32)
  gradient.addColorStop(0,'rgba(37,20,43,.43)')
  gradient.addColorStop(1,'rgba(37,20,43,0)')
  ctx.fillStyle = gradient
  ctx.fillRect(0,0,64,64)
  const shadow = new THREE.Mesh(s.track(new THREE.CircleGeometry(.59,40)),s.track(new THREE.MeshBasicMaterial({
    map: s.track(new THREE.CanvasTexture(canvas)), transparent: true, depthWrite: false
  })))
  shadow.rotation.x = -Math.PI / 2
  shadow.position.y = .006
  return {
    root, hips, chest, head, shadow, ...plume, ...maiden,
    legs: legs.map(l => l.leg), knees: legs.map(l => l.knee), ankles: legs.map(l => l.ankle),
    arms: outfit.arms, forearms: outfit.forearms, dress: outfit.pose, setOutfit: outfit.apply,
    props: createProps(s,root,head), dispose: () => disposer.dispose()
  }
}
