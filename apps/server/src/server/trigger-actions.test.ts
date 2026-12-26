/** 防回归：未知动作 / 无授权 / 非法预算拒绝，脚本参数不能逃逸为外层 Shell 命令。 */
import { describe, expect, it } from 'vitest'
import { scriptCommand, validateTriggerAction } from './trigger-actions'

describe('automation action validation', () => {
  it('旧记录保留对话语义', () => {
    expect(validateTriggerAction(undefined)).toBeUndefined()
    expect(validateTriggerAction({ type: 'conversation' })).toEqual({ type: 'conversation' })
  })
  it('命令需要明确授权和有限超时', () => {
    const valid = { type: 'command', command: 'npm run backup', timeoutMs: 60000, authorized: true }
    expect(validateTriggerAction(valid)).toEqual(valid)
    for (const bad of [{ ...valid, authorized: false }, { ...valid, timeoutMs: Infinity }, { ...valid, timeoutMs: 0 }, { ...valid, command: '' }, { ...valid, type: 'unknown' }]) {
      expect(() => validateTriggerAction(bad)).toThrow()
    }
  })
  it('脚本的解释器及逐项参数必须合法', () => {
    const valid = { type: 'script', interpreter: 'node', path: 'scripts/backup.mjs', args: ['a b'], authorized: true, timeoutMs: 60000 }
    expect(validateTriggerAction(valid)).toEqual(valid)
    expect(() => validateTriggerAction({ ...valid, args: 'a b' })).toThrow()
    expect(() => validateTriggerAction({ ...valid, interpreter: 'sh -c' })).toThrow()
    expect(() => validateTriggerAction({ ...valid, args: ['\0'] })).toThrow()
  })
  it('Bash 和 PowerShell 的引用不混用', () => {
    expect(scriptCommand('node', '/work/a b.mjs', ["a'b", '$(danger)'], false)).toBe("'node' '--' '/work/a b.mjs' 'a'\\''b' '$(danger)'")
    expect(scriptCommand('node', 'C:/work/a b.mjs', ["a'b", '$(danger)'], true)).toBe("& 'node' '--' 'C:/work/a b.mjs' 'a''b' '$(danger)'; exit $LASTEXITCODE")
  })
})
