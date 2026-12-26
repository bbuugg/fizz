/** 防止立体鱼退化成平面、转身被压扁或新增鱼种缺少网格；不创建 WebGL 上下文。 */
import { describe, expect, it } from 'vitest'
import { Scene, Color, InstancedMesh } from 'three'
import { fishGeometry } from './fish-model'
import { pose } from './fish-layer'
import { createReefObjects } from './reef-objects'
import { syncSchool } from './school'
import { applyAction, initial, species } from './tank'

describe('立体鱼缸', () => {
  it.each(species.map(([name], kind) => ({ name, kind })))('$name 的身体有厚度、两侧有眼睛且法线有效', ({ kind }) => {
    const mesh = fishGeometry(kind)
    const p = mesh.getAttribute('position'), part = mesh.getAttribute('part'), n = mesh.getAttribute('normal')
    const eyes = new Set<number>()
    let depth = 0
    for (let i = 0; i < p.count; i++) {
      if (part.getX(i) === 3) eyes.add(Math.sign(p.getZ(i)))
      if (part.getX(i) === 0) depth = Math.max(depth, p.getZ(i))
    }
    expect(eyes).toEqual(new Set([-1, 1]))
    expect(depth).toBeGreaterThan(5)
    expect(n.array.every(Number.isFinite)).toBe(true)
    expect(p.array.every(Number.isFinite)).toBe(true)
    expect(mesh.index!.array.every(i => i < p.count)).toBe(true)
    mesh.dispose()
  })
  it('转向时经过正面，不缩放身体', () => {
    const [fish] = syncSchool([], [1], 400, 200)
    const turns = [1, 0, -1].map(face => pose({ ...fish, face, wave: 0 }, 1))
    expect(turns[1].yaw).toBeCloseTo(-Math.PI / 2)
    expect(turns[0].yaw).toBeGreaterThan(turns[1].yaw)
    expect(turns[1].yaw).toBeGreaterThan(turns[2].yaw)
    expect(new Set(turns.map(p => p.scale)).size).toBe(1)
  })
  it('满载饲料时章鱼和饲料仍在单个实例批次内', () => {
    const scene = new Scene(), objects = createReefObjects(scene)
    const batch = scene.children.find(child => child instanceof InstancedMesh) as InstancedMesh
    objects.update(400, 200, 1, 0, 4, [], new Color())
    const before = batch.count
    objects.update(400, 200, 1, 1, 0, Array(30).fill({ x: 1, y: 2, age: 0 }), new Color())
    expect(batch.count).toBe(before + 30)
    expect(batch.count).toBeLessThanOrEqual(batch.instanceMatrix.count)
    expect(batch.instanceMatrix.array.every(Number.isFinite)).toBe(true)
    objects.dispose()
  })
  it('切换渲染方式不清空鱼群或进度', () => {
    const now = Date.now()
    const before = applyAction(initial(), { type: 'feed', x: .5, y: .5 }, now).state
    const next = applyAction(before, { type: 'toggle', key: 'threeD' }, now)
    expect(next.state).toEqual({ ...before, threeD: false })
  })
})
