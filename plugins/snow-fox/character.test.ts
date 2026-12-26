/** 角色包必须有待机回退，分阶段的片段不能被忽略，尺寸上限按整包计算。 */
import { describe, expect, it } from 'vitest'
import { packFiles } from './character'

function file(name: string, size = 3) { return { name, size, data: new Uint8Array([1, 2, 3]) } }

describe('小麦本地角色包', () => {
  it('识别单个 GLB 或 VRM，拒绝不完整的 WebM 包', () => {
    for (const name of ['fox.GLB', 'fox.vrm']) expect(packFiles([file(name)]).kind).toBe('model')
    expect(() => packFiles([file('sleep.webm')])).toThrow('idle')
    expect(() => packFiles([file('idle.webm', 96 * 1024 * 1024), file('sleep.webm')])).toThrow('size')
  })
  it('支持一套 VRM 及按动作名匹配的 VRMA，拒绝重复键、无模型或混用 GLB', () => {
    const pack = packFiles([file('Dance.VRMA'), file('fox.vrm'), file('sleep-loop.vrma')])
    if (pack.kind !== 'model') throw new Error('model')
    expect(Array.from(pack.motions!.keys())).toEqual(['dance', 'sleep-loop'])
    for (const names of [['idle.vrma'], ['fox.glb', 'eat.vrma'], ['a.vrm', 'b.vrm'], ['fox.vrm', 'paw.vrma', 'PAW.vrma']]) {
      expect(() => packFiles(names.map(name => file(name)))).toThrow()
    }
  })
  it('忽略无关文件，保留分阶段动画，并把字节复制进 Blob', async () => {
    const idle = file('IDLE.webm')
    const pack = packFiles([idle, file('sleep-start.webm'), file('sleep-end.webm'), file('readme.txt')])
    idle.data.fill(0)
    if (pack.kind !== 'video') throw new Error('video')
    expect([...pack.clips.keys()]).toEqual(['idle', 'sleep-start', 'sleep-end'])
    expect(new Uint8Array(await pack.clips.get('idle')!.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]))
  })
})
