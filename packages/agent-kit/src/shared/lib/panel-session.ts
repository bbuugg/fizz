/**
 * 会话面板现场（终端 / 工作区文件 / 源代码管理）的**类型与纯函数**。
 *
 * 从 `shared/hooks/use-app-context` 抽出来的：Provider 只负责持有状态，
 * 这些类型与推导函数被 `features/*` 直接引用 —— 留在 Provider 文件里会让
 * 「领域组件」依赖「应用装配层」，拆包时方向是反的（见 docs/architecture/frontend-split.md）。
 *
 * 这里**只有纯函数**，不 import react、不碰任何 store。
 *
 * ## 现场按**标签 key** 存
 *
 * `PanelSession` 的 key 是主区域那颗标签的 key（`panel-store` 的标签身份），不是会话 id：
 * 现场属于标签，标签活着现场就在。新对话内容发出第一条消息只是换了个指向，key 不变，
 * 所以终端 / 文件现场原地不动。会话 id 相关的事（归属哪个工作区、面板宽度、输入草稿的
 * 存档键）另走 `conversationId`，见各函数的参数说明。
 */

/**
 * 面板里「种类固定」的标签：工作区文件 / 源代码管理 / 容器预览。
 *
 * 终端 / 浏览器**不在此列**：一个会话可以开多条终端、多颗浏览器标签，每颗都有自己的 key
 * （见 `terminalTabKey` / `browserTabKey`）—— 若把它们塞进这个联合，多颗标签就会撞成
 * 同一个 key。
 *
 * `preview` 只有**容器型项目**的会话才挂得出来（顶栏那颗按钮也只在那种项目下出现）：
 * 一个项目一条预览，跟着工作区走，不按会话区分。
 */
export type SideTabKey = 'files' | 'git' | 'preview'

/** 面板标签的**实际 key**：`files` / `git` 就是自身；每条终端是 `terminal:<id>` */
export type PanelTabKey = string

/** 终端标签 key 前缀（用来把终端标签和 files / git 区分开） */
const TERMINAL_TAB_PREFIX = 'terminal:'

/** 由终端标签 id 拼出它在面板里的 key */
export function terminalTabKey(id: string): string {
  return `${TERMINAL_TAB_PREFIX}${id}`
}

/** 这个面板 key 是不是终端标签 */
export function isTerminalTabKey(key: string | null | undefined): boolean {
  return typeof key === 'string' && key.startsWith(TERMINAL_TAB_PREFIX)
}

/**
 * 文件 / diff 标签 key 前缀。
 *
 * ⚠️ **key 是身份不是地址**：用不透明 id（`file-N`/`diff-N`），路径存在登记表里。
 * 用路径当 key 的话，重命名就要换 key → 组件重挂 → 未保存内容全丢（见 AGENTS.md 铁律）。
 */
const FILE_TAB_PREFIX = 'file:'
const DIFF_TAB_PREFIX = 'diff:'

export function fileTabKey(id: string): string { return `${FILE_TAB_PREFIX}${id}` }
export function diffTabKey(id: string): string { return `${DIFF_TAB_PREFIX}${id}` }
export function isFileTabKey(key: string | null | undefined): boolean {
  return typeof key === 'string' && key.startsWith(FILE_TAB_PREFIX)
}
export function isDiffTabKey(key: string | null | undefined): boolean {
  return typeof key === 'string' && key.startsWith(DIFF_TAB_PREFIX)
}

/** 文件 / diff 标签是「动态 key」：key 以 file:/diff: 开头 */
export function isDocumentTabKey(key: string | null | undefined): boolean {
  return isFileTabKey(key) || isDiffTabKey(key)
}

/**
 * 浏览器标签 key 前缀。
 *
 * ⚠️ 和终端 / 文件一样：**key 是身份不是地址**。用不透明 id（`browser-<随机>`）拼 key，
 * 真正对应的引擎 page id 记在 `BrowserPanelTab.engineTabId` 里。引擎重启后 page id 会从
 * 头分配，若直接把 page id 编进 key，重启就会和旧标签撞身份。
 */
const BROWSER_TAB_PREFIX = 'browser:'

export function browserTabKey(id: string): string { return `${BROWSER_TAB_PREFIX}${id}` }
export function isBrowserTabKey(key: string | null | undefined): boolean {
  return typeof key === 'string' && key.startsWith(BROWSER_TAB_PREFIX)
}

export function newBrowserTabId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return 'browser-' + Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
}

/**
 * 插件贡献在会话右侧 SidePanel 的标签 key 前缀。
 *
 * 与主区域插件标签的 `plugin:<n>` 分开命名空间；key 只含不透明 id，pluginId 与 params
 * 放在 `PluginSideTabEntry` 记录里（key 是身份不是地址）。
 */
const PLUGIN_SIDE_TAB_PREFIX = 'plugin-view:'

export function pluginSideTabKey(id: string): string { return `${PLUGIN_SIDE_TAB_PREFIX}${id}` }
export function isPluginSideTabKey(key: string | null | undefined): boolean {
  return typeof key === 'string' && key.startsWith(PLUGIN_SIDE_TAB_PREFIX)
}
export function newPluginSideTabId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12))
  return 'pv-' + Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
}

/**
 * 打开或聚焦一颗插件 SidePanel 标签：同 `pluginId + surfaceId + paramsKey`（且未要求
 * `newInstance`）时聚焦已有标签、不覆盖它当前的 label（保留 `setTitle` 改过的动态标题）；
 * 否则新建一颗挂到末尾并切过去（面板随之展开）。
 */
