import { poseTimes, type Pose, type WalkDirection, type Work } from '../pose'
import { RIG, type FoxModel } from './fox-model'

export interface LookTarget {
  x: number
  y: number
}

export interface Animator {
  setPose(pose: Pose): void
  setWork(work: Work): void
  setWalking(direction: WalkDirection, seated: boolean): void
  setReducedMotion(reduced: boolean): void
  update(dt: number, time: number, look: LookTarget): void
}

const TAU = Math.PI * 2
const DANCE_BPM = 112

export function damp(current: number, target: number, lambda: number, dt: number): number {
  return current + (target - current) * (1 - Math.exp(-lambda * dt))
}

const CHANNELS = [
  'rootY', 'rootRotY',
  'hipsY', 'hipsX', 'hipsRotX', 'hipsRotY', 'hipsRotZ',
  'chestRotX', 'chestRotY', 'chestRotZ', 'chestScaleY',
  'headY', 'headRotX', 'headRotY', 'headRotZ',
  'earL', 'earR', 'earX',
  'armL', 'armR', 'armLZ', 'armRZ', 'elbowL', 'elbowR',
  'legL', 'legR', 'legLZ', 'legRZ', 'kneeL', 'kneeR', 'ankleL', 'ankleR',
  'tailX', 'tailY', 'tailZ',
  'lid', 'hold', 'shadowScale', 'perch'
] as const
type Channel = typeof CHANNELS[number]
type Channels = Record<Channel, number>

/** 待机基准：重心落在一条腿上、头微歪、眼睛半阖、手臂自然外张。 */
const REST: Channels = {
  rootY: 0, rootRotY: .16,
  hipsY: 0, hipsX: 0, hipsRotX: 0, hipsRotY: 0, hipsRotZ: 0.05,
  chestRotX: 0, chestRotY: 0, chestRotZ: 0, chestScaleY: 1,
  headY: 0, headRotX: 0, headRotY: 0, headRotZ: -0.08,
  earL: 0, earR: 0, earX: 0,
  armL: 0, armR: 0, armLZ: -0.22, armRZ: 0.22, elbowL: -0.15, elbowR: -0.15,
  legL: 0, legR: 0, legLZ: -0.03, legRZ: 0.03,
  kneeL: 0, kneeR: 0, ankleL: 0, ankleR: 0,
  tailX: 0, tailY: 0, tailZ: 0,
  lid: .19, hold: 0, shadowScale: 1, perch: 0
}

const easeInOut = (x: number) => (x < 0.5 ? 2 * x * x : 1 - 2 * (1 - x) * (1 - x))

const rise = (t: number, start: number, end: number) => easeInOut(Math.max(0, Math.min(1, (t - start) / (end - start))))

