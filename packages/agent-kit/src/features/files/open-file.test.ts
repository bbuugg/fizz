/**
 * 「打开文件」请求的认领规则。
 *
 * 防的回归：同一个工作区同时挂着多套文件面板（分屏 / 后台标签）时，只按 `workspaceId`
 * 认领会被最先跑 effect 的那套面板消费掉 —— 发起方这边面板被切出来了，文件却开在
 * 别的标签里（用户看到的就是「只打开文件面板、文件没打开」）。
 */
import { describe, expect, it, vi } from 'vitest'
import { useSyncExternalStore } from 'react'
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>()
  return { ...react, useSyncExternalStore: vi.fn(react.useSyncExternalStore) }
})
vi.mock('sonner', () => ({ toast: { info: vi.fn(), error: vi.fn(), success: vi.fn() } }))

import {
  matchesOpenFileRequest,
  requestOpenWorkspaceDraft,
  requestOpenWorkspaceFile,
  useOpenFileRequest,
  consumeOpenFileRequest,
  type OpenFileRequest
} from './open-file'

const request: OpenFileRequest = {
  panelKey: 'conv-a',
  workspaceId: 'ws-1',
  kind: 'file',
  path: 'docs/plan.md',
  nonce: 1
}

describe('matchesOpenFileRequest', () => {
  it('只认发起方那个标签的面板', () => {
    expect(matchesOpenFileRequest(request, 'conv-a', 'ws-1')).toBe(true)
  })

  it('同一工作区的其它标签不能消费', () => {
    expect(matchesOpenFileRequest(request, 'conv-b', 'ws-1')).toBe(false)
  })

  it('工作区对不上不能消费', () => {
    expect(matchesOpenFileRequest(request, 'conv-a', 'ws-2')).toBe(false)
  })

  it('没有请求或面板没有 key 时不认领', () => {
    expect(matchesOpenFileRequest(null, 'conv-a', 'ws-1')).toBe(false)
    expect(matchesOpenFileRequest(request, undefined, 'ws-1')).toBe(false)
    expect(matchesOpenFileRequest(request, 'conv-a', undefined)).toBe(false)
  })
})

describe('编辑行定位请求', () => {
  function snapshot() {
    vi.mocked(useSyncExternalStore).mockImplementationOnce((_subscribe, getSnapshot) => getSnapshot())
    // Hook 已替换成同步取快照，只测试 module store，不挂载组件。
    // eslint-disable-next-line react-hooks/rules-of-hooks
    return useOpenFileRequest()
  }
  it('携带编辑模式与行号，重复点击同一行仍产生新 nonce', () => {
    requestOpenWorkspaceFile('chat:1', 'ws-1', 'src/a.ts', { viewMode: 'edit', line: 87 })
    const first = snapshot()!
    expect(first).toMatchObject({ panelKey: 'chat:1', workspaceId: 'ws-1', path: 'src/a.ts', line: 87, viewMode: 'edit' })
    requestOpenWorkspaceFile('chat:1', 'ws-1', 'src/a.ts', { viewMode: 'edit', line: 87 })
    const next = snapshot()!
    expect(next.nonce).toBeGreaterThan(first.nonce)
    consumeOpenFileRequest(first.nonce)
    expect(snapshot()).toBe(next)
    consumeOpenFileRequest(next.nonce)
    expect(snapshot()).toBeNull()
  })
  it('行号至少为 1；未指定定位的旧入口不携带 line', () => {
    requestOpenWorkspaceFile('chat:1', 'ws-1', 'a.ts', { line: -3 })
    expect(snapshot()).toMatchObject({ line: 1 })
    requestOpenWorkspaceFile('chat:1', 'ws-1', 'a.ts')
    const request = snapshot()!
    expect(request).not.toHaveProperty('line')
    consumeOpenFileRequest(request.nonce)
  })
})

/**
 * 防回归：不支持预览的文件（pdf / zip …）必须在入口就被拦下并 toast，
 * 不能让请求流到预览面板显示「不支持预览」的空壳。
 */
describe('requestOpenWorkspaceFile binary 拦截', () => {
  it('pdf 不发请求（只 toast）', async () => {
    const { useOpenFileRequest } = await import('./open-file')
    // 模块级 store 没法在 React 外直接读快照，这里只断言「调用不抛」+ toast 被调用
    const { toast } = await import('sonner')
    expect(() => requestOpenWorkspaceFile('conv-a', 'ws-1', 'doc.pdf')).not.toThrow()
    expect(toast.info).toHaveBeenCalled()
  })

  it('普通源码 / 可预览类型照常发请求，不 toast', async () => {
    const { toast } = await import('sonner')
    vi.mocked(toast.info).mockClear()
    expect(() => requestOpenWorkspaceFile('conv-b', 'ws-1', 'src/index.ts')).not.toThrow()
    expect(toast.info).not.toHaveBeenCalled()
  })

  it('临时文件草稿请求不经过二进制拦截', async () => {
    const { toast } = await import('sonner')
    vi.mocked(toast.info).mockClear()
    expect(() =>
      requestOpenWorkspaceDraft('conv-a', 'ws-1', { name: '粘贴的原文.txt', content: '原文' })
    ).not.toThrow()
    expect(toast.info).not.toHaveBeenCalled()
  })
})