export function openPluginSideTab(
  panel: PanelSession,
  input: OpenPluginSideTabInput,
  createId: () => string = newPluginSideTabId
): { panel: PanelSession; key: string } {
  const current = panel.pluginTabs ?? []
  const wanted = pluginSideParamsKey(input.params)
  const existing = input.newInstance
    ? undefined
    : current.find(
        (t) =>
          t.pluginId === input.pluginId &&
          t.surfaceId === input.surfaceId &&
          pluginSideParamsKey(t.params) === wanted
      )
  if (existing) {
    const key = pluginSideTabKey(existing.id)
    return { panel: focusTab(panel, key), key }
  }
  const id = createId()
  const label = input.label.trim() || input.surfaceId
  const entry: PluginSideTabEntry = {
    id,
    pluginId: input.pluginId,
    surfaceId: input.surfaceId,
    label,
    ...(input.title ? { title: input.title } : {}),
    ...(input.icon ? { icon: input.icon } : {}),
    ...(input.params ? { params: input.params } : {})
  }
  const key = pluginSideTabKey(id)
  const next = focusTab({ ...panel, pluginTabs: [...current, entry] }, key)
  return { panel: next, key }
}

/** 插件经 `ctx.setTitle` 改侧栏标签短名；内容没变时原样返回同一引用避免白重渲染 */
export function renamePluginSideTab(
  panel: PanelSession,
  tabKey: string,
  label: string
): PanelSession {
  const nextLabel = label.trim()
  if (!nextLabel) return panel
  const current = panel.pluginTabs ?? []
  const target = current.find((t) => pluginSideTabKey(t.id) === tabKey)
  if (!target || target.label === nextLabel) return panel
  return {
    ...panel,
    pluginTabs: current.map((t) => (t.id === target.id ? { ...t, label: nextLabel } : t))
  }
}

export interface PluginSideTabEntry {
  /** 不透明 id；标签 key = pluginSideTabKey(id) */
  id: string
  pluginId: string
  surfaceId: string
  label: string
  title?: string
  /** 图标 data URI（可选；缺省由 ConversationTab 从清单查） */
  icon?: string
  params?: Record<string, string | number | boolean>
}

export interface OpenPluginSideTabInput {
  pluginId: string
  surfaceId: string
  label: string
  title?: string
  icon?: string
  params?: Record<string, string | number | boolean>
  /** 默认 false：同 pluginId + surfaceId + params 复用同一颗；true = 每次新开一颗 */
  newInstance?: boolean
}

/** 参数的稳定 key（键序无关）：判「是不是同一屏」用 */
export function pluginSideParamsKey(params?: Record<string, string | number | boolean>): string {
  if (!params) return ''
  const keys = Object.keys(params).sort()
  return JSON.stringify(keys.map((k) => [k, params[k]]))
}

/**
 * 一颗浏览器侧栏标签（对应引擎里一颗 Chromium page）。
 *
 * 引擎 `state.tabs` 是页面清单的真源；这里只是布局镜像：`engineTabId` 在引擎页面出现时
 * 绑定，标题 / URL 由引擎状态同步。`engineTabId: null` = 占位（浏览器还没启动 / 新标签
 * 尚未被引擎确认），实现上通常最多一颗。
 */
export interface BrowserPanelTab {
  /** 侧栏标签不透明 id（拼进 key；与引擎 tab id 解耦） */
  id: string
  /** 绑定的引擎标签 id；null = 占位 */
  engineTabId: number | null
  /** 最近同步到的页面标题（侧栏标签文案） */
  title: string
  /** 最近同步到的页面 URL（标签 tooltip） */
  url: string
}

/**
 * 一条终端标签：每条规定一条 PTY。
 * 一个会话可以开多条 —— 「执行命令」类快捷操作每次都新开一条，顶栏「选择终端」选谁开谁。
 *
 * 终端跑在**服务端那台机器**上：默认是宿主的本机 shell；容器型项目可以开**容器内**的
 * 终端（`containerWorkspaceId` 非空 → 服务端把 spawn 换成 `docker exec`）。
 * 连远端 SSH 主机的终端**不在这份面板里**：它在主区域占一个内容标签（`host:<hostId>`，
 * 见 `app/layout/tool-tabs.ts`），因为它必须能和对话标签并排、一起拖拽分屏。
 */
export interface TerminalTab {
  resume?: boolean
  sshHostId?: string
  /** 进程表、就绪桥和面板共享的跨端标识 */
  id: string
  /** 这条终端用的 shell（null = 跟随平台默认；容器终端不参与） */
  shellId: string | null
  /** 工作目录（建标签时定下，之后不变；默认是工作区根目录，「在终端中打开」可指定子目录；容器终端里是宿主路径，仅作展示） */
  cwd: string
  /**
   * 容器型项目的终端：目标**工作区 id**（服务端据此现算容器名并校验）。
   * 缺省 = 宿主本机终端。**不存容器名** —— `fizz-proj-<slug>` 这条约定只在服务端有一份。
   */
  containerWorkspaceId?: string
  /** 容器内 shell（缺省 `/bin/bash`）；只有容器终端有意义 */
  containerShell?: string
  /** CLI agent 终端：终端打开后自动运行这个目录 id 对应的 CLI agent */
  agentId?: string
}

export function newTerminalId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return 'term-' + Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
}

