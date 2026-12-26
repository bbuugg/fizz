/**
 * 防回归：面板持久化快照必须原样保住分屏布局 / 分隔比例 / 激活项，坏数据只能丢掉坏的那部分，
 * 不能把无效组 / 孤儿叶子塞回布局树，也不能让同一会话出现两颗标签。
 */
import { describe, expect, it } from 'vitest'
import type { PanelState } from './panel-groups'
import { collectGroupIds } from './pane-layout'
import {
  buildPanelSnapshot,
  parsePanelSnapshot,
  type PersistedPanelTab
} from './panel-persistence'
import type { ToolTab } from './tool-tabs'

function splitState(): PanelState {
  const g1 = 'pane-left'
  const g2 = 'pane-right'
  return {
    layout: {
      id: 'split-root',
      type: 'split',
      direction: 'row',
      sizes: [0.35, 0.65],
      children: [
        { id: 'leaf-left', type: 'leaf', groupId: g1 },
        { id: 'leaf-right', type: 'leaf', groupId: g2 }
      ]
    },
    groups: {
      [g1]: { id: g1, tabIds: ['chat:1', 'local:1'], activeTabId: 'chat:1' },
      [g2]: { id: g2, tabIds: ['files:list'], activeTabId: 'files:list' }
    },
    activeGroupId: g2
  }
}

const localTool: ToolTab = {
  key: 'local:1',
  kind: 'local',
  label: '终端 1',
  title: '终端',
  cwd: '/tmp',
  shellId: null
}
const filesTool: ToolTab = {
  key: 'files:list',
  kind: 'files',
  label: '文件管理',
  title: '文件管理'
}

const entries: PersistedPanelTab[] = [
  { kind: 'conversation', key: 'chat:1', conversationId: 'conv-1' },
  { kind: 'tool', key: 'local:1', tool: localTool },
  { kind: 'tool', key: 'files:list', tool: filesTool }
]

