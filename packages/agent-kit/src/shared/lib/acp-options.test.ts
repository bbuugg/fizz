/**
 * 防回归：草稿页的 ACP 配置项值必须收敛到 agent 当前广告的候选里 —— 换模型 / agent
 * 升级后旧值还在的话，建会话时会逐项下发失败，界面还会显示一个 agent 不认识的档。
 */
import { describe, expect, it } from 'vitest'
import type { AcpConfigOptionState } from '@fizz/acp/session-types'
import { pruneAcpOptionValues, resolveAcpOptionCurrent } from './acp-options'

const sandbox: AcpConfigOptionState = {
  configId: 'sandbox',
  name: 'Sandbox',
  kind: 'select',
  current: 'local',
  options: [
    { value: 'local', name: 'Local Environment' },
    { value: 'full', name: 'Full' },
  ],
}

const multitask: AcpConfigOptionState = {
  configId: 'multitask',
  name: 'Multitask',
  kind: 'boolean',
  current: false,
  options: [],
}

describe('pruneAcpOptionValues', () => {
  it('保留仍有效的 select / boolean 值，丢掉失效项、类型不符与未知项', () => {
    expect(
      pruneAcpOptionValues([sandbox, multitask], {
        sandbox: 'full',
        multitask: true,
        removed: 'x',
      })
    ).toEqual({ sandbox: 'full', multitask: true })

    expect(pruneAcpOptionValues([sandbox, multitask], { sandbox: 'gone' })).toEqual({})
    expect(pruneAcpOptionValues([sandbox, multitask], { sandbox: true })).toEqual({})
    expect(pruneAcpOptionValues([sandbox, multitask], { multitask: 'on' })).toEqual({})
  })
})

describe('resolveAcpOptionCurrent', () => {
  it('用户改过且有效就用它，否则回落到 agent 报的当前值', () => {
    expect(resolveAcpOptionCurrent(sandbox, { sandbox: 'full' })).toBe('full')
    expect(resolveAcpOptionCurrent(sandbox, { sandbox: 'gone' })).toBe('local')
    expect(resolveAcpOptionCurrent(sandbox, {})).toBe('local')
    expect(resolveAcpOptionCurrent(multitask, { multitask: true })).toBe(true)
    expect(resolveAcpOptionCurrent(multitask, { multitask: 'on' })).toBe(false)
  })
})