export function restoreTerminals(
  panel: PanelSession,
  tabs: TerminalTab[],
  options: { focusAgentTerminals?: boolean } = {}
): PanelSession {
  /**
   * 服务端清单只用来「补回」还在的终端，**不能反过来把清单里消失的标签关掉**：
   * 终端连接断开 / shell 退出时服务端会立刻回收会话，但终端组件是支持按 Enter 重连的
   * （见 `TerminalPanel` 的 exit 分支），把标签清掉用户就没法在原处重连了 —— 之前
   * `tab.resume && !live.has(tab.id)` 在这里自动关标签，表现就是「终端一断标签直接没了」。
   * 保留握手中的新标签同理。
   */
  const live = new Set(tabs.map(t => t.id))
  if (panel.terminals.some(t => !t.resume && live.has(t.id))) {
    panel = { ...panel, terminals: panel.terminals.map(t => live.has(t.id) ? { ...t, resume: true } : t) }
  }
  const added = tabs.filter(tab => !panel.terminals.some(t => t.id === tab.id))
  if (!added.length) return panel
  const next = { ...panel, terminals: [...panel.terminals, ...added.map(t => ({ ...t, resume: true }))] }
  /**
   * 主 Agent 拉起 CLI Agent（worker_start 等）时终端建在服务端，只能从这份清单补进来：
   * 新出现的 agent 终端要自动切过去，否则侧栏还停在文件 / 别的终端上，用户看不到它。
   * 只看本次新增的带 `agentId` 的标签 —— 用户自己点开的终端已经在 `terminals` 里，
   * 刷新后首次恢复也不会抢走已有焦点。
   */
  if (options.focusAgentTerminals) {
    const agentTab = [...added].reverse().find(t => t.agentId)
    if (agentTab) return focusTab(next, terminalTabKey(agentTab.id))
  }
  return panel.sideTab || panel.terminals.length ? next : focusTab(next, terminalTabKey(added[0].id))
}

/**
 * 一颗文件 / diff 标签的现场。
 *
 * 由 `FilePanelTab` 统一文件与 diff 两类：文件内容走 `content/savedContent`，diff 走
 * `diff` 子对象。两者共用同一条标签条与身份规则（不透明 id），但内容形态不同。
 */
export interface FilePanelTab {
  /** 标签 id（`file-N`/`diff-N`，全局自增），拼进 key；重命名不改它 */
  id: string
  /** 工作区相对路径（重命名 / 删除按它寻址；同 path 复用标签）。临时文件草稿为空串。 */
  path: string
  /**
   * 尚未落盘的临时文件草稿：内容只在内存里，保存时再选目录和文件名。
   * 草稿没有真实工作区路径（`path` 为空串），标签 id 仍用 `file-N`。
   */
  draft?: {
    name: string
    /** 另存为弹窗的默认目录（创建工作区相对路径；缺省 = 根目录） */
    dir?: string
  }
  /** diff 标签的元信息；文件标签没有 */
  diff?: {
    repo?: string
    staged: boolean
    deleted: boolean
    /** 工作区相对路径；Git diff 自身的 path 可能相对仓库根。 */
    openPath?: string
    hunks: unknown[] | null
    diffText: string | null
    commit?: { hash: string; short: string; label: string }
  }
  /** 文件标签的编辑 / 预览状态；diff 标签不用 */
  viewMode: 'preview' | 'edit'
  content: string
  savedContent: string
  loading: boolean
  saving: boolean
  mediaUrl: string | null
  mediaLoading: boolean
  error: string | null
}

/** 一个会话各自的「面板现场」（若干终端 + 工作区文件 + 源代码管理）。 */
export type PanelSession = {
  /** 面板实例 id（稳定；渲染 key 用它。现场的 map key = 标签 key，终生不变） */
  id: string
  /** 该会话所属工作区 */
  workspaceId: string
  /** 该工作区目录（无目录 = null，终端不可用） */
  cwd: string | null
  /**
   * 面板正显示哪个标签（null = 面板**收起**）。
   *
   * 收起不关标签：文件 / git 的挂出标记保持 true、终端标签也都还在，各自的 PTY 更还活着
   * —— 所以这里一个字段就替掉了原来的「三个 open 布尔」。
   */
  sideTab: PanelTabKey | null
  /** 收起前面看的那个标签：再展开时回到它（「门」按钮来回点不会丢现场） */
  lastSideTab: PanelTabKey | null
  /** 标签的**打开顺序**（标签条按它排）；新开的排到最后 */
  tabOrder: PanelTabKey[]
  /** 该会话开着的终端标签（顺序 = 打开顺序；数组里有它就等于「终端已挂出」） */
  terminals: TerminalTab[]
  /** 文件 / 源码管理是否已挂出（挂出 = 内容常驻） */
  filesMounted: boolean
  gitMounted: boolean
  /**
   * 打开的文件 / diff 标签（顺序 = 打开顺序；数组里有它就是「已挂出」）。
   *
   * 每个文件一颗平级 SidePanel 标签（仿终端的 `terminals`）。内容状态放在这里而非组件内，
   * 因为重命名 / 删除 / 关闭守卫 / 树高亮都要按 path 从外部寻址。
   */
  fileTabs: FilePanelTab[]
  /**
   * 打开的浏览器标签（顺序 = 打开顺序；数组里有它就是「已挂出」）。
   *
   * 每颗侧栏标签对应引擎里的一颗 Chromium page；引擎状态变化时由 `syncBrowserTabs`
   * 增删 / 绑定 / 更新标题。空数组 = 没有浏览器标签（连接由是否有标签驱动）。
   */
  browserTabs: BrowserPanelTab[]
  /**
   * 打开的插件 SidePanel 标签（可选以兼容旧测试夹具 / 旧快照；数组里有它就等于已挂出）。
   * 纯内存现场，与 `fileTabs` 一样刷新后不保留。
   */
  pluginTabs?: PluginSideTabEntry[]
  /** 容器型项目的预览面板是否已挂出（挂出 = webview 常驻，切标签不重载页面） */
  previewMounted: boolean
  /**
   * 该会话工作区的 git 改动数（null = 不是仓库 / 还没查到）—— 入口图标右上角的 badge。
   * 两个来源：面板开着时由面板回报；**任务结束**时由这里自己查一次（面板没开也要有数字）。
   */
  gitChanges: { count: number; truncated: boolean } | null
  /**
   * 该会话工作区当前的分支名（null = 不是仓库 / 还没查到）—— 顶栏名字下面那一行。
   * 与 `gitChanges` 同一次请求带回来，不额外打接口。
   */
  gitBranch: string | null
}

