import { Group, Vector3, MathUtils } from 'three'
import type { VRM, VRMHumanBoneName } from '@pixiv/three-vrm'
import { DANCE_BPM, type Pose, type Work } from '../pose'
import { damp, type MotionFrame } from '../three/animations'
import { createProps, RIG } from '../three/fox-model'
import { createStudio } from '../three/studio'
import { createDisposer } from '../three/palette'
import { createArmIK } from './ik'

export function expressionTargets(frame: MotionFrame, pose: Pose, work: Work, hunger: number) {
  const idle = pose === 'idle' && work === 'idle'
  const startled = MathUtils.smoothstep(frame.speed, .45, 1.1)
  const sad = idle ? MathUtils.smoothstep(hunger, 65, 100) * .55 : 0
  return {
    happy: (pose === 'ball' || pose === 'paw' ? .45 : frame.smile) * (1 - startled) * (1 - sad),
    blink: MathUtils.clamp((frame.joints.lid - .2) / .8, 0, 1),
    aa: MathUtils.clamp(frame.mouth, 0, 1), sad,
    relaxed: pose === 'sleep' ? .32 : work === 'working' ? .14 : 0,
    surprised: Math.max(startled, work === 'approval' ? .46 : 0)
  }
}

/** 标准骨骼为 T 姿，内置骨架为垂臂姿。0.x 在场景根部已绕 Y 旋转 180°，局部 X/Z 也要反向。 */
export function createHumanoid(vrm: VRM, parent: Group) {
  const sign = vrm.meta.metaVersion === '0' ? -1 : 1
  const bone = (name: VRMHumanBoneName) => vrm.humanoid.getNormalizedBoneNode(name)!
  const hips = bone('hips'), head = bone('head'), chest = bone('chest') ?? bone('spine')
  const rest = hips.position.clone(), scale = rest.y / RIG.hipY
  const feet = [bone('leftFoot'), bone('rightFoot')]
  const point = new Vector3(), target = new Vector3(), outward = new Vector3()
  const floor = () => Math.min(...feet.map(foot => foot.getWorldPosition(point).y))
  const baseline = floor()
  const hands = (['right', 'left'] as const).map(side => ({
    fingers: (['Index', 'Middle', 'Ring', 'Little'] as const).map(digit =>
      (['Proximal', 'Intermediate', 'Distal'] as const).map(part => bone(`${side}${digit}${part}`))),
    upper: bone(`${side}UpperArm`), fore: bone(`${side}LowerArm`), hand: bone(`${side}Hand`),
    thigh: bone(`${side}UpperLeg`), knee: bone(`${side}LowerLeg`), ankle: bone(`${side}Foot`),
    reach: createArmIK(bone(`${side}UpperArm`), bone(`${side}LowerArm`), bone(`${side}Hand`))
  }))
  const resources = createDisposer(), propsRoot = new Group()
  parent.add(propsRoot)
  propsRoot.scale.setScalar(scale)
  const { fish, ball } = createProps(createStudio(resources), propsRoot, propsRoot)
  function clear() { fish.visible = ball.visible = false }
  function apply(f: MotionFrame, pose: Pose, time: number) {
    const c = f.joints
    hips.position.copy(rest).add(point.set(sign * c.hipsX, c.rootY + c.hipsY, 0).multiplyScalar(scale))
    hips.rotation.set(sign * c.hipsRotX, c.rootRotY + c.hipsRotY, sign * c.hipsRotZ, 'YXZ')
    chest.rotation.set(sign * c.chestRotX, c.chestRotY, sign * c.chestRotZ)
    head.rotation.set(sign * c.headRotX, c.headRotY, sign * c.headRotZ)
    for (const [i, arm] of hands.entries()) {
      const s = i ? 1 : -1
      arm.upper.rotation.set(sign * (i ? c.armR : c.armL), 0, sign * ((i ? c.armRZ : c.armLZ) - s * Math.PI / 2))
      arm.fore.rotation.y = s * (i ? c.elbowR : c.elbowL)
      const beat = time * DANCE_BPM / 60 * Math.PI - s * .8
      arm.hand.rotation.z = pose === 'dance' ? sign * s * .3 * Math.sin(beat) : 0
      for (const [j, finger] of arm.fingers.entries()) {
        const bend = pose === 'dance' ? .27 + .22 * Math.sin(beat - j * .32) :
          pose === 'eat' ? .52 * f.grip : pose === 'paw' || pose === 'ball' ? .03 : .19
        for (const joint of finger) if (joint) joint.rotation.z = -sign * s * bend
      }
      arm.thigh.rotation.set(sign * (i ? c.legR : c.legL), 0, sign * (i ? c.legRZ : c.legLZ))
      arm.knee.rotation.x = sign * (i ? c.kneeR : c.kneeL)
      arm.ankle.rotation.x = sign * (i ? c.ankleR : c.ankleL)
    }
    if (c.perch < .1 && c.hipsY > -.12) hips.position.y += baseline + c.rootY * scale - floor()
    propsRoot.rotation.y = c.rootRotY
    fish.visible = pose === 'eat' && f.portion > .001
    ball.visible = pose === 'ball' && f.grip > .001
    if (pose === 'eat') {
      head.localToWorld(point.set(0, -.045, sign * .114).multiplyScalar(scale))
      fish.position.set(0, .93, .3).lerp(propsRoot.worldToLocal(point), f.lift)
      fish.scale.setScalar(f.portion)
      fish.rotation.y = .4 * f.lift
    }
    const b = f.ball
    if (ball.visible) {
      ball.position.set(b.x, b.y, b.z)
      ball.scale.set(b.size, b.size * (1 - b.squash), b.size)
      ball.rotation.y = b.spin
    }
    for (const [i, arm] of hands.entries()) {
      const s = i ? 1 : -1
      outward.set(.65 * s, -1, -.48).applyQuaternion(propsRoot.quaternion)
      let weight = 0
      if (pose === 'eat') {
        propsRoot.localToWorld(target.copy(fish.position).add(point.set(s * .067, -.045, 0)))
        weight = f.grip
      } else if (ball.visible) {
        propsRoot.localToWorld(target.set(b.x, b.palmY, b.z))
        weight = f.grip * MathUtils.smoothstep(s * b.side, -.5, .65)
      } else if (f.restHands > 0) {
        if (i) arm.thigh.localToWorld(target.set(0, -.23, .09 * sign).multiplyScalar(scale))
        else head.localToWorld(target.set(-.078 * sign, -.04, .076 * sign).multiplyScalar(scale))
        weight = f.restHands
      } else if (i && f.groom > .001) {
        head.localToWorld(target.set(.1 * sign, .05 * f.groom, sign * (.1 - .09 * f.groom)).multiplyScalar(scale))
        weight = f.groom
      }
      arm.reach(target, outward, weight)
    }
  }
  function face(f: MotionFrame, pose: Pose, work: Work, hunger: number, dt: number, tracks: Set<string>) {
    const manager = vrm.expressionManager
    if (manager) for (const [name, value] of Object.entries(expressionTargets(f, pose, work, hunger))) {
      const track = manager.getExpressionTrackName(name)
      if (!track || tracks.has(track)) continue
      manager.setValue(name, damp(manager.getValue(name) ?? 0, value, name === 'blink' ? 52 : 14, dt))
    }
    if (vrm.lookAt && !tracks.has('VRMLookAtQuaternionProxy.quaternion')) {
      vrm.lookAt.yaw = f.gaze.x * 22
      vrm.lookAt.pitch = f.gaze.y * 15
    }
  }
  return { apply, face, clear, dispose() { propsRoot.removeFromParent(); resources.dispose() } }
}
