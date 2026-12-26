import { DANCE_BPM, poseTimes, type Pose, type WalkDirection, type Work } from '../pose'
import { Quaternion, Vector3 } from 'three'
import { danceFrame } from './dance'
import { createReach } from './reach'
import { RIG, type FoxModel } from './fox-model'

export interface LookTarget {
  x: number
  y: number
  motion?: { current: { wind: number; fall: number; impact: number; at: number; stride?: number } }
}

export interface Animator {
  setPose(pose: Pose): void
  setWork(work: Work): void
  setWalking(direction: WalkDirection, seated: boolean): void
  setReducedMotion(reduced: boolean): void
  update(dt: number, time: number, look: LookTarget): void
}

const TAU = Math.PI * 2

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

export type MotionFrame = {
  joints: Readonly<Channels>; gaze: { x: number; y: number }; mouth: number; smile: number
  grip: number; lift: number; portion: number; restHands: number; groom: number
  ball: ReturnType<typeof basketball>; speed: number
}

// 换手发生在球落地时；起跳抛球后沿抛物线回到手边。
export function basketball(beats: number, grip: number, shot: number) {
  const fall = (2 * Math.abs(beats - Math.round(beats))) ** 2
  const side = 1 - 2 * rise(beats, 1, 2) + 2 * rise(beats, 2, 3)
  const size = rise(grip, .45, 1), squash = .085 * rise(fall, .75, 1)
  const radius = .132 * size * (1 - squash)
  const arc = 4 * shot * (1 - shot)
  const top = .91 - .035 * Math.sin(beats * Math.PI / 3)
  return { side, size, squash, x: .395 * side - .21 * arc, y: top + (radius - top) * fall + .86 * arc,
    z: .215 + .17 * (1 - side * side), spin: -.32 + beats * 2.4 + shot * 6.28,
    palmY: top + radius + .02 - .18 * Math.tanh(fall * 4.3) + .46 * Math.sin(Math.PI * shot) }
}