/** 某个面板标签是否「已挂出」：终端看 terminals 列表，其余看各自的挂出标记 */
export function isTabMounted(panel: PanelSession, key: PanelTabKey): boolean {
  if (isTerminalTabKey(key)) return panel.terminals.some((t) => terminalTabKey(t.id) === key)
  if (isFileTabKey(key)) return panel.fileTabs.some((t) => fileTabKey(t.id) === key)
  if (isDiffTabKey(key)) return panel.fileTabs.some((t) => diffTabKey(t.id) === key)
  if (isBrowserTabKey(key)) return panel.browserTabs.some((t) => browserTabKey(t.id) === key)
  if (isPluginSideTabKey(key)) return (panel.pluginTabs ?? []).some((t) => pluginSideTabKey(t.id) === key)
  if (key === 'preview') return panel.previewMounted
  if (key === 'files') return panel.filesMounted
  if (key === 'git') return panel.gitMounted
  return false
}

/**
 * 同一份 diff 是否已经开着（同路径 + 同一侧；历史提交 diff 还要同一个提交）。
 *
 * 与文件标签同一条规矩：**同内容只留一颗**，重复点只激活不再新开。终端是唯一的例外
 * （一个会话可以开多条，见 `TerminalTab`）。暂存 / 未暂存是两份不同的 diff，
 * 各自留一颗；同一路径的文件标签不参与（文件视图与 diff 视图是两件事）。
 */
export function sameDiffTab(
  panel: PanelSession,
  path: string,
  staged: boolean,
  commitHash?: string,
  repo?: string
): FilePanelTab | undefined {
  return panel.fileTabs.find((tab) => {
    if (!tab.diff || tab.path !== path || tab.diff.repo !== repo) return false
    if (tab.diff.commit) return commitHash !== undefined && tab.diff.commit.hash === commitHash
    return commitHash === undefined && tab.diff.staged === staged
  })
}

/**
 * 草稿标签保存成功后落成真实文件标签。
 *
 * - 目标路径还没有标签：原地改这条草稿（id / key 不变，组件不重挂），抹掉 `draft`，
 *   路径换成真实路径，内容基线推到此番写出的内容。
 * - 目标路径已经开着一颗文件标签：把新内容同步给它并聚焦它，移除草稿标签 —— 同一路径
 *   只留一颗标签（与 `openFileTabOf` 的去重规则一致）。
 * - 找不到草稿标签（已关闭 / 重复提交）：原样返回，不凭空造标签。
 */
export function commitDraftTab(
  panel: PanelSession,
  tabKey: PanelTabKey,
  path: string,
  content: string
): PanelSession {
  const draft = panel.fileTabs.find((t) => fileTabKey(t.id) === tabKey && t.draft)
  if (!draft || !path) return panel
  const existing = panel.fileTabs.find(
    (t) => t.id !== draft.id && !t.diff && !t.draft && t.path === path
  )
  if (existing) {
    const fileTabs = panel.fileTabs
      .filter((t) => t.id !== draft.id)
      .map((t) =>
        t.id === existing.id
          ? { ...t, content, savedContent: content, loading: false, saving: false, error: null }
          : t
      )
    const withoutDraft: PanelSession = {
      ...panel,
      fileTabs,
      tabOrder: panel.tabOrder.filter((key) => key !== tabKey)
    }
    return panel.sideTab === tabKey
      ? focusTab(withoutDraft, fileTabKey(existing.id))
      : withoutDraft
  }
  const fileTabs = panel.fileTabs.map((t) =>
    t.id === draft.id
      ? {
          ...t,
          path,
          draft: undefined,
          content,
          savedContent: content,
          loading: false,
          saving: false,
          error: null
        }
      : t
  )
  return { ...panel, fileTabs }
}

/** 挂出 files / git / preview（已挂出时原样返回，避免无谓的新对象） */
export function withMounted(panel: PanelSession, key: SideTabKey): PanelSession {
  if (key === 'preview') return panel.previewMounted ? panel : { ...panel, previewMounted: true }
  if (key === 'files') {
    return panel.filesMounted ? panel : { ...panel, filesMounted: true }
  }
  // source 是外部自定义来源（流程节点容器）：没有独立 git 标签，git 仍嵌在文件面板里。
  // 这里只认 files / git 两个 key，其余按 git 处理（与旧调用口径一致）。
  return panel.gitMounted ? panel : { ...panel, gitMounted: true }
}

/** 摘掉 files / git / preview（内容随之卸载） */
export function withoutMounted(panel: PanelSession, key: SideTabKey): PanelSession {
  if (key === 'preview') return panel.previewMounted ? { ...panel, previewMounted: false } : panel
  if (key === 'files') return panel.filesMounted ? { ...panel, filesMounted: false } : panel
  if (key === 'git') return panel.gitMounted ? { ...panel, gitMounted: false } : panel
  return panel
}

/** 改「面板正在看哪个标签」，顺带记住刚离开的那个（收起后展开能回到它） */
export function withSideTab(panel: PanelSession, next: PanelTabKey | null): PanelSession {
  if (next === null)
    return panel.sideTab === null ? panel : { ...panel, sideTab: null, lastSideTab: panel.sideTab }
  return { ...panel, sideTab: next, lastSideTab: next }
}

