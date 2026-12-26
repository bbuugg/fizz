import * as THREE from 'three'
import type { Outfit } from '../life'
import type { Studio } from './studio'

/** 旧存档的衣橱键保持不变；套装改变裙衬与笛穗，不再给头饰叠帽子。 */
export const accents: Record<Outfit, number> = { mint: 0xff9d99, berry: 0xb72b47, sailor: 0x659cd9, crown: 0xdfac53 }

export function createOutfits(s: Studio, chest: THREE.Group) {
  const { group, oval, cord, drape, gold, pearl, coral, silk, skin } = s
  drape(chest, skin, .54, .34, [.054,.052,.073], [.06,.05,.068])
  drape(chest, silk, .398, -.108, [.076,.164,.171,.157,.136,.116,.133,.159,.164],
    [.069,.101,.124,.137,.119,.103,.111,.129,.131], [0,0], [0,.016,.027,.01,0,0])
  drape(chest, silk, .45, .344, [.071,.079,.105], [.073,.079,.091])
  for (const side of [-1, 1]) {
    cord(chest, gold, .0036, [side * .054,.448,.049], [side * .033,.409,.078], [0,.357,.109])
    cord(chest, s.red, .0024, [side * .056,.447,.053], [side * .038,.408,.078], [side * .005,.357,.11])
  }
  cord(chest, gold, .004, [0,.36,.108],[-.042,.28,.151],[-.062,.205,.16],[-.056,.093,.114])
  for (const [x,y,z] of [[0,.355,.113],[-.043,.277,.153],[-.062,.201,.162],[-.055,.121,.129]]) {
    for (const sign of [-1,1]) cord(chest, gold, .0038, [x,y,z], [x + sign * .021,y + .009,z], [x + sign * .031,y,z], [x + sign * .018,y - .008,z], [x,y,z])
    oval(chest, pearl, [x,y,z + .005], [.007,.007,.006])
  }
  drape(chest, pearl, .094, .005, [.129,.132,.151], [.117,.115,.128], [0,0],[.009,.003])
  for (const y of [.092,.007]) {
    const loop = s.mesh(chest, new THREE.TorusGeometry(.132, .0038, 6, 48), gold)
    loop.rotation.x = Math.PI / 2
    loop.scale.set(y > .05 ? 1 : 1.14, y > .05 ? .94 : 1, 1)
    loop.position.y = y
  }
  for (let i = 0; i < 8; i++) {
    const flower = group(chest, [0,.05,.134])
    flower.rotation.z = i * Math.PI / 4
    oval(flower, gold, [0,.019,0], [.008,.018,.005])
  }
  oval(chest, coral, [0,.05,.14], [.012,.012,.007])
  const wrists: THREE.Group[] = [], digits: THREE.Mesh[][] = []
  const cuffs: THREE.Mesh[] = []

  const arms: THREE.Group[] = [], forearms: THREE.Group[] = []
  for (const side of [-1,1]) {
    const arm = group(chest, [side * .157,.324,0])
    arms.push(arm)
    oval(arm, silk, [0,-.069,0], [.063,.135,.069])
    drape(arm, silk, -.04, -.221, [.06,.057,.064,.082], [.062,.06,.066,.084])
    const fore = group(arm, [0,-.207,0])
    forearms.push(fore)
    const cuff = drape(fore, silk, .035, -.179, [.052,.078,.07,.056,.041], [.052,.077,.069,.057,.042])
    // 袖筒中段可下垂，两端固定在肘部和腕口。三个形变分别对应局部 XYZ。
    const geo = cuff.geometry, pos = geo.getAttribute('position')
    geo.morphTargetsRelative = true
    geo.morphAttributes.position = [0,1,2].map(axis => {
      const delta = new Float32Array(pos.count * 3)
      for (let i = 0; i < pos.count; i++) {
        const u = (.035 - pos.getY(i)) / .214
        delta[3 * i + axis] = (axis === 1 ? .009 : .028) * Math.sin(Math.PI * u) ** 2
      }
      return new THREE.BufferAttribute(delta, 3)
    })
    cuff.updateMorphTargets()
    cuffs.push(cuff)
    const wrist = group(fore, [0,-.178,0])
    wrists.push(wrist)
    const fingers: THREE.Mesh[] = []
    digits.push(fingers)
    oval(wrist, skin, [0,-.027,0], [.033,.045,.024])
    for (let i = 0; i < 4; i++) {
      const digit = oval(wrist, skin, [(i - 1.5) * .014,-.062,.006], [.008,.023 - .003 * Math.abs(i - 1),.009])
      fingers.push(digit)
    }
    oval(wrist, skin, [-side * .027,-.03,.016], [.011,.026,.012]).rotation.z = side * .48
  }
  const flute = group(chest, [-.048,.117,.237])
  flute.rotation.z = .37
  const lacquer = s.fabric(0x261e34,.23)
  cord(flute, lacquer,.011, [0,-.27,0],[0,.271,0])
  cord(flute, gold,.012, [0,.163,0],[0,.273,0])
  for (const y of [-.27,-.247,-.14,.14,.166,.265]) oval(flute, gold,[0,y,0],[.014,.006,.014])
  for (let i = -2; i <= 2; i++) oval(flute, gold,[0,i * .027,.011],[.0035,.0035,.002])
  cord(flute, coral,.005,[0,-.267,0],[-.022,-.32,0],[-.044,-.356,0])
  const down = new THREE.Vector3(0,-1,0), target = new THREE.Vector3(), turn = new THREE.Quaternion()
  return {
    arms, forearms,
    apply(outfit: Outfit) { coral.color.setHex(accents[outfit]) },
    gesture(dt: number, beat: number, dance: number, grasp: number, spread: number) {
      for (const [i, wrist] of wrists.entries()) {
        const side = i ? 1 : -1
        const wave = Math.sin(beat - side * .8) * dance
        wrist.rotation.z = THREE.MathUtils.damp(wrist.rotation.z, .42 * wave, 17, dt)
        wrist.rotation.x = THREE.MathUtils.damp(wrist.rotation.x, -.22 * grasp + .22 * wave, 17, dt)
        for (const [j, digit] of digits[i].entries()) {
          const bend = .28 + .82 * grasp - .23 * spread + .22 * dance * Math.sin(beat - j * .32)
          digit.rotation.x = THREE.MathUtils.damp(digit.rotation.x, -bend, 23, dt)
          digit.rotation.z = (j - 1.5) * (.13 * spread + .07 * dance)
          digit.position.z = -.019 * Math.sin(digit.rotation.x)
          digit.position.y = -.043 - .019 * Math.cos(digit.rotation.x)
        }
      }
    },
    sleeves(dt: number) {
      for (const cuff of cuffs) {
        cuff.getWorldQuaternion(turn)
        target.copy(down).applyQuaternion(turn.invert())
        const weights = cuff.morphTargetInfluences!
        for (let i = 0; i < 3; i++) weights[i] = THREE.MathUtils.damp(weights[i], target.getComponent(i), 14, dt)
      }
    },
    pose(hold: number, breath: number) {
      flute.position.y = .117 + .012 * breath - .18 * (1 - hold)
      flute.visible = hold > .08
      flute.scale.setScalar(hold)
      flute.updateMatrix()
      for (let i = 0; i < 2; i++) {
        const arm = arms[i], fore = forearms[i]
        // 在上臂局部空间求握笛方向，手掌随笛子呼吸；互动时交回原关节动画。
        arm.updateMatrix()
        target.set(0, i ? -.087 : .087, 0).applyMatrix4(flute.matrix)
        target.sub(arm.position).applyQuaternion(turn.copy(arm.quaternion).invert()).sub(fore.position)
        fore.scale.y = THREE.MathUtils.lerp(1, target.length() / .223, hold)
        turn.setFromUnitVectors(down, target.normalize())
        fore.quaternion.slerp(turn, hold)
      }
    }
  }
}