/** 临界阻尼的解析解，切换目标时保留每个关节的速度。 */
export function createAnimator(model: FoxModel): Animator {
  let pose: Pose = 'idle'
  let work: Work = 'idle'
  let walking: WalkDirection = ''
  let seated = false
  let reduced = false

  const cur: Channels = { ...REST }
  const velocity = { ...REST }
  for (const key of CHANNELS) velocity[key] = 0
  let age = 0, stride = 0, celebration = 0
  let tipCurl = 0, hairLag = 0
  cur.hold = 1
  const gaze = { x: 0, y: 0 }
  let blinkAt = 0, blinkEnd = 0
  let glanceAt = 0, glanceEnd = 0, direction = 1
  let sniff = 0, listening = 0

  // 独立的注意力节奏：先捕捉声音，再看向声源，短暂停留后嗅闻。鼠标接管时中断。
  function attention(t: number, dt: number, look: LookTarget) {
    const free = !reduced && pose === 'idle' && !walking && work === 'idle' && Math.hypot(look.x, look.y) < .05
    if (!free || !glanceAt) {
      glanceAt = t + 1.8
      glanceEnd = 0
    } else if (t >= glanceAt) {
      direction = Math.random() < .5 ? -1 : 1
      glanceEnd = t + 1.65
      glanceAt = glanceEnd + 2.2 + Math.random() * 4
    }
    const age = t - glanceEnd + 1.65
    const active = free && t < glanceEnd
    listening = active ? direction * Math.exp(-((age - .16) ** 2) / .034) : 0
    sniff = active ? Math.exp(-((age - 1.08) ** 2) / .105) * (.72 + .28 * Math.sin(age * 24)) : 0
    const follow = active && age > .1
    gaze.x = damp(gaze.x, reduced ? 0 : follow ? direction * .92 : look.x, 23, dt)
    gaze.y = damp(gaze.y, reduced ? 0 : follow ? -.24 : look.y, 19, dt)
  }

  function poseTargets(t: number, amp: number, base: Channels, look: LookTarget) {
    const lookX = Math.max(-1, Math.min(1, look.x))
    const lookY = Math.max(-1, Math.min(1, look.y))
    const canLook = pose === 'idle' || pose === 'pet' || pose === 'paw' || pose === 'ball' || pose === 'wake'
    if (canLook && !reduced) {
      base.headRotY += lookX * 0.32
      base.headRotX += lookY * 0.16
      base.headRotZ -= lookX * 0.06
    }

    if (walking && pose === 'idle' && work === 'idle') {
      const phase = stride
      const step = Math.sin(phase) * .315 * amp
      const swing = Math.cos(phase)
      // 摆动脚先屈膝再前送，支撑脚踝反向补偿；大腿向前旋转为负角。
      base.kneeL = (.065 + .64 * Math.max(0, -swing) ** 2) * amp
      base.kneeR = (.065 + .64 * Math.max(0, swing) ** 2) * amp
      base.legL = step - .54 * base.kneeL
      base.legR = -step - .54 * base.kneeR
      base.ankleL = -step - .22 * base.kneeL
      base.ankleR = step - .22 * base.kneeR
      base.rootRotY = walking === 'left' ? -1.08 : 1.08
      base.hipsY = -.032 * Math.sin(phase) ** 2 * amp
      base.hipsX = -.028 * swing * amp
      base.armL = -.09 - Math.sin(phase - .24) * .23 * amp
      base.armR = -.09 + Math.sin(phase - .24) * .23 * amp
      base.elbowL = -0.34 + step * 0.28
      base.elbowR = -0.34 - step * 0.28
      base.hipsRotY = Math.sin(phase) * 0.12 * amp
      base.chestRotY = -Math.sin(phase) * 0.1 * amp
      base.hipsRotZ = Math.cos(phase) * 0.045 * amp
      base.chestRotZ = -Math.cos(phase - 0.4) * 0.04 * amp
      base.headRotX += Math.sin(phase * 2) * 0.018 * amp
      base.tailY = Math.sin(phase - 0.7) * 0.22 * amp
      base.tailZ = Math.cos(phase - 0.5) * 0.09 * amp
      base.earX = Math.sin(phase * 2) * 0.05 * amp
      return
    }

    switch (pose) {
      case 'idle': {
        const breath = t * 1.95 + .28 * Math.sin(.74 * t)
        base.chestScaleY = 1 + Math.sin(breath) * .019 * amp
        base.headRotX += Math.sin(breath - .38) * .021 * amp - .105 * sniff
        base.headY += .018 * sniff
        base.earL += Math.max(0, -listening) * .45
        base.earR += Math.max(0, listening) * .45
        base.earX -= Math.abs(listening) * .22
        base.lid = .2 - .11 * Math.abs(lookX) + .13 * sniff
        base.hold = work === 'finished' ? 0 : 1
        // 重心先移，肩、头和尾巴依次跟上；双脚反向补偿，避免左右滑步。
        const phase = t * .92 + Math.sin(t * .56) * .46
        const sway = Math.tanh(1.65 * Math.sin(phase)) * amp
        const shoulder = Math.sin(phase - 0.42) * amp
        base.hipsX = 0.036 * sway
        base.hipsRotZ = 0.035 + 0.064 * sway
        base.hipsRotY = 0.11 * Math.cos(phase) * amp
        base.legLZ -= base.hipsRotZ + base.hipsX / RIG.hipY
        base.legRZ -= base.hipsRotZ + base.hipsX / RIG.hipY
        base.chestRotZ = -0.048 - 0.095 * shoulder
        base.chestRotY = -.09 * Math.cos(phase - .4) * amp + lookX * .115
        base.headRotZ += 0.085 * Math.sin(phase - 0.85) * amp
        base.headRotZ += .21
        base.headRotY -= .29
        base.armL = -0.12 + 0.09 * shoulder
        base.armR = -0.18 - 0.09 * shoulder
        // 负重腿伸直，空闲腿松膝，手臂在重心变化后轻摆。
        base.kneeL = .09 + .075 * sway
        base.kneeR = .09 - .075 * sway
        base.legL = base.ankleL = -.5 * base.kneeL
        base.legR = base.ankleR = -.5 * base.kneeR
        base.armLZ += .065 * shoulder
        base.armRZ += .065 * shoulder
        base.elbowL = -.25 + .08 * sway
        base.elbowR = -.36 - .12 * sway
        const sweep = 1.33 * t + .65 * Math.sin(.81 * t)
        base.tailY = Math.sin(sweep) * .29 * amp
        base.tailZ = Math.sin(phase - 1.3) * .17 * amp - lookX * .055
        base.tailX = Math.cos(sweep - .8) * .089 * amp
        if (work === 'working') {
          base.headRotX += 0.08 + Math.sin(t * 6) * 0.03 * amp
          base.headRotZ = Math.sin(t * 3) * 0.03 * amp
          base.earX = -0.04
          base.armL = -0.25
          base.armR = -0.25
          base.elbowL = -0.5
          base.elbowR = -0.5
          base.tailY = Math.sin(t * 5) * 0.3 * amp
        } else if (work === 'approval') {
          base.headRotZ = -0.16 + Math.sin(t * 2.6) * 0.06 * amp
          base.earX = -0.16
          base.lid = 0.12
          base.tailY = Math.sin(t * 3.4) * 0.25 * amp
        } else if (work === 'finished') {
          const hop = Math.sin(Math.min(1, celebration / .92) * Math.PI) ** 2
          base.rootY = hop * 0.14 * amp
          base.armL = -2.5 * hop * amp
          base.armR = -2.5 * hop * amp
          base.armLZ = -0.4
          base.armRZ = 0.4
          base.tailY = Math.sin(celebration * 6) * .34 * amp
          base.earX = -0.12 * hop * amp
          base.headRotX = -0.08 + hop * 0.04 * amp
          base.lid = 0.15
        }
        break
      }
      case 'pet': {
        const lean = rise(age, 0, .4) * (1 - rise(age, 1.23, poseTimes.pet / 1000)) * amp
        const nuzzle = Math.sin((age - .24) * 4.5) * lean
        base.rootRotY = .18
        base.hipsX = -.022 * nuzzle
        base.chestRotZ = .09 * nuzzle
        base.headRotZ = -.09 - .19 * nuzzle
        base.headRotX = -.17 * lean + .05 * nuzzle
        base.headY = .022 * lean
        base.lid = .35 + .65 * rise(age, 0, .22) * (1 - rise(age, 1.45, 1.86))
        base.earL = .35 * lean
        base.earR = .27 * lean
        base.earX = .15 * lean
        base.tailY = Math.sin(age * 5.2) * .39 * lean
        base.tailZ = -.17 * nuzzle
        base.hold = 1
        break
      }
      case 'eat': {
        base.rootRotY = 0.2
        base.headRotX = 0.26 + Math.sin(t * 13) * 0.1 * amp
        base.lid = 0.9
        base.earL = -0.05
        base.earR = -0.05
        // 双手捧到嘴边
        base.armL = -0.95
        base.armR = -0.95
        base.armLZ = 0.1
        base.armRZ = -0.1
        base.elbowL = -1.25
        base.elbowR = -1.25
        base.tailY = Math.sin(t * 4.2) * .26 * amp
        break
      }
      case 'paw': {
        base.rootRotY = 0.22
        const reach = rise(age, .08, .48) * (1 - rise(age, 1.08, poseTimes.paw / 1000))
        base.rootY = .018 * reach * amp
        base.hipsX = -.036 * reach * amp
        base.chestRotY = -.23 * reach * amp
        base.headRotZ = -0.12
        base.headRotX = -0.05
        // 抬起一只手击掌
        base.armR = -.18 - 1.78 * reach
        base.armRZ = .22 + .19 * reach
        base.elbowR = -.2 - (.38 + .19 * Math.sin(age * 8) * amp) * reach
        base.armL = 0.1
        base.lid = 0.2
        base.tailY = Math.sin(t * 5) * .35 * amp
        base.earX = -0.12
        break
      }
      case 'ball': {
        const hop = Math.sin(age * 5.4) ** 2
        base.kneeL = base.kneeR = .48 * hop * amp
        base.rootRotY = 0.16
        base.rootY = hop * 0.2 * amp
        base.armL = -0.3 - hop * 2.1 * amp
        base.armR = -0.3 - hop * 2.1 * amp
        base.armLZ = -0.5
        base.armRZ = 0.5
        base.legL = -hop * 0.35 * amp
        base.legR = -hop * 0.35 * amp
        base.headRotX = -0.1 + Math.sin(t * 6.5) * 0.08 * amp
        base.headRotZ = Math.sin(t * 3.25) * 0.06 * amp
        base.tailY = Math.sin(t * 5.4 - .4) * .38 * amp
        base.earX = -0.1 - hop * 0.12 * amp
        base.lid = 0.15
        break
      }
      case 'sleep': {
        // 坐下：腿前伸，躯干前倾，头垂向一侧
        base.rootRotY = 0.38
        base.hipsY = -0.6
        base.hipsRotX = -0.06
        base.legL = -1.5
        base.legR = -1.5
        base.legLZ = -0.12
        base.legRZ = 0.12
        base.chestRotX = 0.16
        base.chestScaleY = 1 + Math.sin(t * 1.5) * 0.02 * amp
        base.headY = -0.03
        base.headRotZ = 0.3
        base.headRotX = 0.22
        base.earL = 0.45
        base.earR = 0.45
        base.earX = 0.2
        base.armL = -0.55
        base.armR = -0.55
        base.elbowL = -0.7
        base.elbowR = -0.7
        base.lid = 1
        base.tailX = -0.5
        base.tailY = 0.5 + Math.sin(t * 1.2) * 0.08
        break
      }
      case 'wake': {
        const s = rise(age, .13, .64) * (1 - rise(age, .78, poseTimes.wake / 1000))
        base.rootRotY = 0.2
        base.rootY = 0.03 * s * amp
        // 伸懒腰
        base.armL = -2.6 * s * amp
        base.armR = -2.6 * s * amp
        base.armLZ = -0.35
        base.armRZ = 0.35
        base.headRotX = -0.18 * s * amp
        base.lid = 0.1
        base.tailY = -.32 * s * amp
        base.earX = -0.12
        break
      }
      case 'dance': {
        const beat = t * (DANCE_BPM / 60)
        const bounce = Math.sin(beat * Math.PI) ** 2
        const shoulder = Math.sin((beat * Math.PI) / 2 - 0.48)
        const sway = Math.sin((beat * Math.PI) / 2)
        const beatIndex = Math.floor(beat)
        const pulse = Math.sin((beat - beatIndex) * Math.PI) ** 2
        const loop = beat % 8
        const spin = !reduced && loop >= 6 ? easeInOut((loop - 6) / 2) * TAU : 0
        const liftRight = beatIndex % 2 === 0 ? pulse : 0
        const liftLeft = beatIndex % 2 === 1 ? pulse : 0
        base.rootRotY = sway * 0.22 * amp + spin
        base.hipsY = -.038 * (1 - bounce) * amp
        base.kneeR = (.49 * (1 - bounce) + liftRight * .66) * amp
        base.kneeL = (.49 * (1 - bounce) + liftLeft * .66) * amp
        base.ankleR = base.ankleL = -.245 * (1 - bounce) * amp
        base.hipsRotZ = sway * 0.16 * amp
        base.hipsX = sway * 0.06 * amp
        base.hipsRotY = sway * 0.2 * amp
        base.chestRotZ = -shoulder * 0.16 * amp
        base.chestRotY = -shoulder * 0.18 * amp
        base.chestScaleY = 1 + bounce * 0.04 * amp
        base.headRotX = -0.04 + bounce * 0.14 * amp
        base.headRotZ = -sway * 0.16 * amp
        base.headRotY = -sway * 0.14 * amp
        base.earL = 0.1 + bounce * 0.25 * amp
        base.earR = 0.1 + bounce * 0.25 * amp
        base.earX = -0.06 - bounce * 0.1 * amp
        base.tailY = -shoulder * 0.3 * amp
        base.tailZ = Math.cos(beat * Math.PI / 2) * 0.18 * amp
        base.tailX = -0.1
        // 交替举手
        base.armR = -0.3 - liftRight * 2.1 * amp
        base.armL = -0.3 - liftLeft * 2.1 * amp
        base.armRZ = 0.35 + liftRight * 0.4 * amp
        base.armLZ = -0.35 - liftLeft * 0.4 * amp
        base.elbowR = -0.5 - liftRight * 0.6 * amp
        base.elbowL = -0.5 - liftLeft * 0.6 * amp
        base.legR = -liftRight * .5 * amp - base.kneeR * .5
        base.legL = -liftLeft * .5 * amp - base.kneeL * .5
        base.lid = 0.2
        break
      }
    }
  }

  function update(dt: number, time: number, look: LookTarget) {
    const amp = reduced ? 0.25 : 1
    const t = time
    const base: Channels = { ...REST }

    age += dt
    if (walking && pose === 'idle' && work === 'idle') stride += dt * 6.6
    if (work === 'finished') celebration += dt
    attention(t, dt, look)
    poseTargets(pose === 'idle' || pose === 'sleep' ? t : age, amp, base, gaze)
    // 坐姿只覆盖下半身，保留持笛、摸头、进食和视线跟随。
    if (seated && (pose === 'idle' || pose === 'pet' || pose === 'eat' || pose === 'paw')) {
      const phase = t * 2.6 + .46 * Math.sin(t * .78)
      const swing = reduced ? 0 : .13 + .09 * Math.sin(t * .93)
      base.perch = 1
      base.rootRotY = .42
      base.hipsY = -.045
      base.hipsX *= .18
      base.hipsRotZ *= .2
      base.hipsRotY *= .25
      base.legL = base.legR = -1.48
      base.legLZ = .025
      base.legRZ = -.025
      base.kneeL = 1.48 + Math.sin(phase) * swing
      base.kneeR = 1.54 - Math.sin(phase - .42) * swing
      base.ankleL = .18 - Math.sin(phase - .55) * swing * .45
      base.ankleR = .2 + Math.sin(phase - .97) * swing * .45
    }
    // 快闭慢开，避免等间隔的机械眨眼。
    if (t >= blinkAt) {
      blinkEnd = t + .115
      blinkAt = t + 2.5 + Math.random() * 3.8
    }
    if (t < blinkEnd) base.lid = 1
    for (const key of CHANNELS) {
      let gap = cur[key] - base[key]
      if (key === 'rootRotY') gap -= Math.round(gap / TAU) * TAU
      if (key === 'lid') {
        cur.lid = damp(cur.lid, base.lid, gap < 0 ? 42 : 16, dt)
        continue
      }
      let omega = 19
      if (key.startsWith('tail')) omega = 9
      else if (key.startsWith('chest') || key.startsWith('elbow')) omega = 14
      else if (key.startsWith('head')) omega = 16
      else if (key.startsWith('ear')) omega = 26
      else if (key === 'rootRotY') omega = 13
      else if (key.startsWith('leg') || key.startsWith('knee') || key.startsWith('ankle')) omega = 27
      const decay = Math.exp(-omega * dt)
      const impulse = (velocity[key] + omega * gap) * dt
      cur[key] = base[key] + (gap + impulse) * decay
      velocity[key] = (velocity[key] - omega * impulse) * decay
    }

    // 应用骨架
    model.root.position.y = cur.rootY
    model.root.rotation.y = cur.rootRotY
    model.hips.position.set(cur.hipsX, RIG.hipY + cur.hipsY, 0)
    model.hips.rotation.set(cur.hipsRotX, cur.hipsRotY, cur.hipsRotZ)
    model.chest.rotation.set(cur.chestRotX, cur.chestRotY, cur.chestRotZ)
    model.chest.scale.set(1 + (1 - cur.chestScaleY) * 0.5, cur.chestScaleY, 1 + (1 - cur.chestScaleY) * 0.5)
    model.head.position.y = RIG.headY + cur.headY
    model.head.rotation.set(cur.headRotX, cur.headRotY, cur.headRotZ)
    model.ears[0].rotation.set(cur.earX, gaze.x * .32, .23 + cur.earL)
    model.ears[1].rotation.set(cur.earX, gaze.x * .32, -.23 - cur.earR)
    model.arms[0].rotation.set(cur.armL, 0, cur.armLZ)
    model.arms[1].rotation.set(cur.armR, 0, cur.armRZ)
    model.forearms[0].rotation.set(cur.elbowL, 0, 0)
    model.forearms[1].rotation.set(cur.elbowR, 0, 0)
    model.legs[0].rotation.set(cur.legL, 0, cur.legLZ)
    model.legs[1].rotation.set(cur.legR, 0, cur.legRZ)
    model.knees[0].rotation.x = cur.kneeL
    model.knees[1].rotation.x = cur.kneeR
    model.ankles[0].rotation.x = cur.ankleL
    model.ankles[1].rotation.x = cur.ankleR
    model.tail.rotation.set(cur.tailX, cur.tailY, cur.tailZ)
    tipCurl = damp(tipCurl, Math.min(1, Math.max(0, 0.45 + cur.tailY + 1.7 * cur.tailZ)), 3.2, dt)
    model.flexTail(tipCurl)
    model.face(cur.lid, gaze.x, gaze.y)
    // 银发滞后于转头，耳坠受重力回正，避免与头部一起僵硬旋转。
    hairLag = damp(hairLag, cur.headRotY + cur.chestRotY, 4, dt)
    const drag = hairLag - cur.headRotY - cur.chestRotY
    model.mane.rotation.set(-.37 * cur.headRotX, drag, -.52 * cur.headRotZ + cur.tailZ * .4)
    for (const drop of model.drops) drop.rotation.z = -.84 * cur.headRotZ + drag * .6
    model.dress(cur.hold, cur.legL - cur.legR, Math.max(cur.perch, -cur.hipsY / .6), (cur.chestScaleY - 1) * 50)

    model.shadow.scale.set(cur.shadowScale, cur.shadowScale * 1.15, 1)
    const shadowFade = 1 - Math.min(cur.rootY * 1.1, 0.45)
    model.shadow.material.opacity = shadowFade * (1 - cur.perch)

    // 道具
    const fish = model.props.fish
    fish.visible = pose === 'eat'
    if (fish.visible) {
      const chew = Math.sin(age * 13)
      fish.position.set(0, -.114 + chew * .008, .185 + chew * .012)
      fish.rotation.z = chew * 0.16
      fish.scale.setScalar(1 + chew * 0.05)
    }
    const toy = model.props.ball
    toy.visible = pose === 'ball'
    if (toy.visible) {
      toy.position.set(Math.sin(age * 2.6) * .5, .17 + Math.abs(Math.sin(age * 5.4)) * .5, .9)
      toy.rotation.set(t * 2.2, 0, -t * 7)
    }
    for (const [i, heart] of model.props.hearts.entries()) {
      const active = pose === 'pet'
      if (!active) {
        heart.visible = false
        continue
      }
      const p = (t * 1.05 + i * 0.33) % 1
      const fade = Math.sin(p * Math.PI)
      heart.visible = fade > 0.05
      heart.position.set((i - 1) * 0.26 + Math.sin(p * 6 + i) * 0.07, 1.55 + p * 0.5, 0.2)
      heart.scale.setScalar((0.3 + p * 0.45) * (0.6 + 0.4 * fade))
      heart.rotation.y = Math.sin(p * 4 + i) * 0.5
    }
  }

  return {
    setPose(next) {
      if (pose !== next) age = 0
      pose = next
    },
    setWork(next) {
      if (work !== next) celebration = 0
      work = next
    },
    setWalking(direction, sitting) { walking = direction; seated = sitting },
    setReducedMotion(value) { reduced = value },
    update
  }
}