/**
 * 关掉一颗面板标签（内容随之卸载）：终端从 `terminals` 里摘掉、文件 / diff / 浏览器摘标签、
 * files / git / preview 清挂出标记；正看着它就切到最后一个还挂着的标签，
 * 一个不剩才把面板收起来。
 *
 * ⚠️ `tabOrder` 里**只删它自己这一个 key**。`files` 与 `git` 早就是两颗独立标签了，早先
 * 「关一个顺手把另一个也从顺序表里删掉」的归一逻辑留着会让**还挂着的那颗**变成「没记过
 * 顺序」的标签 —— `orderTabs` 把没记过的排到最后，于是此后新开的文件 / 终端标签（它的
 * index 是 0）反倒跳到它前面（用户报：「打开文件跑现有标签前面去了」）。
 *
 * 两份手抄实现（`shell/app-provider.tsx` 与 `apps/mobile/src/app/app-provider.tsx`）都调它。
 */
export function closePanelTab(panel: PanelSession, tabKey: PanelTabKey): PanelSession {
  if (isBrowserTabKey(tabKey) && !isTabMounted(panel, tabKey) && !panel.tabOrder.includes(tabKey)) return panel
  const dropped: PanelSession = isTerminalTabKey(tabKey)
    ? { ...panel, terminals: panel.terminals.filter((t) => terminalTabKey(t.id) !== tabKey) }
    : isBrowserTabKey(tabKey)
      ? { ...panel, browserTabs: panel.browserTabs.filter((t) => browserTabKey(t.id) !== tabKey) }
      : isDocumentTabKey(tabKey)
        ? { ...panel, fileTabs: panel.fileTabs.filter((t) => tabKey !== fileTabKey(t.id) && tabKey !== diffTabKey(t.id)) }
        : isPluginSideTabKey(tabKey)
          ? { ...panel, pluginTabs: (panel.pluginTabs ?? []).filter((t) => pluginSideTabKey(t.id) !== tabKey) }
          : withoutMounted(panel, tabKey as SideTabKey)
  const next: PanelSession = {
    ...dropped,
    tabOrder: dropped.tabOrder.filter((k) => k !== tabKey)
  }
  // 关的是别人就到此为止：别把正看着的那颗也切走
  if (next.sideTab !== tabKey) return next
  const alive = aliveTabs(next)
  return withSideTab(next, alive[alive.length - 1] ?? null)
}

/**
 * 标签条上拖拽重排：把 `fromKey` 挪到 `targetKey` 的**前 / 后**（只改顺序，不切焦点）。
 *
 * 顺序的真源是 `panel.tabOrder`，但**只能拿「当前挂着的标签」算下标**：`tabOrder` 里可能
 * 还留着已经关掉的标签的 key，直接按它取下标会把落点算偏。所以以 `aliveTabs` 的结果为
 * 基准重排，再把整份写回 `tabOrder` —— 顺带把陈旧 key 清干净。
 *
 * 用「目标 key + 前/后」而不是「目标下标」：标签条渲染的可见集合与 `aliveTabs` 未必逐项
 * 相同（容器预览只在容器型项目里挂得出来），下标会差一格，key 不会。
 */
export function reorderPanelTab(
  panel: PanelSession,
  fromKey: PanelTabKey,
  targetKey: PanelTabKey,
  at: 'before' | 'after'
): PanelSession {
  if (fromKey === targetKey) return panel
  const visible = aliveTabs(panel)
  if (!visible.includes(fromKey) || !visible.includes(targetKey)) return panel
  // 先摘掉被拖的那个再找锚点：否则「往后拖一格」会算成没动
  const rest = visible.filter((key) => key !== fromKey)
  rest.splice(rest.indexOf(targetKey) + (at === 'after' ? 1 : 0), 0, fromKey)
  return { ...panel, tabOrder: rest }
}

/**
 * 「挂出 + 切过去」。终端标签在 `openTerminalTab` 里就已经进了 `terminals`（等于已挂出），
 * 这里只补一下 `tabOrder`；文件 / git 才需要 toggle 挂出标记。
 */
export function focusTab(panel: PanelSession, key: PanelTabKey): PanelSession {
  // 终端 / 文件 / diff / 浏览器 / 插件标签在各自的数组里就已经是「已挂出」，这里只补 tabOrder
  let next =
    isTerminalTabKey(key) || isDocumentTabKey(key) || isBrowserTabKey(key) || isPluginSideTabKey(key)
      ? panel
      : withMounted(panel, key as SideTabKey)
  const orderKey = key
  const tabOrder = normalizePanelTabOrder(next.tabOrder)
  if (!tabOrder.includes(orderKey)) tabOrder.push(orderKey)
  if (tabOrder.some((item, index) => item !== next.tabOrder[index]) || tabOrder.length !== next.tabOrder.length) {
    next = { ...next, tabOrder }
  }
  return withSideTab(next, key)
}

/** 去掉重复 key（files 与 git 现在是两颗独立标签，不再互相归一） */
function normalizePanelTabOrder(keys: PanelTabKey[]): PanelTabKey[] {
  return [...new Set(keys)]
}

/** 标签条的顺序：`tabOrder` 里记过的按记录排，没记到的按固定顺序补在后面 */
export function orderTabs(panel: PanelSession, tabs: PanelTabKey[]): PanelTabKey[] {
  const order = normalizePanelTabOrder(panel.tabOrder)
  return [...tabs].sort((a, b) => {
    const ia = order.indexOf(a)
    const ib = order.indexOf(b)
    return (ia < 0 ? Number.MAX_SAFE_INTEGER : ia) - (ib < 0 ? Number.MAX_SAFE_INTEGER : ib)
  })
}

/** 从面板标签 key 取它指向的文件路径（不是文件标签返回 null） */
export function pathOfDocumentTabKey(panel: PanelSession, key: PanelTabKey): string | null {
  const tab = panel.fileTabs.find((t) => fileTabKey(t.id) === key || diffTabKey(t.id) === key)
  return tab?.path ?? null
}

