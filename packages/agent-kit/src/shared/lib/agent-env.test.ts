/** 防止共用编辑器后把已有变量清空，或把 ACP 的全量替换规则误用到 CLI。 */
import { describe, expect, it } from 'vitest'
import { acpEnvValues, cliEnvChanges, savedEnvRows } from './agent-env'

describe('智能体环境变量', () => {
  const saved = { KEEP: ' a=b ', CHANGE: 'before', REMOVE: 'old' }
  const keys = Object.keys(saved)
  const rows = [
    ...savedEnvRows(['KEEP']),
    { key: 'CHANGE', value: 'after', saved: true },
    { key: ' ADD ', value: ' x=y ', saved: false }
  ]

  it('已有变量不回填值，ACP 保存时保留原值并省略已删除的行', () => {
    expect(savedEnvRows(['KEEP'])).toEqual([{ key: 'KEEP', value: '', saved: true }])
    expect(acpEnvValues(rows, saved)).toEqual({ KEEP: ' a=b ', CHANGE: 'after', ADD: ' x=y ' })
    expect(acpEnvValues([], saved)).toEqual({})
  })

  it('CLI 只提交改动，删除用 null', () => {
    expect(cliEnvChanges(rows, keys)).toEqual({ CHANGE: 'after', ADD: ' x=y ', REMOVE: null })
    expect(cliEnvChanges(savedEnvRows(keys), keys)).toEqual({})
  })

  it('拒绝空名、重复名、带等号的变量名和缺少值的新变量', () => {
    for (const [key, value] of [[' ', 'a'], [' KEEP ', 'b'], ['A=B', 'c'], ['NEW', '']]) {
      const invalid = [...rows, { key, value, saved: false }]
      expect(acpEnvValues(invalid, saved)).toBeNull()
      expect(cliEnvChanges(invalid, keys)).toBeNull()
    }
  })
})
