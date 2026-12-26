/** 用纯内存的最小骨架验证真实 VRM 加载链路；不依赖 WebGL、网络或第三方角色资源。 */
import { describe, expect, it } from 'vitest'
import { Group, Vector3 } from 'three'
import { VRMUtils, type VRM } from '@pixiv/three-vrm'
import { createPlayer, localLoader, loadMotions } from './player'
import { createArmIK } from './ik'
import { basketball } from '../three/animations'

function skeleton(legacy: boolean) {
  const nodes: { name: string; translation: number[]; children: number[] }[] = []
  function joint(name: string, parent: number, x: number, y: number) {
    nodes[parent]?.children.push(nodes.length)
    return nodes.push({ name, translation: [legacy ? -x : x, y, 0], children: [] }) - 1
  }
  joint('hips', -1, 0, 1)
  joint('spine', 0, 0, .25)
  joint('head', 1, 0, .35)
  for (const side of ['left', 'right']) {
    const d = side === 'left' ? 1 : -1
    const arm = joint(side + 'UpperArm', 1, d * .18, .25)
    joint(side + 'LowerArm', arm, d * .28, 0)
    joint(side + 'Hand', arm + 1, d * .24, 0)
    const leg = joint(side + 'UpperLeg', 0, d * .1, 0)
    joint(side + 'LowerLeg', leg, 0, -.45)
    joint(side + 'Foot', leg + 1, 0, -.45)
  }
  const humanBones = nodes.map(({ name }, node) => ({ bone: name, node }))
  joint('strand', 2, .1, .12)
  joint('tip', 15, 0, -.2)
  const extensions = legacy ? { VRM: { specVersion: '0.0', meta: { title: 'test' }, humanoid: { humanBones } } } : {
    VRMC_vrm: { specVersion: '1.0', meta: { name: 'test', authors: ['test'], licenseUrl: 'https://vrm.dev/licenses/1.0/' },
      humanoid: { humanBones: Object.fromEntries(humanBones.map(({ bone, node }) => [bone, { node }])) },
      expressions: { preset: { happy: {}, blink: {}, aa: {}, surprised: {} } } },
    VRMC_springBone: { specVersion: '1.0', springs: [{ joints: [{ node: 15 }, { node: 16 }] }] }
  }
  return JSON.stringify({ asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes, extensions, extensionsUsed: Object.keys(extensions) })
}

// 1 秒内将源骨架髋部从 2m 移到 2.4m，目标骨架髋高仅为一半。
function motion() {
  const bytes = new Float32Array([0, 1, 0, 2, 0, 0, 2.4, 0])
  const json = JSON.stringify({ asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name: 'source', translation: [0, 2, 0] }],
    extensionsUsed: ['VRMC_vrm_animation'], extensions: { VRMC_vrm_animation: { specVersion: '1.0', humanoid: { humanBones: { hips: { node: 0 } } } } },
    buffers: [{ byteLength: 32 }], bufferViews: [{ buffer: 0, byteLength: 8 }, { buffer: 0, byteOffset: 8, byteLength: 24 }],
    accessors: [{ bufferView: 0, type: 'SCALAR', componentType: 5126, count: 2 }, { bufferView: 1, type: 'VEC3', componentType: 5126, count: 2 }],
    animations: [{ samplers: [{ input: 0, output: 1 }], channels: [{ sampler: 0, target: { node: 0, path: 'translation' } }] }] })
  const text = json.padEnd(Math.ceil(json.length / 4) * 4)
  return new Blob([new Uint32Array([0x46546c67, 2, 60 + text.length, text.length, 0x4e4f534a]), text, new Uint32Array([32, 0x004e4942]), bytes])
}

describe('小麦 VRM', () => {
  it.each([false, true])('无内嵌动画也能放下双臂，切换 VRMA 时按髋高缩放，旧版=%s', async legacy => {
    const loader = localLoader()
    const gltf = await loader.parseAsync(skeleton(legacy), '')
    const vrm: VRM = gltf.userData.vrm
    expect(vrm.meta.metaVersion).toBe(legacy ? '0' : '1')
    VRMUtils.rotateVRM0(vrm)
    const parent = new Group().add(vrm.scene)
    const motions = await loadMotions(loader, vrm, new Map([['dance', motion()]]), () => false)
    const player = createPlayer(parent, vrm.scene, vrm, [], motions)
    const state = { name: 'pet', turn: 1, pose: 'pet', stage: 'loop', outfit: 'mint', seated: false, walking: '', work: 'idle', hunger: 0, look: { current: { x: .4, y: 0 } } } as const
    for (let i = 0; i < 20; i++) player.update(state, .025, false)
    expect(vrm.humanoid.getRawBoneNode('leftHand')!.getWorldPosition(new Vector3()).y).toBeLessThan(1.2)
    if (!legacy) {
      expect(vrm.expressionManager?.getValue('happy')).toBeGreaterThan(.9)
      expect(vrm.springBoneManager?.joints.size).toBeGreaterThan(0)
    }
    for (let i = 0; i < 20; i++) player.update({ ...state, turn: 2, name: 'dance', pose: 'dance' }, .025, false)
    expect(vrm.humanoid.getRawBoneNode('hips')!.position.y).toBeCloseTo(1.1)
    for (let i = 0; i < 60; i++) player.update({ ...state, turn: 3, name: 'sleep', pose: 'sleep' }, .025, false)
    expect(vrm.humanoid.getRawBoneNode('hips')!.position.y).toBeLessThan(.3)
    player.dispose()
  })
  it('不同长度的上臂和前臂能到达目标，超出范围不拉长', () => {
    const root = new Group(), upper = new Group(), lower = new Group(), hand = new Group()
    root.add(upper); upper.add(lower); lower.add(hand)
    root.rotation.y = .7
    lower.position.x = .3; hand.position.x = .2
    const reach = createArmIK(upper, lower, hand)
    const goal = new Vector3(.18, .16, .2), pole = new Vector3(0, -1, 0)
    reach(goal, pole, 1)
    expect(hand.getWorldPosition(new Vector3()).distanceTo(goal)).toBeCloseTo(0)
    reach(goal.multiplyScalar(10), pole, 1)
    expect(hand.getWorldPosition(new Vector3()).length()).toBeCloseTo(.5)
  })
  it('跨手时球贴地，抛球在最高点脱手', () => {
    const cross = basketball(1.5, 1, 0)
    expect(cross.x).toBeCloseTo(0)
    expect(cross.y).toBeCloseTo(.132 * (1 - cross.squash))
    const shot = basketball(3, 1, .5)
    expect(shot.y).toBeGreaterThan(shot.palmY)
  })
})
