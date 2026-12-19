/**
 * 防回归：刷新后浏览器侧栏标签要能从 localStorage 找回。
 * 坏数据只能丢坏的那部分（错 key / 无效标签 / 错版本），不能把别的标签现场带回来。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PanelSession } from './panel-session'
import {
  BROWSER_PANELS_STORAGE_KEY,
  clearBrowserPanelsStorage,
  readBrowserPanels,
  readServerBrowserPanels,
  saveBrowserPanels
} from './panel-browser-storage'

function createStorage(): Storage {
  const map = new Map<string, string>()
  return {
    get length() {
      return map.size
    },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => [...map.keys()][index] ?? null,
    removeItem: (key: string) => {
      map.delete(key)
    },
    setItem: (key: string, value: string) => {
      map.set(key, value)
    }
  }
}

function panelWith(extra: Partial<PanelSession>): PanelSession {
  return {
    id: 'panel-1',
    workspaceId: 'ws-1',
    cwd: '/work',
    sideTab: null,
    lastSideTab: null,
    tabOrder: [],
    terminals: [],
    filesMounted: false,
    gitMounted: false,
    fileTabs: [],
    browserTabs: [],
    previewMounted: false,
    gitChanges: null,
    gitBranch: null,
    ...extra
  }
}

describe('panel-browser-storage', () => {
  beforeEach(() => {
    vi.stubGlobal('window', { localStorage: createStorage() })
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('保存并恢复浏览器标签：保留 engineTabId / title / url / sideTab / 标签顺序', () => {
    saveBrowserPanels({
      'chat:1': panelWith({
        sideTab: 'browser:b1',
        lastSideTab: 'browser:b1',
        tabOrder: ['files', 'browser:b1', 'browser:b2'],
        browserTabs: [
          { id: 'b1', engineTabId: 3, title: '页面一', url: 'https://a.test' },
          { id: 'b2', engineTabId: null, title: '', url: '' }
        ]
      }),
      // 没有浏览器标签的面板不落盘
      'chat:2': panelWith({ sideTab: 'files', tabOrder: ['files'] })
    })

    const raw = JSON.parse(window.localStorage.getItem(BROWSER_PANELS_STORAGE_KEY) ?? '{}')
    expect(Object.keys(raw.panels)).toEqual(['chat:1'])

    const saved = readBrowserPanels()
    expect(saved['chat:1']).toEqual({
      workspaceId: 'ws-1',
      cwd: '/work',
      sideTab: 'browser:b1',
      lastSideTab: 'browser:b1',
      tabOrder: ['browser:b1', 'browser:b2'],
      browserTabs: [
        { id: 'b1', engineTabId: 3, title: '页面一', url: 'https://a.test' },
        { id: 'b2', engineTabId: null, title: '', url: '' }
      ]
    })
  })

  it('坏数据被摘掉：错版本、非对话 key、无效浏览器字段', () => {
    window.localStorage.setItem(
      BROWSER_PANELS_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        panels: {
          'local:1': { workspaceId: 'ws', browserTabs: [{ id: 'b1', engineTabId: 1 }] },
          'chat:1': {
            workspaceId: 'ws',
            // sideTab 指向不存在的浏览器标签：退回 null
            sideTab: 'browser:missing',
            browserTabs: [
              { id: 'b1', engineTabId: 1, title: 'ok', url: 'https://ok' },
              { id: 'b2', engineTabId: -1, title: 'bad', url: '' },
              { id: '', engineTabId: 2, title: 'bad', url: '' }
            ]
          }
        }
      })
    )
    const saved = readBrowserPanels()
    expect(Object.keys(saved)).toEqual(['chat:1'])
    expect(saved['chat:1'].sideTab).toBeNull()
    expect(saved['chat:1'].browserTabs).toEqual([
      { id: 'b1', engineTabId: 1, title: 'ok', url: 'https://ok' }
    ])

    window.localStorage.setItem(BROWSER_PANELS_STORAGE_KEY, JSON.stringify({ version: 99, panels: {} }))
    expect(readBrowserPanels()).toEqual({})
    window.localStorage.setItem(BROWSER_PANELS_STORAGE_KEY, 'not json')
    expect(readBrowserPanels()).toEqual({})
  })

  it('按会话 id 同步到服务端偏好：无痕窗口无本地记录也能恢复，关掉浏览器标签会删会话条目', () => {
    const resolveConversationId = (tabKey: string): string | null =>
      tabKey === 'chat:1' ? 'conv-a' : tabKey === 'chat:2' ? 'conv-b' : null
    saveBrowserPanels(
      {
        'chat:1': panelWith({
          browserTabs: [{ id: 'b1', engineTabId: 1, title: 'A', url: 'https://a.test' }]
        }),
        'chat:2': panelWith({
          browserTabs: [{ id: 'b2', engineTabId: 2, title: 'B', url: 'https://b.test' }]
        })
      },
      resolveConversationId
    )

    // 模拟无痕窗口：清掉按标签 key 存的本地记录，只剩偏好缓存（fizz.web.browserPanels）
    clearBrowserPanelsStorage()
    expect(readBrowserPanels()).toEqual({})
    const remote = readServerBrowserPanels()
    expect(Object.keys(remote).sort()).toEqual(['conv-a', 'conv-b'])
    expect(remote['conv-a'].browserTabs[0]).toMatchObject({ engineTabId: 1, title: 'A' })

    // 会话二关掉浏览器标签 → 服务端条目被删；会话一改名 → 更新
    saveBrowserPanels(
      {
        'chat:1': panelWith({
          browserTabs: [{ id: 'b1', engineTabId: 1, title: 'A2', url: 'https://a.test' }]
        }),
        'chat:2': panelWith({ browserTabs: [] })
      },
      resolveConversationId
    )
    const after = readServerBrowserPanels()
    expect(Object.keys(after)).toEqual(['conv-a'])
    expect(after['conv-a'].browserTabs[0].title).toBe('A2')
  })

  it('清空浏览器面板存储', () => {
    saveBrowserPanels({
      'chat:1': panelWith({
        sideTab: 'browser:b1',
        browserTabs: [{ id: 'b1', engineTabId: 1, title: 'x', url: 'https://x' }]
      })
    })
    clearBrowserPanelsStorage()
    expect(window.localStorage.getItem(BROWSER_PANELS_STORAGE_KEY)).toBeNull()
  })
})
