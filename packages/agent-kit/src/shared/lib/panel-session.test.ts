/**
 * 面板工作区解析的回归用例。
 *
 * 这条测试在防「刷新后停在某个工作区，点终端打不开；切到别的工作区再切回来才行」：
 * 首帧里 `activeWorkspaceId` 已经从 localStorage 恢复，但 `workspaces` 列表还没拉回来，
 * 现场于是被建成 `cwd: null` 并缓存；列表到达后必须能用同一个解析函数把路径补上。
 *
 * `resolvePanelGitWorkspace` 防止切换会话后拿全局工作区查 Git，导致入口显示了另一仓库的分支与改动。
 * `shouldRefreshPanelGit` 防止切到正在生成的会话时跳过刷新，以及同标签换会话时漏刷。
 * `resolvePanelWorkspace` 的第一个参数是**标签指向的会话 id**（新对话内容传 `null`）—— 不是标签 key。
 */
import { describe, expect, it } from 'vitest'

import {
  aliveTabs,
  browserTabKey,
  closeAllBrowserTabs,
  closePanelTab,
  commitDraftTab,
  ensureBrowserPanelTab,
  fileTabKey,
  focusTab,
  isPluginSideTabKey,
  isTabMounted,
  openPluginSideTab,
  pluginSideTabKey,
  renamePluginSideTab,
  reorderPanelTab,
  resolvePanelGitWorkspace,
  resolvePanelWorkspace,
  resolveTerminalCwd,
  resetBrowserTabsForNewSession,
  restoreTerminals,
  retargetPanelWorkspace,
  sameDiffTab,
  syncBrowserTabs,
  shouldRefreshPanelGit,
  withoutMounted,
  type FilePanelTab,
  type PanelSession
} from './panel-session'

const workspaces = [
  { id: 'w-a', path: 'D:/a' },
  { id: 'w-b', path: 'D:/b' }
]
const conversations = [{ id: 'c-a', workspaceId: 'w-a' }]

describe('restoreTerminals', () => {
  const tab = { id: 'term-a', cwd: '/work', shellId: null }
  it('恢复时打开第一条，重复响应不重复建标签', () => {
    const next = restoreTerminals(panel({ sideTab: null, terminals: [] }), [tab])
    expect(next.sideTab).toBe('terminal:term-a')
    expect(next.terminals).toEqual([{ ...tab, resume: true }])
    expect(restoreTerminals(next, [tab])).toBe(next)
  })
  it('清单迟到时保留用户刚开的终端和当前焦点', () => {
    const current = { ...tab, id: 'term-b' }
    const next = restoreTerminals(panel({ sideTab: 'terminal:term-b', terminals: [current] }), [tab, current])
    expect(next.sideTab).toBe('terminal:term-b')
    expect(next.terminals).toEqual([{ ...current, resume: true }, { ...tab, resume: true }])
  })
  it('清单里消失的终端不自动关标签（连接断开后要留着按 Enter 重连）', () => {
    const pending = { ...tab, id: 'term-b' }
    const base = panel({ sideTab: 'terminal:term-a', terminals: [tab, pending], tabOrder: ['terminal:term-a', 'terminal:term-b'] })
    const restored = restoreTerminals(base, [tab, pending])
    const next = restoreTerminals(restored, [])
    expect(next.terminals).toEqual([{ ...tab, resume: true }, { ...pending, resume: true }])
    expect(next.sideTab).toBe('terminal:term-a')
    expect(next.tabOrder).toEqual(['terminal:term-a', 'terminal:term-b'])
  })
  it('主 Agent 新拉起的 CLI Agent 终端自动切过去（侧栏正停在别的标签）', () => {
    const agentTab = { ...tab, id: 'term-agent', agentId: 'claude' }
    const base = panel({ sideTab: 'files', terminals: [tab], tabOrder: ['files', 'terminal:term-a'] })
    const next = restoreTerminals(base, [tab, agentTab], { focusAgentTerminals: true })
    expect(next.sideTab).toBe('terminal:term-agent')
    expect(next.tabOrder).toContain('terminal:term-agent')
    expect(next.terminals).toEqual([{ ...tab, resume: true }, { ...agentTab, resume: true }])
  })
  it('新补进来的普通终端不抢焦点', () => {
    const plain = { ...tab, id: 'term-plain' }
    const base = panel({ sideTab: 'files', terminals: [tab] })
    const next = restoreTerminals(base, [tab, plain], { focusAgentTerminals: true })
    expect(next.sideTab).toBe('files')
    expect(next.terminals).toContainEqual({ ...plain, resume: true })
  })
  it('首次恢复和补回已有终端不切走焦点（只有开启 focusAgentTerminals 才切）', () => {
    const agentTab = { ...tab, id: 'term-agent', agentId: 'claude' }
    const base = panel({ sideTab: 'files', terminals: [] })
    expect(restoreTerminals(base, [agentTab]).sideTab).toBe('files')
    const restored = restoreTerminals(base, [agentTab], { focusAgentTerminals: true })
    expect(restored.sideTab).toBe('terminal:term-agent')
    // 同一个终端已在现场，重复恢复原样返回（不会反复聚焦 / 造新对象）
    expect(restoreTerminals(restored, [agentTab], { focusAgentTerminals: true })).toBe(restored)
  })
})

