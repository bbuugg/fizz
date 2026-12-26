import { DANCE_BPM } from '../pose'

// 肩前举、侧举、屈肘（弧度）。左右臂复用，侧举在写入骨架时镜像。
type Arm = readonly [forward: number, open: number, bend: number]
const guard: Arm = [.35, .42, 1.48]
const low: Arm = [.12, .5, .25]
const wing: Arm = [.12, 1.53, .16]
const high: Arm = [.16, 2.47, .18]
const punch: Arm = [1.48, .19, .1]
const reach: Arm = [2.65, .28, .18]
const pull: Arm = [-.32, .78, 1.24]
const sweep: Arm = [1.18, -.32, .56]

// 正移重心到右脚，腾出左脚。把提膝、踢出、收腿分开，避免伸直的腿扫过地面。
type Step = readonly [shift: number, turn: number, dip: number, left: Arm, right: Arm,
  lift?: number, fold?: number, side?: number, lean?: number]
const steps: readonly Step[] = [
  // 1–8：开步、左右斜上打点、双拳前冲、下压蓄力。
  [0, 0, .54, guard, guard], [1, -.5, .12, high, pull, .33, .44, .29],
  [.18, .1, .46, guard, guard], [-1, .5, .12, pull, high, .33, .44, .29],
  [.45, -.75, .32, punch, pull], [-.45, .75, .32, pull, punch],
  [0, 0, .13, high, high], [0, 0, .85, pull, pull, 0, 0, 0, .27],
  // 9–16：提膝、弹踢、回收落步，反向再来一次。
  [1, .62, .16, pull, punch, 1.05, 1.29], [1, .35, .12, wing, high, .88, .19, .18, -.16],
  [.8, -.23, .26, guard, sweep, .74, 1.1], [0, -.38, .52, low, pull],
  [-1, -.62, .16, punch, pull, 1.05, 1.29], [-1, -.35, .12, high, wing, .88, .19, .18, -.16],
  [-.8, .23, .26, sweep, guard, .74, 1.1], [0, .38, .52, pull, low],
  // 17–24：低位扫袖、挺胸起浪、收臂旋转、展开定点。
  [.78, -.86, .71, sweep, wing, 0, 0, 0, .26], [0, 0, .84, low, low, 0, 0, 0, .32],
  [-.78, .86, .48, wing, sweep, 0, 0, 0, .08], [0, 0, .08, reach, reach, 0, 0, 0, -.16],
  [.52, -.66, .48, wing, punch], [.7, 0, .16, guard, guard, .54, 1.02],
  [.6, 0, .13, guard, guard, .48, .94], [0, 0, .53, wing, wing],
  // 25–32：左右后勾腿、头顶交替挥手、蹲跳、落地缓冲、定格。
  [1, -.55, .18, reach, wing, .17, 1.18, .24], [-1, .55, .18, wing, reach, .17, 1.18, .24],
  [.84, -.42, .24, high, guard, .58, .8], [-.84, .42, .24, guard, high, .58, .8],
  [0, 0, .9, pull, pull, 0, 0, 0, .29], [0, 0, .11, high, high],
  [0, 0, .76, low, low, 0, 0, 0, .2], [.88, -.46, .13, high, guard, .33, .53, .32]
]

export function danceFrame(seconds: number, reduced: boolean) {
  const beat = seconds * DANCE_BPM / 60
  const index = Math.min(steps.length - 1, Math.floor(beat))
  const [shift, turn, dip, left, right, lift = 0, fold = 0, side = 0, lean = 0] = steps[index]!
  const phase = beat - index
  // 重拍短促下沉，末拍保持造型。关节自身的阻尼负责相邻姿势之间的过渡。
  const hit = index === steps.length - 1 ? 0 : Math.max(0, 1 - phase * 2.4) ** 2
  const bend = dip + .16 * hit
  const pivot = Math.max(0, Math.min(1, (beat - 20.35) / 2.45))
  const spin = reduced ? 0 : Math.PI * (1 - Math.cos(Math.PI * pivot))
  // 先让腿伸展开，腾空后在下一拍压膝缓冲。
  const jump = reduced ? 0 : .108 * Math.max(0, 1 - ((beat - 29.49) / .49) ** 2)
  const amp = reduced ? .22 : 1
  const kneeL = amp * (shift > 0 && lift ? fold : bend)
  const kneeR = amp * (shift < 0 && lift ? fold : bend)
  const legL = shift > 0 && lift ? -lift * amp : -.51 * kneeL
  const legR = shift < 0 && lift ? -lift * amp : -.51 * kneeR
  return {
    rootY: jump, rootRotY: spin + .54 * turn * amp,
    hipsX: .061 * shift * amp, hipsY: -.076 * bend ** 2 * amp,
    hipsRotY: -.18 * turn * amp, hipsRotZ: .065 * shift * amp,
    kneeL, kneeR, legL, legR,
    legLZ: -.065 - (.08 * shift + (shift > 0 ? side : 0)) * amp,
    legRZ: .065 + (-.08 * shift + (shift < 0 ? side : 0)) * amp,
    ankleL: shift > 0 && lift ? .24 * amp : -legL - kneeL,
    ankleR: shift < 0 && lift ? .24 * amp : -legR - kneeR,
    chestRotX: (lean + .09 * hit) * amp, chestRotY: .36 * turn * amp, chestRotZ: -.21 * shift * amp,
    headRotX: (.1 * hit - .55 * lean - .06) * amp, headRotY: -.47 * turn * amp, headRotZ: .09 * shift * amp,
    armL: -left[0] * amp, armLZ: -left[1] * amp, elbowL: -left[2] * amp,
    armR: -right[0] * amp, armRZ: right[1] * amp, elbowR: -right[2] * amp,
    earL: (.06 + .19 * hit) * amp, earR: (.06 + .19 * hit) * amp, earX: -.16 * bend * amp,
    tailY: (-.58 * shift - .32 * turn + .46 * Math.sin(Math.PI * pivot)) * amp,
    tailZ: (.21 * turn - .18 * bend) * amp, tailX: -.16 * hit * amp,
    shadowScale: 1 - jump * 2, lid: .12 + .12 * hit
  }
}
