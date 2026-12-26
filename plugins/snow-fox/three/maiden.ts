import * as THREE from 'three'
import { buildLoft, knotSpline, lerp, smoothstep } from './fur'
import { createHairMaterial, createLocks, hairColors } from './hair'
import { createPortraitMap } from './portrait-map'
import type { Studio } from './studio'

// 从头顶到下巴分别控制额头、颧骨、下颌角和颏的宽度及前后轮廓。
const width = [0,.083,.116,.134,.143,.142,.136,.122,.098,.068,.035,0]
const frontZ = [-.014,.059,.106,.135,.151,.148,.144,.143,.145,.138,.126,.102]
const backZ = [-.014,-.087,-.122,-.143,-.145,-.132,-.114,-.086,-.051,-.011,.044,.102]
const faceTop = .215, chin = -.139

function facePoint(u: number, a: number): [number, number, number] {
  // 两端用余弦收圆，脸部中段仍有足够多的水平截面刻画鼻尖和下颌。
  const y = lerp(faceTop, chin, .5 - .5 * Math.cos(Math.PI * u))
  const x = Math.sin(a) * knotSpline(width, u)
  const front = knotSpline(frontZ, u), back = knotSpline(backZ, u)
  const facing = Math.cos(a)
  const z = lerp((front + back) * .5, facing > 0 ? front : back, Math.abs(facing) ** (facing > 0 ? .8 : 1))
  const bump = (cx: number, cy: number, w: number, h: number) =>
    Math.exp(-(((Math.abs(x) - cx) / w) ** 2 + ((y - cy) / h) ** 2))
  // 只保留能在小尺寸下读出的鼻梁/鼻尖体积，避免鼓成动物口鼻。
  const nose = .009 * bump(0, -.012, .022, .046) + .012 * bump(0, -.039, .017, .014)
  const socket = -.007 * bump(.059, .020, .030, .024)
  const cheek = .005 * bump(.081, -.016, .036, .026)
  return [x, y, z + (nose + socket + cheek) * smoothstep(.24, .85, facing)]
}

function cartoonFace(s: Studio, head: THREE.Group) {
  const portrait = createPortraitMap(`#${s.skin.color.getHexString()}`)
  const map = s.track(new THREE.CanvasTexture(portrait.canvas))
  map.colorSpace = THREE.SRGBColorSpace
  map.anisotropy = 4
  // 贴图以腿脚的肤色为底，材质沿用身体参数，不再给面部单独加粉色自发光。
  const skin = s.track(s.skin.clone())
  skin.color.set(0xffffff)
  skin.map = map
  const white = new THREE.Color(0xffffff)
  const face = buildLoft({
    uSegs: 84, vSegs: 112,
    point: facePoint, color: () => white
  })
  const pos = face.getAttribute('position'), uv = face.getAttribute('uv')
  for (let i = 0; i < pos.count; i++) {
    // 越过太阳穴后只取贴图外沿肤色，避免转身时在侧脸重复投出眼睛。
    const a = uv.getX(i) * Math.PI * 2
    const side = Math.sin(a) > 0 ? 1 : 0
    const x = lerp(.5 + pos.getX(i) / .34, side, smoothstep(.24, 0, Math.cos(a)))
    const y = (pos.getY(i) - chin) / (faceTop - chin)
    uv.setXY(i, x, THREE.MathUtils.lerp(y, .96, smoothstep(-.85, -1, Math.cos(a))))
  }
  s.mesh(head, face, skin)
  return (lid: number, x: number, y: number, mouth = 0, joy = 0) => {
    if (portrait.draw(lid, x, y, mouth, joy)) map.needsUpdate = true
  }
}

/** 刘海共用发旋和弧形发际线，发缝只在末端分开，避免一排等宽圆柱遮住眉眼。 */
function fringe(s: Studio, head: THREE.Group, mat: THREE.Material) {
  const tint = new THREE.Color(), shadow = new THREE.Color(hairColors.shadow), light = new THREE.Color(hairColors.light)
  const cap = buildLoft({
    uSegs: 34, vSegs: 160, uvRepeat: [5, 1],
    point(u, a) {
      const front = smoothstep(.25, .82, Math.cos(a))
      const part = .5 + .5 * Math.cos(16 * a + 1.4 * Math.sin(5 * a))
      const edge = lerp(2.28, 1.62 - .09 * Math.cos(4 * a + .8) - .052 * part ** 4, front)
      const arc = u * edge
      const angle = a - .36 * (1 - u) ** 2 + .06 * Math.sin(arc * 3)
      const shell = Math.sin(arc) * (1 + .003 * Math.sin(29 * a))
      return [.181 * shell * Math.sin(angle), .053 + .189 * Math.cos(arc), -.012 + .204 * shell * Math.cos(angle)]
    },
    color(_x, _y, _z, u, a) {
      const locks = .012 * Math.sin(29 * a) + .008 * Math.sin(52 * a + .7 * u)
      return tint.copy(shadow).lerp(light, .67 + locks + .13 * Math.sin(Math.PI * u) - .22 * u ** 4)
    }
  })
  s.mesh(head, cap, mat)
}

export function createMaiden(s: Studio, head: THREE.Group, fur: THREE.Material) {
  const { group, oval, drape, cord, pearl, silver, red, gold } = s
  const face = cartoonFace(s, head)
  const hair = createHairMaterial(s)
  const pink = s.fabric(0xd49cae)
  const mane = group(head, [0, .107, -.109])
  oval(head, s.fabric(0xd7d7da), [0, .055, -.072], [.163, .18, .16])
  const flowHair = createLocks(s, mane, head, hair)
  fringe(s, head, hair)
  const ears: THREE.Group[] = [], drops: THREE.Group[] = []
  for (const side of [-1, 1]) {
    const ear = group(head, [side * .133, .161, -.033])
    ears.push(ear)
    drape(ear, fur, .225, -.055, [.002,.043,.071,.085,.06], [.003,.026,.042,.056,.042], [side * .04, 0], [-.025,0])
    drape(ear, pink, .184, .015, [.001,.03,.047,.054,.001], [.002,.01,.014,.003], [side * .035,0], [.007,.035,.053])
    for (let i = -3; i <= 3; i++) {
      drape(ear, fur, .073 + .016 * Math.cos(i), -.006, [.001,.012,.018], [.001,.008,.019], [i * .02, i * .011], [.058,.049])
    }
    oval(head, s.skin, [side * .136,-.007,.004], [.016,.028,.017])
    const drop = group(head, [side * .175, -.046, .016])
    drops.push(drop)
    cord(drop, gold, .002, [0,0,0],[0,-.087,0])
    oval(drop, pearl, [0,-.035,0], [.012,.012,.012])
    oval(drop, red, [0,-.102,0], [.009,.031,.009])
  }
  const pin = group(head, [.156,.129,.086])
  for (let i = 0; i < 8; i++) {
    const petal = group(pin)
    petal.rotation.z = i * Math.PI / 4
    oval(petal, pearl, [0,.031,.009], [.018,.032,.014])
    oval(petal, silver, [0,.068,0], [.006,.013,.005])
  }
  oval(pin, gold, [0,0,.023], [.016,.016,.012])
  for (const sign of [-1, 1]) {
    cord(pin, silver, .003, [0,0,0],[sign * .052,.027,.015],[sign * .098,.036,.021])
    for (let i = 1; i <= 3; i++) oval(pin, pearl, [sign * .03 * i,.018 + i * .008,.022], [.007,.009,.006])
  }
  return { face, mane, flowHair, ears, drops }
}