/** `retargetPanelWorkspace`：换工作区只改归属，终端一个不落（PTY 不重开） */
describe('retargetPanelWorkspace', () => {
  it('换工作区后终端原样留着，只改 workspaceId / cwd', () => {
    const base = panel({
      terminals: [{ id: 'term-1', shellId: null, cwd: 'D:/a' }],
      tabOrder: ['terminal:term-1'],
      sideTab: 'terminal:term-1'
    })
    const next = retargetPanelWorkspace(base, 'w-b', 'D:/b')
    expect(next.workspaceId).toBe('w-b')
    expect(next.cwd).toBe('D:/b')
    // 终端自己的 cwd 不变（已经在旧目录里跑起来了，不能跟着换）
    expect(next.terminals).toEqual([{ id: 'term-1', shellId: null, cwd: 'D:/a' }])
    expect(next.sideTab).toBe('terminal:term-1')
  })

  it('归属没变时原样返回（不造无谓的新对象 / 不多渲染一轮）', () => {
    const base = panel({ workspaceId: 'w-a', cwd: 'D:/a' })
    expect(retargetPanelWorkspace(base, 'w-a', 'D:/a')).toBe(base)
  })
})

describe('resolvePanelWorkspace', () => {
  it('会话自己的工作区优先于现场已有 / 当前选中', () => {
    expect(resolvePanelWorkspace('c-a', 'w-b', conversations, workspaces, 'w-b')).toEqual({
      workspaceId: 'w-a',
      cwd: 'D:/a'
    })
  })

  it('没有对应会话（新对话内容）时用现场已有的工作区', () => {
    expect(resolvePanelWorkspace(null,'w-b', conversations, workspaces, 'w-a')).toEqual({
      workspaceId: 'w-b',
      cwd: 'D:/b'
    })
  })

  it('现场还没有工作区时回落到当前选中', () => {
    expect(resolvePanelWorkspace(null,'', conversations, workspaces, 'w-a')).toEqual({
      workspaceId: 'w-a',
      cwd: 'D:/a'
    })
  })

  it('工作区列表还没到达时 cwd 为 null（等列表到了再补算）', () => {
    expect(resolvePanelWorkspace(null,'w-a', conversations, [], 'w-a')).toEqual({
      workspaceId: 'w-a',
      cwd: null
    })
  })

  /**
   * 刷新后仍打不开终端的另一半原因：现场 / 持久化的 `activeWorkspaceId` 指向**已被删掉**
   * 的工作区。优先级最高的候选不在清单里时，必须退到
   * 下一个仍在清单里的候选，否则补算永远得不到路径。
   */
  it('现场里的工作区已被删除时退到当前选中（拿得到目录）', () => {
    expect(resolvePanelWorkspace(null,'w-deleted', conversations, workspaces, 'w-a')).toEqual({
      workspaceId: 'w-a',
      cwd: 'D:/a'
    })
  })

  it('会话工作区已被删除时同样退到下一个仍在清单里的候选', () => {
    const staleConversations = [{ id: 'c-x', workspaceId: 'w-deleted' }]
    expect(resolvePanelWorkspace('c-x', '', staleConversations, workspaces, 'w-b')).toEqual({
      workspaceId: 'w-b',
      cwd: 'D:/b'
    })
  })

  it('候选全都不在清单里时保留最高优先级的 id，cwd 为空', () => {
    expect(resolvePanelWorkspace(null,'w-x', conversations, workspaces, 'w-y')).toEqual({
      workspaceId: 'w-x',
      cwd: null
    })
  })
})

describe('resolvePanelGitWorkspace', () => {
  it('切换会话时优先按当前面板的工作区查 Git', () => {
    expect(resolvePanelGitWorkspace('w-a', 'w-b', workspaces)).toEqual({
      workspaceId: 'w-a',
      cwd: 'D:/a'
    })
  })

  it('面板现场尚无工作区时回退到全局选中项', () => {
    expect(resolvePanelGitWorkspace('', 'w-b', workspaces)).toEqual({
      workspaceId: 'w-b',
      cwd: 'D:/b'
    })
  })
})

