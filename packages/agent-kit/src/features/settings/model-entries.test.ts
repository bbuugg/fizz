/** 防回归：拉取时改展示名不能改上游 id、丢能力设置，或误删上游未返回的模型。 */
import { describe, expect, it } from 'vitest'
import type { AiModelEntry } from '@fizz/workspace/model-settings'
import { mergePickedModels } from './model-entries'

describe('mergePickedModels', () => {
  it('新拉取模型默认用 id 作名称，自定义名称去首尾空白', () => {
    expect(mergePickedModels([], ['a', 'b', 'a'], [], new Map([['b', ' 主力模型 ']])))
      .toEqual([{ id: 'a', name: 'a' }, { id: 'b', name: '主力模型' }])
  })

  it('只改名称也能保存，并保留原 id、窗口、能力与上游清单之外的条目', () => {
    const models: AiModelEntry[] = [
      { id: 'a', name: '旧名称', contextWindow: 128_000, settings: { imageInput: false } },
      { id: 'not-returned', name: '保留' }
    ]
    expect(mergePickedModels(models, [], [], new Map([['a', '新名称']]))).toEqual([
      { ...models[0], name: '新名称' },
      models[1]
    ])
    expect(models[0].name).toBe('旧名称')
  })

  it('重新拉取未编辑名称时保留自定义名称，取消勾选的模型移出', () => {
    const models = [{ id: 'a', name: '主力' }, { id: 'b', name: '备用' }]
    expect(mergePickedModels(models, ['a', 'c'], ['b'], new Map()))
      .toEqual([{ id: 'a', name: '主力' }, { id: 'c', name: 'c' }])
  })

  it('名称留空恢复 id，未勾选的新模型不因编辑名称被添加', () => {
    expect(mergePickedModels(
      [{ id: 'a', name: '主力' }], ['b'], [],
      new Map([['a', '  '], ['b', ''], ['c', '不应添加']])
    )).toEqual([{ id: 'a', name: 'a' }, { id: 'b', name: 'b' }])
  })
})
