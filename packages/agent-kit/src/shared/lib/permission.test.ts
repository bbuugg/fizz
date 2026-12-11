/** 防回归：ACP 权限偏好只认显式 allow，按 Agent 隔离；坏数据、SSR 或存储不可用不能扩大授权。 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { draftAcpPermissionMode, loadAcpPermissionMode, saveAcpPermissionMode } from './permission'

beforeEach(() => {
  const values = new Map<string, string>()
  vi.stubGlobal('window', { localStorage: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  } })
})
afterEach(() => { vi.unstubAllGlobals() })

describe('ACP 权限偏好的安全回落', () => {
  it('按 Agent 分别保存，询问能覆盖先前放行', () => {
    expect(loadAcpPermissionMode('a')).toBeNull()
    saveAcpPermissionMode('a', 'allow')
    expect(loadAcpPermissionMode('a')).toBe('allow')
    expect(loadAcpPermissionMode('b')).toBeNull()
    saveAcpPermissionMode('a', 'confirm')
    expect(loadAcpPermissionMode('a')).toBeNull()
  })

  it.each(['full', 'true', 'ALLOW', 'invalid'])('坏数据 %s 不能变成自动放行', (raw) => {
    vi.stubGlobal('window', { localStorage: { getItem: () => raw } })
    expect(loadAcpPermissionMode('a')).toBeNull()
  })

  it('同 Agent 的草稿询问优先于偏好，其他 Agent 的草稿不串入', () => {
    saveAcpPermissionMode('a', 'allow')
    expect(draftAcpPermissionMode('a', null)).toBe('allow')
    expect(draftAcpPermissionMode('a', { agentId: 'a', permissionMode: null })).toBeNull()
    expect(draftAcpPermissionMode('a', { agentId: 'b', permissionMode: null })).toBe('allow')
    expect(draftAcpPermissionMode('b', { agentId: 'a', permissionMode: 'allow' })).toBeNull()
  })

  it('SSR 或存储被禁用时安全回落，写偏好不抛错', () => {
    vi.stubGlobal('window', undefined)
    expect(loadAcpPermissionMode('a')).toBeNull()
    expect(() => saveAcpPermissionMode('a', 'allow')).not.toThrow()
    vi.stubGlobal('window', { get localStorage() { throw new Error('unavailable') } })
    expect(loadAcpPermissionMode('a')).toBeNull()
    expect(() => saveAcpPermissionMode('a', 'allow')).not.toThrow()
  })
})
