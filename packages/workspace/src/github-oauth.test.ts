import { describe, expect, it } from 'vitest'
import {
  normalizeGithubToken,
  normalizeStoredGithubOAuth
} from './github-oauth'

describe('GitHub 凭据归一化', () => {
  it('旧数据缺字段 / 非法形状按空配置处理', () => {
    expect(normalizeStoredGithubOAuth(undefined)).toEqual({})
    expect(normalizeStoredGithubOAuth(null)).toEqual({})
    expect(normalizeStoredGithubOAuth([])).toEqual({})
    expect(normalizeStoredGithubOAuth({ token: 123, login: {} })).toEqual({})
  })

  it('只保留已知字段，旧 OAuth App 配置字段自动丢弃', () => {
    expect(normalizeStoredGithubOAuth({
      clientId: 'Ov23liABC',
      clientSecret: 'enc:v1:aaa:bbb:ccc',
      scope: 'repo read:org gist',
      token: 'enc:v1:ddd:eee:fff',
      login: 'bbuugg',
      scopeGranted: 'repo, gist',
      connectedAt: 1700000000000,
      injected: 'evil'
    })).toEqual({
      token: 'enc:v1:ddd:eee:fff',
      login: 'bbuugg',
      scopeGranted: 'repo, gist',
      connectedAt: 1700000000000
    })
  })

  it('手填 token 校验：接受单行 ASCII token，拒绝空白 / 换行 / 过短', () => {
    expect(normalizeGithubToken('  gho_abcdefghijklmnop  ')).toBe('gho_abcdefghijklmnop')
    expect(normalizeGithubToken('ghp_1234567890')).toBe('ghp_1234567890')
    expect(normalizeGithubToken('short')).toBeUndefined()
    expect(normalizeGithubToken('gho_abc\ndefghij')).toBeUndefined()
    expect(normalizeGithubToken('gho_abc defghij')).toBeUndefined()
    expect(normalizeGithubToken(123)).toBeUndefined()
  })
})