describe('shouldRefreshPanelGit', () => {
  const scope = { panelKey: 'chat:7', conversationId: 'c-a', workspaceId: 'w-a', cwd: 'D:/a' }

  it('首次显示或从侧栏 / 标签切到正在生成的会话也要刷新', () => {
    expect(shouldRefreshPanelGit(null, scope, true)).toBe(true)
    expect(shouldRefreshPanelGit({ ...scope, panelKey: 'chat:8', conversationId: 'c-b' }, scope, true)).toBe(true)
  })

  it('同一标签换了会话、草稿落位以及工作区变化时都刷新', () => {
    expect(shouldRefreshPanelGit({ ...scope, conversationId: 'c-b' }, scope, true)).toBe(true)
    expect(shouldRefreshPanelGit({ ...scope, conversationId: null }, scope, true)).toBe(true)
    expect(shouldRefreshPanelGit(scope, { ...scope, workspaceId: 'w-b' }, true)).toBe(true)
    expect(shouldRefreshPanelGit(scope, { ...scope, cwd: 'D:/moved' }, true)).toBe(true)
  })

  it('同会话开始 / 持续生成不加刷，轮末仍刷新', () => {
    expect(shouldRefreshPanelGit(scope, { ...scope }, true)).toBe(false)
    expect(shouldRefreshPanelGit(scope, { ...scope }, false)).toBe(true)
  })

  it('工具标签或无目录时不查，目录就绪后补刷', () => {
    expect(shouldRefreshPanelGit(scope, { ...scope, panelKey: null }, false)).toBe(false)
    expect(shouldRefreshPanelGit(scope, { ...scope, workspaceId: '' }, false)).toBe(false)
    expect(shouldRefreshPanelGit(scope, { ...scope, cwd: null }, false)).toBe(false)
    expect(shouldRefreshPanelGit({ ...scope, cwd: null }, scope, true)).toBe(true)
  })
})

/** 文件树与源码管理现在是各自独立的侧栏标签。 */
describe('files and Git are separate side panel tabs', () => {
  it('挂出 Git 不会连带挂出文件树，两颗标签各自独立', () => {
    const next = focusTab(panel({}), 'git')
    expect(next.gitMounted).toBe(true)
    expect(next.filesMounted).toBe(false)
    expect(next.sideTab).toBe('git')
    expect(aliveTabs(next)).toEqual(['git'])
    expect(isTabMounted(next, 'files')).toBe(false)
    expect(isTabMounted(next, 'git')).toBe(true)
  })

  it('关闭 Git 只清自己的标记，文件树不受影响', () => {
    const mounted = focusTab(panel({}), 'git')
    const withFiles = focusTab(mounted, 'files')
    const next = withoutMounted(withFiles, 'git')
    expect(next.gitMounted).toBe(false)
    expect(next.filesMounted).toBe(true)
    expect(aliveTabs(next)).toEqual(['files'])
  })

  it('Git 与文件在 tabOrder 里各占一条，不再互相归一', () => {
    const p = panel({
      gitMounted: true,
      filesMounted: true,
      tabOrder: ['git', 'files']
    })
    const next = focusTab(p, 'files')
    expect(next.tabOrder).toEqual(['git', 'files'])
    expect(aliveTabs(next)).toEqual(['git', 'files'])
  })
})

/**
 * 文件 / diff 标签：key 是身份不是地址，重命名只改登记表里的 path，key 不变。
 */