/** 同一套节奏与阻尼，输出到内置骨架或 VRM 标准骨架。 */
export function createAnimator(target: FoxModel | ((frame: MotionFrame) => void)): Animator {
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
  const reach = typeof target === 'function' ? null : createReach(target)
  const palm = new Vector3(), lip = new Vector3()
  const sole = new Vector3(), gravity = new Vector3(), headFrame = new Quaternion()
  function groundFeet(model: FoxModel) {
    // 用脚跟、前掌和趾端找支撑脚。只修正髋高，保留主动跳跃和坐在边缘时的悬腿。
    const weight = (1 - cur.perch) * (1 - rise(-cur.hipsY, .09, .34))
    if (weight < .001) return
    let floor = Infinity
    for (const ankle of model.ankles) {
      ankle.updateWorldMatrix(true, false)
      for (const z of [-.006, .081, .13]) {
        sole.set(0, -.059, z).applyMatrix4(ankle.matrixWorld)
        floor = Math.min(floor, sole.y)
      }
    }
    model.hips.position.y += Math.max(-.09, Math.min(.09, cur.rootY - floor)) * weight
  }
  let doze = 0, restHands = 0
  let grip = 0, lift = 0, bite = 0, chew = 0, portion = 0
  let dribbles = 0, fall = 0, shot = 0, groom = 0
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
        const p = age * 1000 / poseTimes.eat
        grip = rise(p, 0, .15) * (1 - rise(p, .81, 1))
        lift = rise(p, .12, .31) - .52 * rise(p, .36, .46)
          + .52 * rise(p, .51, .64) - rise(p, .71, .89)
        bite = rise(p, .26, .31) - rise(p, .32, .37) + rise(p, .59, .64) - rise(p, .65, .71)
        portion = rise(p, .1, .17) - .35 * rise(p, .32, .37) - .65 * rise(p, .65, .71)
        const since = p < .64 ? p - .32 : p - .65
        chew = since > 0 && since < .24 ? Math.sin(since * Math.PI / .08) ** 2 * (1 - since / .24) : 0
        base.rootRotY = .22
        base.headRotX = .1 + .15 * grip + (.08 * bite - .065 * chew) * amp
        base.headRotZ = -.09 + .12 * lift * amp
        base.lid = .2 + .68 * bite + .45 * chew + .43 * (rise(p,.7,.78) - rise(p,.84,.97))
        base.earL = base.earR = -.09 * bite
        base.chestRotX = .07 * lift * amp
        base.tailY = Math.sin(t * 4.2) * .21 * amp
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
        const p = age * 1000 / poseTimes.ball
        grip = rise(p, 0, .09) * (1 - rise(p, .92, 1))
        dribbles = reduced ? 0 : Math.max(0, Math.min(3, (p - .1) * 3 / .54))
        shot = reduced ? 0 : Math.max(0, Math.min(1, (p - .65) / .26))
        const jump = Math.sin(Math.PI * shot)
        base.rootY = .09 * jump
        base.hipsX = -.054 * Math.sin(Math.PI * dribbles / 3) * amp
        base.chestRotY = .28 * Math.sin(dribbles * Math.PI * .66) * amp
        // 每次触地反转速度，回到手心时速度为零。
        fall = (2 * Math.abs(dribbles - Math.round(dribbles))) ** 2
        const bend = (.21 + .34 * Math.sin(Math.PI * dribbles + .5) ** 2) * grip * amp
        base.kneeL = bend * .8
        base.kneeR = bend
        base.legL = base.ankleL = -.4 * bend
        base.legR = base.ankleR = -.5 * bend
        base.hipsY = -.07 * bend * bend
        base.rootRotY = -.16
        base.chestRotX = .21 * bend
        base.chestRotZ = -.09 * grip * amp
        base.armLZ = -.23 - .56 * bend
        base.elbowL = -.43
        base.headRotX = .17 + .24 * fall * amp - .46 * jump
        base.headRotY = .31 * grip * basketball(dribbles, grip, shot).side
        base.headRotZ = -.06 * grip
        base.tailY = -.3 * Math.sin(dribbles * Math.PI - .4) * amp
        base.earX = -.1 - bend * .15
        base.lid = 0.15
        break
      }
      case 'sleep':
        break
      case 'wake': {
        const s = rise(age, .54, 1.02) * (1 - rise(age, 1.19, poseTimes.wake / 1000))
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
      case 'dance':
        Object.assign(base, danceFrame(t, reduced))
        break
    }
  }

  function update(dt: number, time: number, look: LookTarget) {
    const amp = reduced ? 0.25 : 1
    const t = time
    const base: Channels = { ...REST }

    age += dt
    if (walking && pose === 'idle' && work === 'idle') stride = look.motion?.current.stride ?? stride + dt * 6.6
    if (work === 'finished') celebration += dt
    attention(t, dt, look)
    poseTargets(pose === 'idle' || pose === 'sleep' ? t : age, amp, base, gaze)
    const force = look.motion?.current
    const fade = force && !reduced ? Math.exp(-Math.max(0, performance.now() - force.at) / 125) : 0
    const wind = (force?.wind ?? 0) * fade
    const vertical = (force?.fall ?? 0) * fade
    const bend = (force?.impact ?? 0) * fade
    base.tailY -= wind * .55
    base.headRotZ += wind * .15
    if (pose === 'idle' && !seated) {
      base.hipsY -= .105 * bend
      base.legL -= .48 * bend
      base.legR -= .48 * bend
      base.kneeL += .96 * bend
      base.kneeR += .96 * bend
      base.ankleL -= .48 * bend
      base.ankleR -= .48 * bend
    }
    const ball = basketball(dribbles, grip, shot)
    const comb = !reduced && pose === 'idle' && work === 'idle' && !walking ? age % 23 : 0
    groom = damp(groom, rise(comb, 12, 12.7) - rise(comb, 13.35, 14.1), 10, dt)
    base.hold *= 1 - groom
    base.headRotZ += groom * .18
    if (pose === 'ball' || pose === 'eat') {
      const playing = pose === 'ball'
      gaze.x += ((playing ? ball.x * 1.9 : 0) - gaze.x) * grip
      gaze.y += ((playing ? 1.1 - ball.y * .8 : .8 - .38 * lift) - gaze.y) * grip
    }
    // 入睡先屈膝落座，再托腮闭眼；唤醒按相反顺序松手、起身，最后伸懒腰。
    doze = Math.max(0, Math.min(1, doze + dt * (pose === 'sleep' ? .8 : -1.75)))
    restHands = rise(doze, .34, .75)
    if (doze > 0) {
      const sit = rise(doze, 0, .6), lean = rise(doze, .48, .96)
      const breath = amp * Math.sin(t * 1.46 + .14 * Math.sin(t * .67))
      const bend = Math.sin(Math.PI * sit)
      base.rootRotY = .2 + .53 * sit
      base.hipsY = -.598 * sit
      base.legL = -1.83 * sit - .3 * bend
      base.legR = -1.74 * sit - .3 * bend
      base.kneeL = .7 * sit + 1.04 * bend
      base.kneeR = .53 * sit + 1.04 * bend
      base.ankleL = .66 * sit - .44 * bend
      base.ankleR = .78 * sit - .44 * bend
      base.legLZ = .036 * sit
      base.legRZ = -.035 * sit
      base.chestRotY = -.32 * sit
      base.chestRotX = .16 * bend + (.13 + .009 * breath) * lean
      base.chestRotZ = .12 * lean
      base.chestScaleY = 1 + .014 * breath * lean
      base.headY = -.023 * lean
      base.headRotZ = (.34 - .012 * breath) * lean
      base.headRotY = -.19 * lean
      base.headRotX = (.145 + .014 * breath) * lean
      base.lid = .2 + .8 * rise(doze, .52, .88)
      base.earL = .33 * lean
      base.earR = .23 * lean
      base.earX = .29 * lean
      base.tailX = .27 * sit
      base.tailY = (.92 + .028 * breath) * sit
      base.tailZ = .08 * sit
      base.shadowScale = 1 + .2 * sit
    }
    // 坐姿只覆盖下半身，保留持笛、摸头、进食和视线跟随。
    if (seated && (pose === 'idle' || pose === 'pet' || pose === 'eat' || pose === 'paw' || pose === 'sleep' || pose === 'wake')) {
      const phase = t * 2.6 + .46 * Math.sin(t * .78)
      const swing = reduced ? 0 : (.13 + .09 * Math.sin(t * .93)) * (1 - doze)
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

    const smile = pose === 'dance' ? .85 : pose === 'pet' ? rise(age, 0, .22) * (1 - rise(age, 1.45, 1.86)) :
      pose === 'eat' ? rise(age, 2.12, 2.55) * (1 - rise(age, 2.78, 3.2)) : work === 'finished' ? .8 : .12
    const mouth = pose === 'eat' ? bite + .32 * chew : pose === 'wake' ? .65 * (rise(age, .44, .91) - rise(age, 1.04, 1.5)) : 0
    if (typeof target === 'function') {
      target({ joints: cur, gaze, smile, mouth, restHands, groom, grip, lift, portion, ball, speed: Math.hypot(wind, vertical) })
      return
    }
    const model = target
    if (!reach) return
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
    groundFeet(model)
    model.tail.rotation.set(cur.tailX, cur.tailY, cur.tailZ)
    tipCurl = damp(tipCurl, Math.min(1, Math.max(0, 0.45 + cur.tailY + 1.7 * cur.tailZ)), 3.2, dt)
    model.flexTail(tipCurl)
    model.face(cur.lid, gaze.x, gaze.y, mouth, smile)
    // 银发滞后于转头，耳坠受重力回正，避免与头部一起僵硬旋转。
    hairLag = damp(hairLag, cur.headRotY + cur.chestRotY, 4, dt)
    const drag = hairLag - cur.headRotY - cur.chestRotY
    // 根部跟头，转身的拖曳主要交给发面的弹簧，避免整片后发一起摆。
    model.mane.rotation.set(-.16 * cur.headRotX, .13 * drag, -.17 * cur.headRotZ)
    const turn = velocity.rootRotY + velocity.chestRotY + velocity.headRotY
    const impulse = Math.tanh(-wind + .21 * turn - 1.65 * velocity.hipsX - .31 * velocity.headRotZ)
    model.flowHair(t, dt, impulse * amp, reduced ? 0 : pose === 'sleep' ? .16 : .92)
    model.head.getWorldQuaternion(headFrame)
    gravity.set(0, -1, 0).applyQuaternion(headFrame.invert())
    for (const drop of model.drops) {
      drop.rotation.z = damp(drop.rotation.z, Math.atan2(gravity.x, -gravity.y) + drag * .35, 16, dt)
      drop.rotation.x = damp(drop.rotation.x, -Math.asin(gravity.z), 16, dt)
    }
    model.dress(cur.hold, (cur.chestScaleY - 1) * 50)
    model.skirt(dt, (velocity.rootRotY + velocity.hipsRotY) * amp,
      (velocity.hipsX + wind + .24 * velocity.hipsRotZ) * amp, (velocity.rootY + velocity.hipsY - vertical) * amp)

    model.shadow.scale.set(cur.shadowScale, cur.shadowScale * 1.15, 1)
    const shadowFade = 1 - Math.min(cur.rootY * 1.1, 0.45)
    model.shadow.material.opacity = shadowFade * (1 - cur.perch)

    if (groom > .001) {
      model.head.updateMatrix()
      palm.set(.136, .032 + .038 * groom, .083 - .074 * groom).applyMatrix4(model.head.matrix)
      reach(1, palm, groom)
    }
    if (restHands > 0) {
      // 以脸颊和大腿为锚点，呼吸、歪头及坐在边缘时仍保持接触。
      model.head.updateMatrix()
      palm.set(-.093, -.058, .109).applyMatrix4(model.head.matrix)
      reach(0, palm, restHands)
      const thigh = model.legs[1]
      palm.set(-.025, -.246, .105).applyQuaternion(thigh.quaternion).add(thigh.position)
      model.chest.worldToLocal(model.hips.localToWorld(palm))
      reach(1, palm, restHands)
    }
    // 道具
    const fish = model.props.fish
    fish.visible = pose === 'eat' && portion > .001
    if (pose === 'eat') {
      // 嘴的位置使用已缓动的头部矩阵，坐姿和歪头时也能咬到鱼。
      model.head.updateMatrix()
      lip.set(0, -.072, .16).applyMatrix4(model.head.matrix)
      lip.x -= .057 * portion
      lip.z += .03 * portion
      fish.position.set(0, .125, .245).lerp(lip, lift)
      fish.rotation.set(0, .46 * lift, .12 * lift)
      fish.scale.setScalar(portion)
      for (let i = 0; i < 2; i++) {
        palm.copy(fish.position)
        palm.x += (i ? 1 : -1) * (.042 + .025 * portion)
        palm.y -= .037 + .014 * i
        reach(i, palm, grip)
      }
    }
    const toy = model.props.ball
    toy.visible = pose === 'ball' && grip > .001
    if (toy.visible) {
      const { size, squash, x, y, z, spin, palmY, side } = ball
      toy.position.set(x, y, z)
      toy.scale.set(size * (1 + squash / 2), size * (1 - squash), size)
      toy.rotation.set(0, spin, 0)
      palm.set(x, palmY, z)
      model.chest.worldToLocal(model.root.localToWorld(palm))
      reach(1, palm, grip * rise(side, -.5, .65))
      reach(0, palm, grip * rise(-side, -.5, .65))
    }
    // 持笛与道具 IK 确定手臂朝向后，才能求衣袖局部重力。
    model.gesture(dt, age * DANCE_BPM / 60 * Math.PI, pose === 'dance' ? amp : 0,
      Math.max(cur.hold, pose === 'eat' ? grip : 0), pose === 'paw' || pose === 'ball' || pose === 'wake' ? 1 : 0)
    model.sleeves(dt)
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
      age = 0
      grip = lift = bite = chew = portion = dribbles = fall = shot = 0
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
