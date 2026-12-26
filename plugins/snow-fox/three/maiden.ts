import * as THREE from 'three'
import { buildLoft, knotSpline, lerp, smoothstep } from './fur'
import { createPortraitMap } from './portrait-map'
import type { Studio } from './studio'

// 眼线、鼻尖、唇线和颏点分别对应妆面的 247、328、382、480 行。
const radius = [.002,.103,.145,.154,.153,.148,.145,.138,.114,.064,.002]
const depth = [.002,.107,.139,.15,.15,.146,.138,.12,.092,.058,.002]
const center = [0,0,.003,.007,.009,.009,.015,.03,.052,.076,.108]

function porcelain(s: Studio, head: THREE.Group) {
  const portrait = createPortraitMap()
  const map = s.track(new THREE.CanvasTexture(portrait.canvas))
  map.colorSpace = THREE.SRGBColorSpace
  map.anisotropy = 4
  // 少量同色自发光补偿小尺寸下的眼窝阴影，不让舞台灯光完全抹去妆色。
  const skin = s.track(new THREE.MeshPhysicalMaterial({
    map, color: 0xf1eff4, roughness: .69, specularIntensity: .24,
    emissiveMap: map, emissive: 0xfff4f4, emissiveIntensity: .14
  }))
  const white = new THREE.Color(0xffffff)
  const face = buildLoft({
    uSegs: 84, vSegs: 112,
    point(u, a) {
      const x = Math.sin(a) * knotSpline(radius, u)
      // 接近颏点时让截面更密，用圆弧封住下巴，避免尖锥。
      const v = u <= .8 ? u : .8 + .2 * Math.sin((u - .8) * Math.PI * 2.5)
      const y = lerp(.204, -.18, v)
      const bulge = (cx: number, cy: number, w: number, h: number) =>
        Math.exp(-(((Math.abs(x) - cx) / w) ** 2 + ((y - cy) / h) ** 2))
      const nose = .011 * bulge(0, -.024, .021, .059) + .018 * bulge(0, -.058, .019, .015)
        + .005 * bulge(.016, -.066, .01, .009)
      const cheeks = .009 * bulge(.078, -.041, .051, .036) - .004 * bulge(.065, .006, .043, .023)
      const lips = .007 * bulge(0, -.097, .043, .019) + .004 * bulge(0, -.108, .024, .007)
      const chin = .008 * bulge(0, -.15, .05, .018)
      const z = knotSpline(center, u) + Math.cos(a) * knotSpline(depth, u)
      return [x, y, z + (nose + cheeks + lips + chin) * smoothstep(.12, .78, Math.cos(a))]
    }, color: () => white
  })
  const pos = face.getAttribute('position'), uv = face.getAttribute('uv')
  for (let i = 0; i < pos.count; i++) {
    // 越过太阳穴后只取贴图外沿肤色，避免转身时在侧脸重复投出眼睛。
    const a = uv.getX(i) * Math.PI * 2
    const front = Math.cos(a) >= 0
    const x = front ? .5 + pos.getX(i) / .32 : Math.sin(a) > 0 ? 1 : 0
    const y = (pos.getY(i) + .18) / .384
    uv.setXY(i, x, THREE.MathUtils.lerp(y, .96, smoothstep(-.85, -1, Math.cos(a))))
  }
  s.mesh(head, face, skin)
  return (lid: number, x: number, y: number) => {
    if (portrait.draw(lid, x, y)) map.needsUpdate = true
  }
}