describe('document tabs are dynamic peer tabs', () => {
  const tab = (id: string, path: string): FilePanelTab => ({
    id, path, viewMode: 'edit', content: '', savedContent: '', loading: false,
    saving: false, mediaUrl: null, mediaLoading: false, error: null
  })

  it('挂出的文件标签出现在 aliveTabs / isTabMounted 里', () => {
    const p = panel({ fileTabs: [tab('file-1', 'src/a.ts')] })
    const key = fileTabKey('file-1')
    const next = focusTab(p, key)
    expect(next.sideTab).toBe(key)
    expect(isTabMounted(next, key)).toBe(true)
    expect(aliveTabs(next)).toEqual([key])
  })

  it('两颗文件标签各自独立，同 path 复用由 Provider 保证（这里只验证 key 不撞）', () => {
    const p = panel({
      fileTabs: [tab('file-1', 'src/a.ts'), tab('file-2', 'src/b.ts')]
    })
    expect(aliveTabs(p)).toEqual([fileTabKey('file-1'), fileTabKey('file-2')])
  })

  it('diff 标签用 diff: 前缀，与文件标签不撞', () => {
    const p = panel({ fileTabs: [{ ...tab('diff-1', 'src/a.ts'), diff: { staged: false, deleted: false, hunks: null, diffText: null } }] })
    expect(aliveTabs(p)).toEqual(['diff:diff-1'])
    // 同 id 但前缀不同 → 不是同一颗标签（实际 id 来自同一自增源，不会真撞）
    expect(isTabMounted(p, 'file:file-1')).toBe(false)
    expect(isTabMounted(p, 'diff:diff-1')).toBe(true)
  })

  /**
   * 防回归：关掉「源码管理」不能把还挂着的「文件」也从顺序表里删掉。
   *
   * 删了的话它就成了「没记过顺序」的标签（`orderTabs` 把这类排到最后），此后新开的
   * 文件 / 终端标签 index 是 0，会**跳到它前面**（用户报：「打开文件跑现有标签前面去了」）。
   */
  it('关掉 git 后，还挂着的文件仍留在顺序表里，新开的标签排在它后面', () => {
    const p = panel({
      filesMounted: true,
      gitMounted: true,
      sideTab: 'files',
      tabOrder: ['files', 'git']
    })
    const closed = closePanelTab(p, 'git')
    expect(closed.tabOrder).toEqual(['files'])
    // 关的不是正看着的那颗 → 焦点不动
    expect(closed.sideTab).toBe('files')

    const key = fileTabKey('file-1')
    const opened = focusTab({ ...closed, fileTabs: [tab('file-1', 'src/a.ts')] }, key)
    expect(aliveTabs(opened)).toEqual(['files', key])
  })
})

/**
 * 标签条拖拽重排：顺序真源是 `tabOrder`，但下标的基准必须是**当前挂着的标签**。
 */
describe('reorderPanelTab', () => {
  const term = (id: string) => ({ id, shellId: null, cwd: 'D:/a' })

  it('拖到某颗标签之前 / 之后：落在它旁边', () => {
    const p = panel({ terminals: [term('1'), term('2')], tabOrder: ['terminal:1', 'terminal:2', 'files'], filesMounted: true })
    expect(aliveTabs(reorderPanelTab(p, 'files', 'terminal:1', 'before'))).toEqual([
      'files',
      'terminal:1',
      'terminal:2'
    ])
    expect(aliveTabs(reorderPanelTab(p, 'terminal:1', 'terminal:2', 'after'))).toEqual([
      'terminal:2',
      'terminal:1',
      'files'
    ])
  })

  it('拖到自己身上什么都不做（返回同一份现场，不触发重渲染）', () => {
    const p = panel({ terminals: [term('1')], tabOrder: ['terminal:1'] })
    expect(reorderPanelTab(p, 'terminal:1', 'terminal:1', 'before')).toBe(p)
  })

  it('重排顺带清掉已关标签留下的陈旧 key', () => {
    const moved = reorderPanelTab(
      panel({ terminals: [term('1'), term('2')], tabOrder: ['file:9', 'terminal:1', 'terminal:2'] }),
      'terminal:2',
      'terminal:1',
      'before'
    )
    // 陈旧 key（file:9 的标签早就关了）不参与排序，也不该留在新顺序里
    expect(moved.tabOrder).toEqual(['terminal:2', 'terminal:1'])
  })
})

/**
 * `resolveTerminalCwd` 的回归用例。
 *
 * 这条测试在防「刷新后点终端打不开 / 快捷命令 5 秒超时」：现场里缓存了 `cwd: null`
 * （首屏工作区列表还没到就建了现场）时，**点终端那一刻必须按最新数据重算**，不能拿
 * 这个空值把点击吞掉；真没有可用目录时必须返回 `null`，让调用方明确报错而不是静默。
 */
describe('resolveTerminalCwd', () => {
  it('现场 cwd 为空、列表已到：用最新数据解析出目录（刷新后点终端的主力场景）', () => {
    expect(resolveTerminalCwd(null,'w-a', null, conversations, workspaces, 'w-a')).toEqual({
      workspaceId: 'w-a',
      cwd: 'D:/a'
    })
  })

  it('会话自己的工作区优先于现场 / 当前选中', () => {
    expect(resolveTerminalCwd('c-a', 'w-b', 'D:/b', conversations, workspaces, 'w-b')).toEqual({
      workspaceId: 'w-a',
      cwd: 'D:/a'
    })
  })

  it('解析不到新路径时退回现场里已有的 cwd（保留现场归属）', () => {
    expect(resolveTerminalCwd(null,'w-a', 'D:/mine', conversations, [], 'w-a')).toEqual({
      workspaceId: 'w-a',
      cwd: 'D:/mine'
    })
  })

  it('现场和列表都没有可用目录时返回 null（调用方必须当失败提示）', () => {
    expect(resolveTerminalCwd(null,'w-x', null, conversations, workspaces, 'w-y')).toBeNull()
  })
})