/** 现在还挂着的面板标签（按标签条顺序）—— 关标签 / 恢复现场时的兜底用 */
export function aliveTabs(panel: PanelSession): PanelTabKey[] {
  return orderTabs(panel, [
    ...panel.terminals.map((t) => terminalTabKey(t.id)),
    ...panel.fileTabs.map((t) => (t.diff ? diffTabKey(t.id) : fileTabKey(t.id))),
    ...(panel.pluginTabs ?? []).map((t) => pluginSideTabKey(t.id)),
    ...(panel.workspaceId ? panel.browserTabs.map((t) => browserTabKey(t.id)) : []),
    ...(panel.previewMounted && panel.workspaceId ? ['preview'] : []),
    ...(panel.filesMounted && panel.workspaceId ? ['files'] : []),
    ...(panel.gitMounted && panel.workspaceId ? ['git'] : [])
  ])
}

/**
 * 打开或聚焦最近一颗浏览器标签（顶栏 Globe / 手机菜单 / `browser-active` 自动挂出共用）。
 *
 * 语义是「打开或聚焦」而不是「收起」：已有浏览器标签就切到最后一颗；一颗都没有就建一颗
 * 占位标签（`engineTabId: null`），等浏览器启动或引擎状态到达后再由 `syncBrowserTabs`
 * 绑定到真实 page。
 */
export function ensureBrowserPanelTab(
  panel: PanelSession,
  createId: () => string = newBrowserTabId
): PanelSession {
  const existing = panel.browserTabs.at(-1)
  if (existing) {
    const key = browserTabKey(existing.id)
    if (panel.sideTab === key && panel.tabOrder.includes(key)) return panel
    return focusTab(panel, key)
  }
  const id = createId()
  const tab: BrowserPanelTab = { id, engineTabId: null, title: '', url: '' }
  return focusTab({ ...panel, browserTabs: [tab] }, browserTabKey(id))
}

export interface BrowserEngineTab {
  id: number
  title?: string
  url?: string
}

/**
 * 把引擎的页面清单对账到侧栏标签（幂等纯函数，方便单测）。
 *
 * 真源是引擎 `state.tabs`：已有标签按 `engineTabId` 绑定并更新标题 / URL；占位标签
 * （`engineTabId: null`）按优先 `activeTab` 绑定到未占用的 page；引擎多出来的 page
 * 自动补一颗 `browser:<新 id>`；引擎已经不存在的 page 对应的侧栏标签移除。
 *
 * - **默认不跟随 `activeTab` 改焦点**：标题 / 增删同步时不抢用户侧栏焦点。
 * - `followActive: true` 仅在**当前正在看某颗浏览器标签**时，跟随引擎活动页切到对应侧栏
 *   标签（Agent 通过 `browser_tabs` 切页 / 开新页时页面要跟着切）；用户停在文件 / 终端
 *   或面板收起时仍不抢焦点。只在引擎活动页确实发生变化的那次调用传 true，避免用户刚点
 *   的标签还没发回服务端时被旧状态弹回去。
 * - `focusNew: true` 仅用于用户主动「新建标签页」：新补出来的侧栏标签切过去。
 * - 被移走的标签若正是当前焦点，按 `closePanelTab` 同一兜底退到最后一个还挂着的标签。
 */
export function syncBrowserTabs(
  panel: PanelSession,
  engineTabs: readonly BrowserEngineTab[],
  options: {
    activeTab?: number
    focusNew?: boolean
    followActive?: boolean
    createId?: () => string
  } = {}
): PanelSession {
  const byId = new Map<number, BrowserEngineTab>()
  for (const tab of engineTabs) if (!byId.has(tab.id)) byId.set(tab.id, tab)
  const oldTabs = panel.browserTabs
  const oldIds = new Set(oldTabs.map((tab) => tab.id))
  const usedEngine = new Set<number>()
  const usedIds = new Set(oldIds)
  const createId = options.createId ?? newBrowserTabId
  const nextId = (): string => {
    let id = createId()
    while (usedIds.has(id)) id = createId()
    usedIds.add(id)
    return id
  }
  let preferred = options.activeTab
  const pickUnbound = (): number | undefined => {
    if (preferred !== undefined && byId.has(preferred) && !usedEngine.has(preferred)) {
      const id = preferred
      preferred = undefined
      return id
    }
    for (const tab of engineTabs) {
      if (!usedEngine.has(tab.id)) return tab.id
    }
    return undefined
  }
  const nextTabs: BrowserPanelTab[] = []
  for (const tab of oldTabs) {
    if (tab.engineTabId !== null) {
      if (!byId.has(tab.engineTabId) || usedEngine.has(tab.engineTabId)) continue
      usedEngine.add(tab.engineTabId)
      const engine = byId.get(tab.engineTabId)!
      const title = engine.title ?? ''
      const url = engine.url ?? ''
      nextTabs.push(
        tab.title === title && tab.url === url ? tab : { ...tab, title, url }
      )
    } else {
      const bound = pickUnbound()
      if (bound === undefined) {
        nextTabs.push(tab)
        continue
      }
      usedEngine.add(bound)
      const engine = byId.get(bound)!
      nextTabs.push({
        ...tab,
        engineTabId: bound,
        title: engine.title ?? '',
        url: engine.url ?? ''
      })
    }
  }
  const addedKeys: string[] = []
  for (const engine of engineTabs) {
    if (usedEngine.has(engine.id)) continue
    usedEngine.add(engine.id)
    const id = nextId()
    nextTabs.push({
      id,
      engineTabId: engine.id,
      title: engine.title ?? '',
      url: engine.url ?? ''
    })
    addedKeys.push(browserTabKey(id))
  }
  const same =
    nextTabs.length === oldTabs.length &&
    nextTabs.every((tab, index) => {
      const prev = oldTabs[index]
      return (
        prev &&
        prev.id === tab.id &&
        prev.engineTabId === tab.engineTabId &&
        prev.title === tab.title &&
        prev.url === tab.url
      )
    })

  const nextKeys = new Set(nextTabs.map((tab) => browserTabKey(tab.id)))
  const removed = new Set(
    oldTabs.map((tab) => browserTabKey(tab.id)).filter((key) => !nextKeys.has(key))
  )
  const tabOrder = panel.tabOrder.filter((key) => !removed.has(key))
  for (const key of addedKeys) if (!tabOrder.includes(key)) tabOrder.push(key)

  let next: PanelSession = same ? panel : { ...panel, browserTabs: nextTabs, tabOrder }
  if (options.focusNew && addedKeys.length > 0) {
    next = focusTab(next, addedKeys[addedKeys.length - 1]!)
  } else if (next.sideTab && removed.has(next.sideTab)) {
    const alive = aliveTabs(next)
    next = withSideTab(next, alive[alive.length - 1] ?? null)
  }

  // 引擎主动切活动页（Agent 调 browser_tabs 切页 / 开新页）：只有用户此刻正看着某颗
  // 浏览器标签时才跟随，停在文件 / 终端或面板收起都不抢焦点。
  if (options.followActive && options.activeTab !== undefined) {
    const target = next.browserTabs.find((tab) => tab.engineTabId === options.activeTab)
    const focused = next.sideTab !== null && isBrowserTabKey(next.sideTab) ? next.sideTab : null
    if (target && focused && focused !== browserTabKey(target.id)) {
      next = focusTab(next, browserTabKey(target.id))
    }
  }
  return next === panel ? panel : next
}