/** 刘海共用发旋和弧形发际线，发缝只在末端分开，避免一排等宽圆柱遮住眉眼。 */
function fringe(s: Studio, head: THREE.Group) {
  const mat = s.track(new THREE.MeshPhysicalMaterial({
    vertexColors: true, roughness: .45, sheen: .65, sheenColor: 0xd8dfff, side: THREE.DoubleSide
  }))
  const tint = new THREE.Color(), shadow = new THREE.Color(0x98a6ca), light = new THREE.Color(0xf4f5ff)
  const cap = buildLoft({
    uSegs: 34, vSegs: 160,
    point(u, a) {
      const front = smoothstep(.25, .82, Math.cos(a))
      const part = .5 + .5 * Math.cos(16 * a + 1.4 * Math.sin(5 * a))
      const edge = lerp(2.28, 1.66 - .054 * Math.cos(4 * a) - .09 * part ** 4, front)
      const arc = u * edge
      const angle = a - .36 * (1 - u) ** 2 + .06 * Math.sin(arc * 3)
      const shell = Math.sin(arc) * (1 + .012 * Math.sin(29 * a))
      return [.181 * shell * Math.sin(angle), .053 + .189 * Math.cos(arc), -.012 + .204 * shell * Math.cos(angle)]
    },
    color(_x, _y, _z, u, a) {
      const locks = .09 * Math.sin(29 * a) + .06 * Math.sin(52 * a + .7 * u)
      return tint.copy(shadow).lerp(light, .66 + locks + .16 * Math.sin(Math.PI * u) - .26 * u ** 4)
    }
  })
  s.mesh(head, cap, mat)
  const strand = s.fabric(0xd7def4)
  for (const [x, end, curl] of [[-.109,.005,.022],[-.068,.031,.014],[-.019,.022,.023],[.032,.028,.031],[.086,.016,.023]]) {
    const z = .197 - x * x * 3.6
    s.drape(head, strand, .13, end, [.003,.012,.008,.0002], [.004,.007,.004,.0002],
      [x - .035, x - .024, x - .005, x + curl], [z - .022, z - .006, z, z - .01])
  }
}

export function createMaiden(s: Studio, head: THREE.Group, fur: THREE.Material) {
  const { group, oval, drape, cord, pearl, silver, red, gold } = s
  const face = porcelain(s, head)
  const hair = s.track(new THREE.MeshPhysicalMaterial({ color: 0xd8dff9, roughness: .43, sheen: .85, sheenColor: 0xf1eeff }))
  const low = s.fabric(0xa5b1d5)
  const pink = s.fabric(0xd49cae)
  const mane = group(head, [0, .107, -.109])
  oval(head, hair, [0, .055, -.054], [.18, .18, .173])
  for (let i = 0; i < 11; i++) {
    const x = (i - 5) * .03
    const reach = .26 + .15 * Math.sin(i * 2.35)
    drape(mane, i % 4 === 0 ? low : hair, .031, -.82 - .16 * Math.cos(i * 1.97),
      [.014,.057,.055,.047,.032,.001], [.016,.056,.039,.025,.003],
      [x, x * 1.2, x + .12, x + reach, x + reach + .09, x + reach],
      [0, -.09, -.18, -.21 + i * .014, -.23, -.31])
  }
  fringe(s, head)
  const ears: THREE.Group[] = [], drops: THREE.Group[] = []
  for (const side of [-1, 1]) {
    const ear = group(head, [side * .133, .161, -.033])
    ears.push(ear)
    drape(ear, fur, .225, -.055, [.002,.043,.071,.085,.06], [.003,.026,.042,.056,.042], [side * .04, 0], [-.025,0])
    drape(ear, pink, .184, .015, [.001,.03,.047,.054,.001], [.002,.01,.014,.003], [side * .035,0], [.007,.035,.053])
    for (let i = -3; i <= 3; i++) {
      drape(ear, fur, .073 + .016 * Math.cos(i), -.006, [.001,.012,.018], [.001,.008,.019], [i * .02, i * .011], [.058,.049])
    }
    oval(head, s.skin, [side * .149,-.018,.009], [.022,.039,.021])
    drape(head, hair, .166, -.167, [.02,.032,.019,.009,.001], [.018,.032,.017,.002],
      [side * .132, side * .149, side * .137, side * .157], [.055,.075,.105,.119])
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
  return { face, mane, ears, drops }
}