/** 一份空白现场，按需覆盖几个字段 */
function panel(overrides: Partial<PanelSession>): PanelSession {
  return {
    id: 'panel-x',
    workspaceId: 'w-a',
    cwd: 'D:/a',
    sideTab: null,
    lastSideTab: null,
    tabOrder: [],
    terminals: [],
    filesMounted: false,
    gitMounted: false,
    fileTabs: [] as FilePanelTab[],
    browserTabs: [],
    previewMounted: false,
    gitChanges: null,
    gitBranch: null,
    ...overrides
  }
}

/**
 * `sameDiffTab` 是「同一份 diff 只留一颗」的判据（2026-12 用户报「同一个文件的 diff
 * 越点越多」）。同路径 + 同一侧命中；提交 diff 按 hash 区分；普通文件标签不参与。
 */
describe('sameDiffTab', () => {
  const diffTab = (id: string, path: string, diff: FilePanelTab['diff']): FilePanelTab => ({
    id,
    path,
    diff,
    viewMode: 'edit',
    content: '',
    savedContent: '',
    loading: false,
    saving: false,
    mediaUrl: null,
    mediaLoading: false,
    error: null
  })
  const plainDiff = (staged: boolean): NonNullable<FilePanelTab['diff']> => ({
    staged,
    deleted: false,
    hunks: null,
    diffText: null
  })

  it('子仓库同路径同侧的 diff 互相独立', () => {
    const session = panel({ fileTabs: ['api', 'web'].map(repo =>
      diffTab(repo, 'src/a.ts', { ...plainDiff(false), repo })) })
    expect(sameDiffTab(session, 'src/a.ts', false, undefined, 'web')?.id).toBe('web')
    expect(sameDiffTab(session, 'src/a.ts', false)).toBeUndefined()
  })

  it('同路径同侧的 diff 命中已有标签', () => {
    const session = panel({ fileTabs: [diffTab('diff-1', 'src/a.ts', plainDiff(false))] })
    expect(sameDiffTab(session, 'src/a.ts', false)?.id).toBe('diff-1')
  })

  it('暂存 / 未暂存是两份不同的 diff，各自命中自己那颗', () => {
    const session = panel({ fileTabs: [diffTab('diff-1', 'src/a.ts', plainDiff(false))] })
    expect(sameDiffTab(session, 'src/a.ts', true)).toBeUndefined()
    expect(sameDiffTab(session, 'src/a.ts', false)?.id).toBe('diff-1')
  })

  it('提交 diff 按 hash 区分，不与工作区 diff 互串', () => {
    const commit = { hash: 'abc123', short: 'abc123', label: 'fix: x' }
    const session = panel({
      fileTabs: [diffTab('diff-2', 'src/a.ts', { ...plainDiff(false), commit })]
    })
    expect(sameDiffTab(session, 'src/a.ts', false, 'abc123')?.id).toBe('diff-2')
    expect(sameDiffTab(session, 'src/a.ts', false, 'def456')).toBeUndefined()
    expect(sameDiffTab(session, 'src/a.ts', false)).toBeUndefined()
  })

  it('普通文件标签不参与 diff 复用（文件视图与 diff 视图分开）', () => {
    const session = panel({ fileTabs: [diffTab('file-1', 'src/a.ts', undefined)] })
    expect(sameDiffTab(session, 'src/a.ts', false)).toBeUndefined()
    expect(sameDiffTab(panel({ fileTabs: [] }), 'src/a.ts', false)).toBeUndefined()
  })
})
/**
 * 临时文件草稿落盘：保存成功后同一颗标签（或已有同路径标签）要接住内容，
 * 别留下重复标签或让草稿继续指着空路径。
 */
