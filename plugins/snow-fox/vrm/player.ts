import { AnimationMixer, Group, LoadingManager, LoopOnce, type AnimationClip } from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { VRMLoaderPlugin, VRMUtils, type VRM } from '@pixiv/three-vrm'
import { createVRMAnimationClip, VRMAnimationLoaderPlugin, type VRMAnimation } from '@pixiv/three-vrm-animation'
import { createAnimator, type MotionFrame } from '../three/animations'
import type { FoxSceneProps } from '../three/FoxScene'
import { createHumanoid } from './humanoid'

type State = FoxSceneProps & { name: string; stage: string; hunger: number }

// 本地文件必须自包含，模型和动作共用同一个资源限制。
export function localLoader() {
  const manager = new LoadingManager()
  manager.setURLModifier(url => {
    if (/^(blob:|data:)/.test(url)) return url
    throw new Error('External resource')
  })
  return new GLTFLoader(manager).register(parser => new VRMLoaderPlugin(parser))
    .register(parser => new VRMAnimationLoaderPlugin(parser))
}

export async function loadMotions(loader: GLTFLoader, vrm: VRM, motions: Map<string, Blob>, cancelled: () => boolean) {
  const clips = new Map<string, AnimationClip>()
  for (const [name, file] of motions) {
    const data = await file.arrayBuffer()
    if (cancelled()) break
    const gltf = await loader.parseAsync(data, '')
    try {
      if (cancelled()) break
      const animation: VRMAnimation | undefined = gltf.userData.vrmAnimations?.[0]
      if (!animation) throw new Error('Invalid VRMA')
      const clip = createVRMAnimationClip(animation, vrm)
      if (!clip.tracks.length || clip.tracks.some(t => !t.values.every(Number.isFinite))) throw new Error('Invalid motion')
      clips.set(name, clip)
    } finally { VRMUtils.deepDispose(gltf.scene) }
  }
  return clips
}

/** VRMA 和内置动作写标准骨骼，模型自带动画写原始骨骼。每帧只能有一个骨骼写入方。 */
export function createPlayer(parent: Group, model: Group, vrm: VRM | undefined, embedded: AnimationClip[], motions: Map<string, AnimationClip>) {
  const mixer = new AnimationMixer(model)
  const clips = new Map(embedded.map(c => [c.name.toLowerCase(), c]))
  const driver = vrm && createHumanoid(vrm, parent)
  const bones = vrm ? Object.values(vrm.humanoid.normalizedHumanBones).map(({ node }) => ({ node, q: node.quaternion.clone(), p: node.position.clone() })) : []
  let frame: MotionFrame
  const animator = createAnimator(next => { frame = next })
  let current: AnimationClip | undefined, turn: number | undefined, time = 0, age = 0, blend = 1
  let tracks = new Set<string>()
  function update(state: State, dt: number, reduced: boolean) {
    const { name, stage, pose, work, look, walking, seated, hunger } = state
    const key = `${name}-${stage}`
    const motion = motions.get(key) ?? motions.get(name)
    const clip = motion ?? clips.get(key) ?? clips.get(name) ?? (!vrm ? clips.get('idle') ?? embedded[0] : undefined)
    if (turn !== state.turn || current !== clip) {
      const first = turn === undefined
      if (turn !== state.turn) { animator.setPose(pose); age = 0 }
      for (const { node, p, q } of bones) { p.copy(node.position); q.copy(node.quaternion) }
      blend = first || reduced ? 1 : 0
      turn = state.turn
      // 普通 GLB 前后两段都写同一套原骨架，可直接交叉淡化。
      if (!vrm && !reduced && current && clip && current !== clip) mixer.clipAction(current).fadeOut(.2)
      else mixer.stopAllAction()
      current = clip
      driver?.clear()
      if (vrm) {
        vrm.humanoid.autoUpdateHumanBones = !clip || !!motion
        vrm.humanoid.resetNormalizedPose()
        vrm.humanoid.resetRawPose()
        vrm.expressionManager?.resetValues()
        vrm.lookAt?.reset()
        if (motion) for (const { node, p, q } of bones) { node.position.copy(p); node.quaternion.copy(q) }
      }
      tracks = new Set(clip?.tracks.map(track => track.name))
      if (clip) {
        const action = mixer.clipAction(clip).reset()
        if (stage !== 'loop' && (motions.get(key) === clip || clips.get(key) === clip)) {
          action.setLoop(LoopOnce, 1)
          action.clampWhenFinished = true
        }
        if (!first && !reduced) action.fadeIn(.2)
        action.play()
      }
    }
    mixer.update(reduced ? 0 : dt)
    if (!driver || !vrm) return
    age += dt
    time += dt
    animator.setWork(work)
    animator.setWalking(walking, seated)
    animator.setReducedMotion(reduced)
    animator.update(dt, time, look.current)
    if (!clip) {
      driver.apply(frame, pose, reduced ? 0 : age)
      blend = Math.min(1, blend + dt * 5)
      if (blend < 1) for (const { node, p, q } of bones) {
        node.position.lerp(p, 1 - blend)
        node.quaternion.slerp(q, 1 - blend)
      }
    }
    driver.face(frame, pose, work, hunger, dt, tracks)
    // three-vrm 的更新顺序：人形、视线、表情、约束、弹簧骨与 MToon 材质。
    if (reduced) vrm.springBoneManager?.reset()
    vrm.update(reduced ? 0 : dt)
  }
  return { update, dispose() { mixer.stopAllAction(); mixer.uncacheRoot(model); driver?.dispose() } }
}