/** 关掉全部浏览器标签（引擎会话已关闭 / 停止浏览器时用） */
export function closeAllBrowserTabs(panel: PanelSession): PanelSession {
  if (!panel.browserTabs.length) return panel
  const removed = new Set(panel.browserTabs.map((tab) => browserTabKey(tab.id)))
  const next: PanelSession = {
    ...panel,
    browserTabs: [],
    tabOrder: panel.tabOrder.filter((key) => !removed.has(key))
  }
  if (next.sideTab && removed.has(next.sideTab)) {
    const alive = aliveTabs(next)
    return withSideTab(next, alive[alive.length - 1] ?? null)
  }
  return next
}

/**
 * 草稿会话（临时浏览器会话 `tabKey`）转成正式会话时，旧引擎页面已经不属于新会话：
 * 把浏览器标签收敛成一颗占位标签（保留面板开着的位置），等新会话浏览器启动后再绑定。
 */
export function resetBrowserTabsForNewSession(panel: PanelSession): PanelSession {
  if (!panel.browserTabs.length) return panel
  const focused =
    panel.sideTab && isBrowserTabKey(panel.sideTab)
      ? panel.browserTabs.find((tab) => browserTabKey(tab.id) === panel.sideTab)
      : undefined
  const keep = focused ?? panel.browserTabs[panel.browserTabs.length - 1]!
  const keepKey = browserTabKey(keep.id)
  const removed = new Set(
    panel.browserTabs
      .filter((tab) => tab.id !== keep.id)
      .map((tab) => browserTabKey(tab.id))
  )
  const next: PanelSession = {
    ...panel,
    browserTabs: [{ id: keep.id, engineTabId: null, title: '', url: '' }],
    tabOrder: panel.tabOrder.filter((key) => !removed.has(key))
  }
  if (next.sideTab && removed.has(next.sideTab)) {
    return focusTab(next, keepKey)
  }
  return next
}

/**
 * 「新对话」内容的**持久化作用域**（面板宽度这类按会话记、要跨刷新留住的偏好）。
 *
 * 这类偏好按**会话**存（刷新后标签 key 是新的，按标签存就全丢了），新对话内容没有会话，
 * 就统一记在这个常量下。它是地址、不是身份，和已删除的「新对话面板 key」不是一回事：
 * 现场本身按标签 key 存（见文件头）。
 */
export const DRAFT_PANEL_SCOPE = 'draft'

/**
 * 把现场的**归属**换到另一个工作区（「新对话」页换了目标工作区时用）。
 *
 * 只改 `workspaceId` / `cwd`，**终端照旧**：每条终端自己记着建标签时定下的
 * `TerminalTab.cwd`，已经在跑的那条不该因为换了个项目就被重开；终端各自的进程表 / 就绪桥
 * 也按终端 id 索引，不受影响。
 *
 * **文件标签必须清掉**：它们指向旧工作区的相对路径，留着会按新工作区读出错的文件。
 * 同时从 `tabOrder` 摘掉它们的 key，正看着文件标签时切回文件树（或最后一个还挂着的标签）。
 */
export function retargetPanelWorkspace(
  panel: PanelSession,
  workspaceId: string,
  cwd: string | null
): PanelSession {
  if (panel.workspaceId === workspaceId && panel.cwd === cwd) return panel
  if (panel.fileTabs.length === 0) return { ...panel, workspaceId, cwd }
  const dropped = { ...panel, workspaceId, cwd, fileTabs: [] as FilePanelTab[] }
  const tabOrder = dropped.tabOrder.filter((k) => !isDocumentTabKey(k))
  let next: PanelSession = { ...dropped, tabOrder }
  if (panel.sideTab && isDocumentTabKey(panel.sideTab)) {
    const alive = aliveTabs(next)
    next = withSideTab(next, alive[alive.length - 1] ?? null)
  }
  return next
}