describe('commitDraftTab', () => {
  const plainTab = (id: string, path: string, extra: Partial<FilePanelTab> = {}): FilePanelTab => ({
    id,
    path,
    viewMode: 'edit',
    content: '',
    savedContent: '',
    loading: false,
    saving: false,
    mediaUrl: null,
    mediaLoading: false,
    error: null,
    ...extra
  })

  it('目标路径没开标签时原地转成真实文件标签，key 不变', () => {
    const draft = plainTab('file-1', '', { draft: { name: '未命名.txt', dir: 'notes' }, content: 'hello' })
    const session = panel({
      fileTabs: [draft],
      tabOrder: ['file:file-1'],
      sideTab: 'file:file-1'
    })
    const next = commitDraftTab(session, 'file:file-1', 'notes/a.txt', 'hello')
    expect(next.fileTabs).toHaveLength(1)
    expect(next.fileTabs[0]).toMatchObject({
      id: 'file-1',
      path: 'notes/a.txt',
      content: 'hello',
      savedContent: 'hello'
    })
    expect(next.fileTabs[0].draft).toBeUndefined()
    expect(next.sideTab).toBe('file:file-1')
    expect(next.tabOrder).toEqual(['file:file-1'])
  })

  it('目标路径已有标签时合并内容并移除草稿标签', () => {
    const existing = plainTab('file-2', 'notes/a.txt', { content: 'old', savedContent: 'old' })
    const draft = plainTab('file-1', '', { draft: { name: '未命名.txt' }, content: 'new' })
    const session = panel({
      fileTabs: [draft, existing],
      tabOrder: ['file:file-1', 'file:file-2'],
      sideTab: 'file:file-1'
    })
    const next = commitDraftTab(session, 'file:file-1', 'notes/a.txt', 'new')
    expect(next.fileTabs.map((t) => t.id)).toEqual(['file-2'])
    expect(next.fileTabs[0]).toMatchObject({ content: 'new', savedContent: 'new' })
    expect(next.sideTab).toBe('file:file-2')
    expect(next.tabOrder).toEqual(['file:file-2'])
  })

  it('找不到草稿标签时原样返回', () => {
    const session = panel({ fileTabs: [plainTab('file-1', 'src/a.ts')] })
    expect(commitDraftTab(session, 'file:file-1', 'src/b.ts', 'x')).toBe(session)
  })
})

/**
 * 浏览器标签：多颗侧栏标签与引擎页面清单（`state.tabs`）双向对账的回归用例。
 *
 * 防的是「新建引擎页面侧栏不补标签 / 关闭页面后留下死标签 / Agent 切页把用户焦点抢走 /
 * 占位标签一直绑不上引擎页面」几类问题；全部走纯函数，不连接浏览器。
 */
