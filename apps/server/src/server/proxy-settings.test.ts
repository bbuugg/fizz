/**
 * 防回归：保存 / 测试代理接口的入参校验口径。
 *
 * 重点在密码语义（缺省 / 空串保留原密码、null 清除、非空替换）与手动代理必须带有效地址，
 * 避免设置页一次误提交把已存密码冲掉或把无效地址落盘。
 */
import { describe, expect, it } from 'vitest'
import { parseProxyPatch } from './proxy-settings'

const current = { mode: 'manual', url: 'http://127.0.0.1:7890' }

describe('parseProxyPatch', () => {
  it('只改部分字段时其余保留；空串密码不覆盖原密码', () => {
    expect(parseProxyPatch({ username: ' alice ' }, current)).toEqual({
      ok: true,
      patch: { username: 'alice' }
    })
    expect(parseProxyPatch({ password: '' }, current)).toEqual({ ok: true, patch: {} })
    expect(parseProxyPatch({ password: 'secret' }, current)).toEqual({
      ok: true,
      patch: { password: 'secret' }
    })
    expect(parseProxyPatch({ password: null }, current)).toEqual({
      ok: true,
      patch: { password: null }
    })
  })

  it('manual 模式要求有效代理地址；direct / auto 模式允许留空或保留旧地址', () => {
    expect(parseProxyPatch({ url: 'not-a-url' }, current)).toMatchObject({ ok: false })
    expect(parseProxyPatch({ url: '' }, current)).toMatchObject({ ok: false })
    expect(parseProxyPatch({ mode: 'direct', url: '' }, current)).toEqual({
      ok: true,
      patch: { mode: 'direct', url: '' }
    })
    expect(parseProxyPatch({ mode: 'auto', url: '' }, current)).toEqual({
      ok: true,
      patch: { mode: 'auto', url: '' }
    })
    expect(parseProxyPatch({ mode: 'bogus' }, current)).toMatchObject({ ok: false })
  })
})