/**
 * 面板现场该挂到哪个工作区、拿哪条目录：**会话自己的** > 现场已有的 > 当前选中的。
 *
 * `conversationId` 是这颗标签**指向**的会话（会话功能标签状态的 `conversationOfTab`），
 * 新对话内容传 `null` —— 现场按标签 key 存，但归属得按会话算。
 *
 * ⚠️ 为什么必须有这层「事后可重算」的解析：`activeWorkspaceId` 是同步从 localStorage
 * 恢复的，而 `workspaces` 列表是异步拉回来的 —— 首帧里建出来的现场只能拿到
 * `cwd: null`（工作区还不在列表里）。这个空路径一旦写进现场就会被缓存，表现为
 * 「刷新后停在某个工作区，点终端没反应；切走再切回来才好」。工作区 / 会话列表到达后
 * 用本函数把缺目录的现场补算一次即可。
 *
 * ⚠️ 候选要**取第一个仍在清单里的**，不能只认优先级最高的那个：持久化的
 * `activeWorkspaceId` / 现场里的 `workspaceId` 可能指向已经移除的项目。
 * 只认最高优先级的话，解析结果永远是空路径 —— 补算也救不回来。
 * 清单还没到（一个都不在）时保留最高优先级的 id，`cwd` 留给下一次补算。
 */
export function resolvePanelWorkspace(
  conversationId: string | null,
  panelWorkspaceId: string | null | undefined,
  conversations: readonly { id: string; workspaceId: string | null }[],
  workspaces: readonly { id: string; path: string | null }[],
  activeWorkspaceId: string | null | undefined
): { workspaceId: string; cwd: string | null } {
  // 候选按优先级排队；空串（历史数据）当作没有
  const candidates = [
    conversations.find((c) => c.id === conversationId)?.workspaceId,
    panelWorkspaceId,
    activeWorkspaceId
  ].filter((id): id is string => !!id)
  const known = candidates.find((id) => workspaces.some((w) => w.id === id))
  const workspaceId = known ?? candidates[0] ?? ''
  return {
    workspaceId,
    cwd: workspaces.find((w) => w.id === workspaceId)?.path ?? null
  }
}

/**
 * 解析面板 Git 刷新所需的工作区与目录。
 *
 * 面板可能属于与全局选中项不同的会话工作区；优先使用面板归属，现场还没有工作区时才回退到全局选中项。
 */
export function resolvePanelGitWorkspace(
  panelWorkspaceId: string | null | undefined,
  activeWorkspaceId: string | null | undefined,
  workspaces: readonly { id: string; path: string | null }[]
): { workspaceId: string; cwd: string | null } {
  const workspaceId = panelWorkspaceId || activeWorkspaceId || ''
  return {
    workspaceId,
    cwd: workspaceId
      ? (workspaces.find((workspace) => workspace.id === workspaceId)?.path ?? null)
      : null
  }
}

/** Git 刷新目标：标签身份与会话指向都要比较，不能拿工作区相同当作没切会话。 */
export interface PanelGitScope {
  panelKey: string | null
  conversationId: string | null
  workspaceId: string
  cwd: string | null
}

/** 切会话时立即刷新（即使它正在生成）；同一会话开始生成不加刷，轮末仍刷新。 */
export function shouldRefreshPanelGit(
  previous: PanelGitScope | null,
  next: PanelGitScope,
  streaming: boolean
): boolean {
  if (!next.panelKey || !next.workspaceId || !next.cwd) return false
  return !streaming || !previous ||
    previous.panelKey !== next.panelKey ||
    previous.conversationId !== next.conversationId ||
    previous.workspaceId !== next.workspaceId ||
    previous.cwd !== next.cwd
}

/**
 * 「点开终端」这一刻解析最终要用的目录（两条 provider，一个口径）。
 *
 * 为什么要单独一个函数：这条判断以前**在 `openTerminalTabOf` 的 setState updater 里**
 * （`if (!base.cwd) return null`），而 `base` 是上次渲染建出来的现场 —— 刷新后工作区
 * 列表还没落地时建成的现场会把 `cwd: null` **永久缓存**，于是之后每次点终端都静默
 * 什么都不做、快捷命令等到 5 秒超时，用户看到的正是「刷新后终端打不开」。
 *
 * 现在改成**点击这一刻**按最新数据重算：
 * - 先用 `resolvePanelWorkspace` 的优先级重新解析（会话自己的工作区 > 现场 > 当前选中）；
 * - 解析不到新路径时退回现场里已有的 `panelCwd`（工作区列表暂时没到也别把点击吞掉）。
 *
 * `conversationId` = 这颗标签指向的会话（新对话内容传 `null`），口径同 `resolvePanelWorkspace`。
 *
 * 返回 `null` = **确实没有可用的目录**（虚拟工作区 / 工作区与目录都没了）。调用方必须
 * 把 `null` 当「失败」并给出提示，绝不能静默返回 —— 那会退化成那个 5 秒超时。
 */
export function resolveTerminalCwd(
  conversationId: string | null,
  panelWorkspaceId: string | null | undefined,
  panelCwd: string | null | undefined,
  conversations: readonly { id: string; workspaceId: string | null }[],
  workspaces: readonly { id: string; path: string | null }[],
  activeWorkspaceId: string | null | undefined
): { workspaceId: string; cwd: string } | null {
  const resolved = resolvePanelWorkspace(
    conversationId,
    panelWorkspaceId,
    conversations,
    workspaces,
    activeWorkspaceId
  )
  const cwd = resolved.cwd ?? panelCwd ?? null
  if (!cwd) return null
  // 只有解析出了新路径才认新的归属；退回现场 cwd 时保持现场的工作区不变
  return {
    workspaceId: resolved.cwd ? resolved.workspaceId : (panelWorkspaceId || resolved.workspaceId),
    cwd
  }
}