describe('syncBrowserTabs', () => {
  const engine = (id: number, title = '', url = 'about:blank') => ({ id, title, url })
  const createId = () => {
    let n = 0
    return () => `new-${++n}`
  }

  it('占位标签优先绑定 activeTab，聚焦不变', () => {
    const session = panel({
      sideTab: 'files',
      filesMounted: true,
      browserTabs: [{ id: 'b-1', engineTabId: null, title: '', url: '' }],
      tabOrder: ['files', 'browser:b-1']
    })
    const next = syncBrowserTabs(
      session,
      [engine(1, 'One', 'https://one.test'), engine(2, 'Two', 'https://two.test')],
      { activeTab: 2, createId: createId() }
    )
    expect(next.browserTabs).toEqual([
      { id: 'b-1', engineTabId: 2, title: 'Two', url: 'https://two.test' },
      { id: 'new-1', engineTabId: 1, title: 'One', url: 'https://one.test' }
    ])
    // 不抢焦点：用户还停在文件标签上
    expect(next.sideTab).toBe('files')
    expect(aliveTabs(next)).toEqual(['files', 'browser:b-1', 'browser:new-1'])
  })

  it('引擎新增页面自动补侧栏标签，标题 / URL 变化就地更新', () => {
    const session = panel({
      browserTabs: [{ id: 'b-1', engineTabId: 1, title: 'Old', url: 'https://old.test' }],
      tabOrder: ['browser:b-1'],
      sideTab: 'browser:b-1'
    })
    const next = syncBrowserTabs(
      session,
      [engine(1, 'New', 'https://new.test'), engine(2, 'Two', 'https://two.test')],
      { createId: createId(), focusNew: true }
    )
    expect(next.sideTab).toBe('browser:new-1')
    expect(next.browserTabs[0]).toMatchObject({ title: 'New', url: 'https://new.test' })
    expect(next.browserTabs[1]).toMatchObject({
      id: 'new-1',
      engineTabId: 2,
      title: 'Two'
    })
  })

  it('followActive 切活动页时把正在看浏览器的焦点切到对应标签', () => {
    const session = panel({
      browserTabs: [
        { id: 'b-1', engineTabId: 1, title: 'One', url: 'https://one.test' },
        { id: 'b-2', engineTabId: 2, title: 'Two', url: 'https://two.test' }
      ],
      tabOrder: ['browser:b-1', 'browser:b-2'],
      sideTab: 'browser:b-1'
    })
    const next = syncBrowserTabs(
      session,
      [engine(1, 'One', 'https://one.test'), engine(2, 'Two', 'https://two.test')],
      { activeTab: 2, followActive: true }
    )
    expect(next.sideTab).toBe('browser:b-2')
  })

  it('followActive 新增活动页时自动切到新补出的浏览器标签', () => {
    const session = panel({
      browserTabs: [{ id: 'b-1', engineTabId: 1, title: 'One', url: 'https://one.test' }],
      tabOrder: ['browser:b-1'],
      sideTab: 'browser:b-1'
    })
    const next = syncBrowserTabs(
      session,
      [engine(1, 'One', 'https://one.test'), engine(2, 'Two', 'https://two.test')],
      { activeTab: 2, followActive: true, createId: createId() }
    )
    expect(next.sideTab).toBe('browser:new-1')
  })

  it('followActive 在用户停在文件标签时不抢焦点', () => {
    const session = panel({
      filesMounted: true,
      browserTabs: [
        { id: 'b-1', engineTabId: 1, title: 'One', url: 'https://one.test' },
        { id: 'b-2', engineTabId: 2, title: 'Two', url: 'https://two.test' }
      ],
      tabOrder: ['files', 'browser:b-1', 'browser:b-2'],
      sideTab: 'files'
    })
    const next = syncBrowserTabs(
      session,
      [engine(1, 'One', 'https://one.test'), engine(2, 'Two', 'https://two.test')],
      { activeTab: 2, followActive: true }
    )
    expect(next).toBe(session)
    expect(next.sideTab).toBe('files')
  })

  it('未要求 followActive 时活动页变化不抢焦点', () => {
    const session = panel({
      browserTabs: [
        { id: 'b-1', engineTabId: 1, title: 'One', url: 'https://one.test' },
        { id: 'b-2', engineTabId: 2, title: 'Two', url: 'https://two.test' }
      ],
      tabOrder: ['browser:b-1', 'browser:b-2'],
      sideTab: 'browser:b-1'
    })
    const next = syncBrowserTabs(
      session,
      [engine(1, 'One', 'https://one.test'), engine(2, 'Two', 'https://two.test')],
      { activeTab: 2 }
    )
    expect(next).toBe(session)
    expect(next.sideTab).toBe('browser:b-1')
  })

  it('引擎关闭页面时移除对应侧栏标签，焦点退到剩余最后一个', () => {
    const session = panel({
      browserTabs: [
        { id: 'b-1', engineTabId: 1, title: 'One', url: 'https://one.test' },
        { id: 'b-2', engineTabId: 2, title: 'Two', url: 'https://two.test' }
      ],
      tabOrder: ['browser:b-1', 'browser:b-2'],
      sideTab: 'browser:b-2'
    })
    const next = syncBrowserTabs(session, [engine(1, 'One', 'https://one.test')])
    expect(next.browserTabs.map((tab) => tab.id)).toEqual(['b-1'])
    expect(next.tabOrder).toEqual(['browser:b-1'])
    expect(next.sideTab).toBe('browser:b-1')
  })

  it('引擎页面全部关闭时清掉侧栏标签并收起面板', () => {
    const session = panel({
      filesMounted: false,
      browserTabs: [
        { id: 'b-1', engineTabId: 1, title: 'One', url: 'https://one.test' },
        { id: 'b-2', engineTabId: 2, title: 'Two', url: 'https://two.test' }
      ],
      tabOrder: ['browser:b-1', 'browser:b-2'],
      sideTab: 'browser:b-2'
    })
    const next = syncBrowserTabs(session, [])
    expect(next.browserTabs).toEqual([])
    expect(next.tabOrder).toEqual([])
    expect(next.sideTab).toBeNull()
  })

  it('清单没变时原样返回，避免无谓提交重渲染', () => {
    const session = panel({
      browserTabs: [{ id: 'b-1', engineTabId: 1, title: 'One', url: 'https://one.test' }],
      tabOrder: ['browser:b-1'],
      sideTab: 'browser:b-1'
    })
    expect(syncBrowserTabs(session, [engine(1, 'One', 'https://one.test')])).toBe(session)
  })
})

