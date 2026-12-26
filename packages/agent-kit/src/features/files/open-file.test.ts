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
vi.mock('@fizz/agent-kit/shared/lib/tool-tabs', () => ({
  openPluginTab: vi.fn(() => 'plugin:1')
}))
vi.mock('@fizz/agent-kit/shared/lib/plugin-side-panel-bridge', () => ({
  openPluginSidePanelViaBridge: vi.fn(() => 'plugin-view:pv-1')
}))

import { openPluginTab } from '@fizz/agent-kit/shared/lib/tool-tabs'
import { openPluginSidePanelViaBridge } from '@fizz/agent-kit/shared/lib/plugin-side-panel-bridge'
import { setFileOpeners } from '@fizz/agent-kit/shared/lib/file-openers'
import {
  matchesOpenFileRequest,
  openWorkspaceFileWithPlugin,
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
  it('pdf 没有 opener 时不发请求（只 toast）', async () => {
    const { useOpenFileRequest } = await import('./open-file')
    // 模块级 store 没法在 React 外直接读快照，这里只断言「调用不抛」+ toast 被调用
    const { toast } = await import('sonner')
    setFileOpeners([])
    vi.mocked(toast.info).mockClear()
    expect(requestOpenWorkspaceFile('conv-a', 'ws-1', 'doc.pdf')).toBe(false)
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

/**
 * 防回归：命中插件 fileOpeners 的文件应直接开主区域插件标签并带上显式 workspaceId/path，
 * 不能继续弹「不支持预览」或把请求塞进右侧内置文件面板；未命中时保持原有拦截行为。
 */
describe('插件 fileOpeners 打开路由', () => {
  it('临时选择可覆盖高优先级打开器，同时保留工作区和面板归属', () => {
    const first = { pluginId: 'first', pluginName: 'First', id: 'pdf', surfaceId: 'reader', extensions: ['pdf'], priority: 20 }
    const second = { ...first, pluginId: 'second', priority: 0, placement: 'sidePanel' as const }
    setFileOpeners([first, second])
    vi.mocked(openPluginTab).mockClear()
    vi.mocked(openPluginSidePanelViaBridge).mockClear()
    expect(openWorkspaceFileWithPlugin('a.pdf', 'ws-choice', { panelKey: 'chat:choice', selectedOpener: second })).toBe('plugin-view:pv-1')
    expect(openPluginTab).not.toHaveBeenCalled()
    expect(openPluginSidePanelViaBridge).toHaveBeenCalledWith(expect.objectContaining({ panelKey: 'chat:choice', pluginId: 'second', params: { workspaceId: 'ws-choice', path: 'a.pdf' } }))
    expect(openWorkspaceFileWithPlugin('a.pdf', 'ws-choice')).toBe('plugin:1')
    expect(openPluginTab).toHaveBeenLastCalledWith(expect.objectContaining({ pluginId: 'first' }))
    setFileOpeners([])
  })

  // 防回归：嵌入预览必须保留文件面板请求，不能另开 View / 插件侧标签。
  it('嵌入预览只向原文件面板发请求', async () => {
    vi.mocked(openPluginTab).mockClear()
    vi.mocked(openPluginSidePanelViaBridge).mockClear()
    setFileOpeners([
      { pluginId: 'pdf', pluginName: 'PDF', id: 'pdf', surfaceId: 'viewer', extensions: ['pdf'], priority: 0, preview: true }
    ])
    expect(openWorkspaceFileWithPlugin('docs/a.pdf', 'ws-preview')).toBeNull()
    expect(requestOpenWorkspaceFile('chat:preview', 'ws-preview', 'docs/a.pdf')).toBe(true)
    vi.mocked(useSyncExternalStore).mockImplementationOnce((_s, getSnapshot) => getSnapshot())
    const request = useOpenFileRequest()
    expect(request).toMatchObject({ panelKey: 'chat:preview', workspaceId: 'ws-preview', path: 'docs/a.pdf' })
    expect(openPluginTab).not.toHaveBeenCalled()
    expect(openPluginSidePanelViaBridge).not.toHaveBeenCalled()
    if (request) consumeOpenFileRequest(request.nonce)
  })

  it('命中 opener 时走 openPluginTab，不 toast、不发内置面板请求', async () => {
    const { toast } = await import('sonner')
    vi.mocked(toast.info).mockClear()
    vi.mocked(openPluginTab).mockClear()
    setFileOpeners([
      { pluginId: 'ppt-plugin', pluginName: 'PPT 预览', id: 'slides', surfaceId: 'viewer', extensions: ['pptx'], priority: 0 }
    ])
    const readCurrent = (): OpenFileRequest | null => {
      vi.mocked(useSyncExternalStore).mockImplementationOnce((_s, getSnapshot) => getSnapshot())
      // eslint-disable-next-line react-hooks/rules-of-hooks
      return useOpenFileRequest()
    }
    const before = readCurrent()

    expect(requestOpenWorkspaceFile('conv-a', 'ws-9', 'slides/季度汇报.PPTX')).toBe(true)
    expect(openPluginTab).toHaveBeenCalledTimes(1)
    expect(openPluginTab).toHaveBeenCalledWith(expect.objectContaining({
      pluginId: 'ppt-plugin',
      surfaceId: 'viewer',
      params: { workspaceId: 'ws-9', path: 'slides/季度汇报.PPTX' }
    }))
    expect(toast.info).not.toHaveBeenCalled()
    expect(readCurrent()).toBe(before)
  })

  it('openWorkspaceFileWithPlugin 无命中返回 null，插件移除后二进制回落原拦截', async () => {
    const { toast } = await import('sonner')
    vi.mocked(toast.info).mockClear()
    vi.mocked(openPluginTab).mockClear()
    setFileOpeners([
      { pluginId: 'pdf-plugin', pluginName: 'PDF 预览', id: 'pdf', surfaceId: 'pdf-view', extensions: ['pdf'], priority: 0 }
    ])
    expect(openWorkspaceFileWithPlugin('a.pptx', 'ws-1')).toBeNull()
    expect(openWorkspaceFileWithPlugin('a.pdf', 'ws-1')).toBe('plugin:1')

    setFileOpeners([])
    expect(openWorkspaceFileWithPlugin('a.pdf', 'ws-1')).toBeNull()
    expect(requestOpenWorkspaceFile('conv-a', 'ws-1', 'a.pdf')).toBe(false)
    expect(toast.info).toHaveBeenCalledTimes(1)
  })

  it('opener 目标面 placement 为 sidePanel 时开进指定 panelKey 的右侧 SidePanel，不走主区域标签', async () => {
    const { toast } = await import('sonner')
    vi.mocked(toast.info).mockClear()
    vi.mocked(openPluginTab).mockClear()
    vi.mocked(openPluginSidePanelViaBridge).mockClear()
    setFileOpeners([
      {
        pluginId: 'ppt-side', pluginName: '侧栏 PPT', id: 'slides', surfaceId: 'side-viewer',
        extensions: ['pptx'], priority: 0, placement: 'sidePanel'
      }
    ])

    expect(requestOpenWorkspaceFile('conv-right', 'ws-2', 'docs/a.pptx')).toBe(true)
    expect(openPluginTab).not.toHaveBeenCalled()
    expect(openPluginSidePanelViaBridge).toHaveBeenCalledTimes(1)
    expect(openPluginSidePanelViaBridge).toHaveBeenCalledWith(expect.objectContaining({
      panelKey: 'conv-right',
      pluginId: 'ppt-side',
      surfaceId: 'side-viewer',
      params: { workspaceId: 'ws-2', path: 'docs/a.pptx' }
    }))
    expect(toast.info).not.toHaveBeenCalled()

    // SidePanel 桥不可用时返回 null，二进制文件回落原「不支持预览」拦截而不静默丢请求
    vi.mocked(openPluginSidePanelViaBridge).mockReturnValueOnce(null)
    expect(openWorkspaceFileWithPlugin('docs/a.pptx', 'ws-2', { panelKey: 'conv-right' })).toBeNull()
  })
})