describe('parsePanelSnapshot / buildPanelSnapshot', () => {
  it('原样还原分屏树、分隔比例、各组标签与焦点组', () => {
    const state = splitState()
    const built = buildPanelSnapshot(state, entries)
    expect(built).not.toBeNull()
    const parsed = parsePanelSnapshot(JSON.stringify(built))
    expect(parsed).not.toBeNull()
    expect(parsed!.state).toEqual(state)
    expect(parsed!.tabs.map((tab) => tab.key)).toEqual(['chat:1', 'local:1', 'files:list'])
  })

  it('跑一次草稿：保留 sessionId 与空指向', () => {
    const draftEntries: PersistedPanelTab[] = [
      {
        kind: 'conversation',
        key: 'chat:2',
        conversationId: null,
        sessionId: 'a12bb254-1663-4a8d-9fa5-2fdeec5cd537'
      }
    ]
    const state: PanelState = {
      layout: { id: 'leaf-1', type: 'leaf', groupId: 'pane-1' },
      groups: { 'pane-1': { id: 'pane-1', tabIds: ['chat:2'], activeTabId: 'chat:2' } },
      activeGroupId: 'pane-1'
    }
    const parsed = parsePanelSnapshot(JSON.stringify(buildPanelSnapshot(state, draftEntries)))
    expect(parsed?.tabs[0]).toEqual(draftEntries[0])
  })

  it('无效标签被摘除；被摘空的组连同它的分栏一起收起', () => {
    const state = splitState()
    const raw = {
      version: 1,
      state,
      tabs: [
        { kind: 'conversation', key: 'chat:1', conversationId: 'conv-1' },
        { kind: 'tool', key: 'local:1', tool: { ...localTool, key: 'files:list', kind: 'files' } },
        { kind: 'tool', key: 'files:list', tool: { ...filesTool, kind: 'nope' } }
      ]
    }
    const parsed = parsePanelSnapshot(JSON.stringify(raw))
    expect(parsed).not.toBeNull()
    expect(parsed!.tabs.map((tab) => tab.key)).toEqual(['chat:1'])
    expect(collectGroupIds(parsed!.state.layout)).toEqual(['pane-left'])
    expect(parsed!.state.layout.type).toBe('leaf')
    expect(parsed!.state.groups['pane-right']).toBeUndefined()
    expect(parsed!.state.activeGroupId).toBe('pane-left')
  })

  it('同一会话只保留第一颗标签', () => {
    const raw = {
      version: 1,
      state: {
        layout: { id: 'leaf-1', type: 'leaf', groupId: 'pane-1' },
        groups: {
          'pane-1': {
            id: 'pane-1',
            tabIds: ['chat:1', 'chat:2'],
            activeTabId: 'chat:1'
          }
        },
        activeGroupId: 'pane-1'
      },
      tabs: [
        { kind: 'conversation', key: 'chat:1', conversationId: 'conv-a' },
        { kind: 'conversation', key: 'chat:2', conversationId: 'conv-a' }
      ]
    }
    const parsed = parsePanelSnapshot(JSON.stringify(raw))
    expect(parsed!.tabs.map((tab) => tab.key)).toEqual(['chat:1'])
    expect(parsed!.state.groups['pane-1'].tabIds).toEqual(['chat:1'])
  })

  it('一次性指令与运行期状态不落盘', () => {
    const toolWithTransient = {
      ...localTool,
      resume: true,
      scriptInput: 'rm -rf /',
      tunnelHostId: 'h1',
      tunnelRequestSeq: 3,
      settingsRequestSeq: 9
    } as ToolTab
    const raw = {
      version: 1,
      state: {
        layout: { id: 'leaf-1', type: 'leaf', groupId: 'pane-1' },
        groups: { 'pane-1': { id: 'pane-1', tabIds: ['local:1'], activeTabId: 'local:1' } },
        activeGroupId: 'pane-1'
      },
      tabs: [{ kind: 'tool', key: 'local:1', tool: toolWithTransient }]
    }
    const parsed = parsePanelSnapshot(JSON.stringify(raw))
    const tool = (parsed!.tabs[0] as { tool: ToolTab }).tool
    expect(tool.scriptInput).toBeUndefined()
    expect(tool.resume).toBeUndefined()
    expect(tool.tunnelHostId).toBeUndefined()
    expect(tool.tunnelRequestSeq).toBeUndefined()
    expect(tool.settingsRequestSeq).toBeUndefined()
  })

  it('布局树损坏时退回单组布局，标签按序救回', () => {
    const raw = {
      version: 1,
      state: { layout: { type: 'broken' }, groups: 'nope', activeGroupId: 'x' },
      tabs: [
        { kind: 'conversation', key: 'chat:1', conversationId: 'conv-1' },
        { kind: 'tool', key: 'files:list', tool: filesTool }
      ]
    }
    const parsed = parsePanelSnapshot(JSON.stringify(raw))
    expect(parsed).not.toBeNull()
    expect(parsed!.state.layout.type).toBe('leaf')
    const group = Object.values(parsed!.state.groups)[0]
    expect(group.tabIds).toEqual(['chat:1', 'files:list'])
    expect(parsed!.state.activeGroupId).toBe(group.id)
  })

  it('坏 JSON / 错版本 / 空标签都当作没有快照', () => {
    expect(parsePanelSnapshot('not json')).toBeNull()
    expect(parsePanelSnapshot(JSON.stringify({ version: 2, state: {}, tabs: [] }))).toBeNull()
    expect(parsePanelSnapshot(JSON.stringify({ version: 1, state: {}, tabs: [] }))).toBeNull()
  })

  it('buildPanelSnapshot 只保留状态里仍在的标签', () => {
    const state: PanelState = {
      layout: { id: 'leaf-1', type: 'leaf', groupId: 'pane-1' },
      groups: { 'pane-1': { id: 'pane-1', tabIds: ['chat:1'], activeTabId: 'chat:1' } },
      activeGroupId: 'pane-1'
    }
    const built = buildPanelSnapshot(state, entries)
    expect(built?.tabs.map((tab) => tab.key)).toEqual(['chat:1'])
    expect(buildPanelSnapshot(state, [])).toBeNull()
  })
})