describe('ensureBrowserPanelTab / closeAllBrowserTabs', () => {
  it('没有浏览器标签时建一颗占位并聚焦；已有则聚焦最后一颗', () => {
    const first = ensureBrowserPanelTab(panel({}), () => 'b-1')
    expect(first.browserTabs).toEqual([{ id: 'b-1', engineTabId: null, title: '', url: '' }])
    expect(first.sideTab).toBe('browser:b-1')
    expect(first.tabOrder).toEqual(['browser:b-1'])

    const second = ensureBrowserPanelTab(
      { ...first, browserTabs: [...first.browserTabs, { id: 'b-2', engineTabId: 2, title: 'Two', url: '' }] },
      () => 'should-not-use'
    )
    expect(second.browserTabs).toHaveLength(2)
    expect(second.sideTab).toBe('browser:b-2')
  })

  it('全部关闭时清掉标签并切到剩余标签', () => {
    const session = panel({
      filesMounted: true,
      tabOrder: ['files', 'browser:b-1'],
      sideTab: 'browser:b-1',
      browserTabs: [{ id: 'b-1', engineTabId: 1, title: '', url: '' }]
    })
    const next = closeAllBrowserTabs(session)
    expect(next.browserTabs).toEqual([])
    expect(next.tabOrder).toEqual(['files'])
    expect(next.sideTab).toBe('files')
  })

  it('草稿转正式会话时收敛成一颗占位标签并保留焦点', () => {
    const session = panel({
      browserTabs: [
        { id: 'b-1', engineTabId: 1, title: 'One', url: 'https://one.test' },
        { id: 'b-2', engineTabId: 2, title: 'Two', url: 'https://two.test' }
      ],
      tabOrder: ['browser:b-1', 'browser:b-2'],
      sideTab: 'browser:b-1'
    })
    const next = resetBrowserTabsForNewSession(session)
    expect(next.browserTabs).toEqual([{ id: 'b-1', engineTabId: null, title: '', url: '' }])
    expect(next.sideTab).toBe('browser:b-1')
    expect(next.tabOrder).toEqual(['browser:b-1'])
  })
})

/**
 * 防回归：插件 SidePanel 标签走 `plugin-view:` 前缀。
 * 绝不能落进 `focusTab` 末尾的 `withMounted`（否则点开插件标签会把 gitMounted 置 true、
 * 把标签开在源代码管理页后面）；去重必须键序无关且保留动态改过的标题。
 */
describe('插件 SidePanel 标签现场', () => {
  it('打开时只挂出插件标签并展开面板，不误开 git / files 标记', () => {
    const base = panel({})
    const { panel: next, key } = openPluginSideTab(base, {
      pluginId: 'p1',
      surfaceId: 'viewer',
      label: '报表',
      params: { workspaceId: 'w-a', path: 'a.pptx' }
    })
    expect(isPluginSideTabKey(key)).toBe(true)
    expect(next.sideTab).toBe(key)
    expect(next.filesMounted).toBe(false)
    expect(next.gitMounted).toBe(false)
    expect(isTabMounted(next, key)).toBe(true)
    expect(aliveTabs(next)).toContain(key)
  })

  it('params 键序无关去重并保留 setTitle 标题；不同 params 或 newInstance 另开', () => {
    const first = openPluginSideTab(panel({}), {
      pluginId: 'p1', surfaceId: 's', label: '第一页', params: { a: 1, b: 2 }
    })
    const renamed = renamePluginSideTab(first.panel, first.key, '动态标题 2/5')
    expect(renamed.pluginTabs?.[0]?.label).toBe('动态标题 2/5')
    expect(renamePluginSideTab(renamed, first.key, '动态标题 2/5')).toBe(renamed)

    const again = openPluginSideTab(renamed, {
      pluginId: 'p1', surfaceId: 's', label: '第二页', params: { b: 2, a: 1 }
    })
    expect(again.key).toBe(first.key)
    expect(again.panel.pluginTabs).toHaveLength(1)
    expect(again.panel.pluginTabs?.[0]?.label).toBe('动态标题 2/5')

    const otherParams = openPluginSideTab(again.panel, {
      pluginId: 'p1', surfaceId: 's', label: '另一份', params: { a: 2 }
    })
    expect(otherParams.key).not.toBe(first.key)
    const forced = openPluginSideTab(otherParams.panel, {
      pluginId: 'p1', surfaceId: 's', label: '强制新开', params: { a: 1, b: 2 }, newInstance: true
    })
    expect(forced.panel.pluginTabs).toHaveLength(3)
    expect(new Set(forced.panel.pluginTabs?.map((t) => pluginSideTabKey(t.id))).size).toBe(3)
  })

  it('关闭当前插件标签后清掉 tabOrder 并把焦点交回剩余标签', () => {
    const one = openPluginSideTab(panel({}), { pluginId: 'p1', surfaceId: 's', label: 'A' })
    const two = openPluginSideTab(one.panel, { pluginId: 'p1', surfaceId: 's', label: 'B', params: { n: 1 } })
    const closed = closePanelTab(two.panel, two.key)
    expect(closed.pluginTabs).toHaveLength(1)
    expect(closed.tabOrder).not.toContain(two.key)
    expect(closed.sideTab).toBe(one.key)
    const allClosed = closePanelTab(closed, one.key)
    expect(allClosed.pluginTabs).toHaveLength(0)
    expect(allClosed.sideTab).toBeNull()
  })
})
