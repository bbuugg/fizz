/**
 * 主区域面板的**标签 key 方案**（纯函数、零依赖、零 React）。
 *
 * ## 一条铁律：标签 key 是**身份**，不是**地址**
 *
 * key 只回答「这是哪一颗标签」，在标签的整个生命周期里**不变**。它指向什么（哪条会话、
 * 哪个插件面）一律记在各自的登记表里，**绝不编进 key**：
 * - 对话标签：`chat:<n>`，指向哪条会话记在会话功能的标签状态（新对话内容发出第一条消息后
 *   指向从「没有」变成那条会话，**key 不动**）；
 * - 外部文件 / 插件 / 本机终端：不透明 key（`plugin:<n>` / `local:<n>`），归属在 `tool-tabs.ts`。
 *
 * 为什么要这条铁律：早先对话标签的 key **就是**会话 id，「新对话」草稿是常量 `__new__`。
 * 草稿里发出第一条消息，key 就得从 `__new__` 改写成会话 id —— 而按 key 索引的东西太多了
 * （内容宿主的 React key、落位缓存、刷新代号、关闭守卫、面板现场、终端登记表…），每一样都
 * 得跟着「交接」，漏一样就出 bug（漏了落位缓存 = 用户报的「发个消息，右侧面板重建」）。
 * 身份与地址解耦之后，这些表**没有一张需要迁移**。
 *
 * 主区域的面板里住着两类标签：
 * - **对话标签** —— 内容由 `ConversationTab` 渲染，指向一条会话（或者还是草稿）；
 * - **工具标签** —— 终端、笔记、插件界面…它们**不对应任何会话**，
 *   打开 / 关闭都不该动 `activeConversationId`。
 *
 * ## 为什么状态机只认一个字符串
 *
 * `panel-store` / `panel-groups` 那套状态机（拖拽、分屏、合并、`alignToTabs`）只认
 * **一个字符串**。key 自带类型前缀 = 状态机一行都不用改，类型只在渲染层解析一次。
 *
 * ⚠️ **前缀是保留命名空间**：新增标签类型时**必须**在这里加前缀，不要在别处临时拼字符串。
 */

/**
 * 对话标签：`chat:<n>`（n 由会话功能的标签状态给；每颗标签一条，不复用）。
 *
 * ⚠️ **别把会话 id 编进 key**：新对话内容发出第一条消息后才拿到会话 id，编进去就得改 key
 * （见文件头的铁律）。「一条会话最多一颗标签」由会话功能的标签状态保证
 * （`tabOfConversation`），不靠 key 去重。
 */
const CHAT_TAB_PREFIX = 'chat:'

/** 连到某台 SSH 主机的终端标签：`host:<hostId>#<seq>`（同一台主机**可多开**，seq 区分） */
const HOST_TAB_PREFIX = 'host:'
/**
 * 主机标签里 hostId 段与序号段的分隔符。
 *
 * hostId 是服务端生成的 uuid / 短 id，**不含 `#`**，所以用 `#` 切第一段就是 hostId。
 * 用序号而不是「把 hostId 变成数组」是为了让 key 仍是**一个字符串**（状态机只认它）。
 */
const HOST_TAB_SEQ_SEP = '#'
/** 随手开的**本机**终端标签：`local:<n>`（每开一次都是新的一条，不复用） */
const LOCAL_TAB_PREFIX = 'local:'
/**
 * 插件界面标签：`plugin:<n>`（n 由 `tool-tabs.ts` 的自增源给）。
 *
 * ⚠️ **别把 pluginId 编进 key**：插件 id 是入口文件的绝对路径
 * （`C:\Users\…\plugins\redis.ts`）—— Windows 路径自带 `:`，按 `:` 分段必然切错。
 * 与 `local:<n>` 同一取舍：key 只当**不透明 id**，真正的归属记在登记表里
 * （`ToolTab` 的 `pluginId` / `surfaceId`）。
 */
const PLUGIN_TAB_PREFIX = 'plugin:'
/**
 * SFTP 文件管理标签：`sftp:<hostId>`。
 *
 * hostId 是服务端生成的 uuid / 短 id，**不含 `:`**，所以切掉前缀就是 hostId。
 * **一台主机 = 一条标签**（同 id 复用同一条，不做多开）：文件管理页里有「浏览到哪个目录」
 * 这类位置状态，开两份容易互相看晕；与脚本管理同一取舍（见 `tool-tabs.ts`）。
 */
const SFTP_TAB_PREFIX = 'sftp:'

/**
 * 隧道管理标签：`tunnel:list`（**全局单例**）。
 *
 * 与 SFTP / 脚本那批「一个对象一条标签」不同：隧道列表本来就**横跨多台主机**
 * （每条隧道自己记 `hostId`），拆成「一台主机一条标签」反而看不到全貌，
 * 也跟 dogi 的单例面板对不上。key 固定，不需要自增序号。
 *
 * 从主机右键进来的「预选主机」是**打开时的参数**，记在登记表里（`ToolTab.tunnelHostId`），
 * **不编进 key** —— 否则同一台主机开两次会得到两条标签。
 */
const TUNNEL_TAB_PREFIX = 'tunnel:'

/**
 * 文件管理器标签：`files:list`（**全局单例**）。
 *
 * 与日志 / 隧道 / 脚本同一取舍：浏览的是**服务端那台机器的整盘**，与当前工作区无关，
 * 也不存在「一台主机一条」这种天然切分（这里的路径本来就是本机绝对路径）。
 * 一条标签、一份现场（当前目录 / 选中项 / 剪贴板），再点一次只是聚焦。
 */
const FILES_TAB_PREFIX = 'files:'

/** 文件管理器面板唯一的标签 key */
export function filesTabKey(): string {
  return `${FILES_TAB_PREFIX}list`
}

export function isFilesTabKey(key: string): boolean {
  return key.startsWith(FILES_TAB_PREFIX)
}

/**
 * 系统监控 + 任务管理器标签：`sysmon:list`（**全局单例**）。
 *
 * 与文件管理器 / 日志同一个形状：它看的是**服务端那台机器**（CPU、内存、磁盘、每个进程），
 * 与当前工作区 / 会话 / 主机都无关，也不存在「一台机器一条标签」这种切分 —— 服务端就是
 * 一台机器。一条标签、一份现场（筛选词 / 排序 / 选中行），再点一次只是聚焦。
 *
 * ⚠️ 前缀**没有**复用 `tasks:`：`triggers:` 那套「定时任务」在中文里也叫「任务」，
 * 两个前缀都带 task 会让「点错标签」变成常态。`sysmon` 是 system monitor 的缩写，
 * 与面板里那个「任务管理器」是包含关系（任务管理器是系统监控的一部分），不会歧义。
 */
const SYSMON_TAB_PREFIX = 'sysmon:'

/** 系统监控面板唯一的标签 key */
export function sysmonTabKey(): string {
  return `${SYSMON_TAB_PREFIX}list`
}

export function isSysmonTabKey(key: string): boolean {
  return key.startsWith(SYSMON_TAB_PREFIX)
}

/**
 * 应用日志标签：`logs:list`（**全局单例**）。
 *
 * 与隧道同一取舍：日志是**横跨所有命名空间**的一份流（面板内部用 Tab 切命名空间），
 * 拆成「一个命名空间一条标签」只会让人看不到全貌，也无从对照。key 固定，无自增序号。
 */
const LOGS_TAB_PREFIX = 'logs:'

/** 应用日志面板唯一的标签 key */
export function logsTabKey(): string {
  return `${LOGS_TAB_PREFIX}list`
}

export function isLogsTabKey(key: string): boolean {
  return key.startsWith(LOGS_TAB_PREFIX)
}

/**
 * 定时任务管理面板：`triggers:list`（**全局单例**）。
 *
 * 与日志 / 隧道同一取舍：定时任务横跨所有项目（每条都挂在某个项目上，但管理时是
 * 「我有哪些自动跑的东西、有没有正常跑」这一个视角），拆成「一个项目一条标签」
 * 只会让人看不到全貌。key 固定，无自增序号。
 *
 * ⚠️ 不要用「当前项目」做 key 的组成部分：面板里可以改项目（新建时选），
 * 跟着项目变就得重开标签，正在编辑的表单会被销毁。
 */
const TRIGGERS_TAB_PREFIX = 'triggers:'

/** 定时任务面板唯一的标签 key */
export function triggersTabKey(): string {
  return `${TRIGGERS_TAB_PREFIX}list`
}

export function isTriggersTabKey(key: string): boolean {
  return key.startsWith(TRIGGERS_TAB_PREFIX)
}

/** 隧道面板唯一的标签 key */
export function tunnelTabKey(): string {
  return `${TUNNEL_TAB_PREFIX}list`
}

export function isTunnelTabKey(key: string): boolean {
  return key.startsWith(TUNNEL_TAB_PREFIX)
}

/** 某台主机的 SFTP 文件管理标签 key */
export function sftpTabKey(hostId: string): string {
  return `${SFTP_TAB_PREFIX}${hostId}`
}

export function isSftpTabKey(key: string): boolean {
  return key.startsWith(SFTP_TAB_PREFIX)
}

/** 从 SFTP 标签 key 里取回 hostId（不是该类型标签时返回 null） */
export function sftpHostIdOfTabKey(key: string): string | null {
  return isSftpTabKey(key) ? key.slice(SFTP_TAB_PREFIX.length) : null
}

/** 第 n 条插件界面标签的 key */
export function pluginTabKey(seq: number): string {
  return `${PLUGIN_TAB_PREFIX}${seq}`
}

export function isPluginTabKey(key: string): boolean {
  return key.startsWith(PLUGIN_TAB_PREFIX)
}

/** 某台主机的第 `seq` 条标签 key（**多开**：每点一次就新建一条，不复用已有标签） */
export function hostTabKey(hostId: string, seq: number): string {
  return `${HOST_TAB_PREFIX}${hostId}${HOST_TAB_SEQ_SEP}${seq}`
}

export function isHostTabKey(key: string): boolean {
  return key.startsWith(HOST_TAB_PREFIX)
}

/** 从主机标签 key 里取回主机配置 id（不是主机标签时返回 null；序号段被剥掉） */
export function hostIdOfTabKey(key: string): string | null {
  if (!isHostTabKey(key)) return null
  const rest = key.slice(HOST_TAB_PREFIX.length)
  const sep = rest.indexOf(HOST_TAB_SEQ_SEP)
  return sep >= 0 ? rest.slice(0, sep) : rest
}

/** 第 n 条本机终端的标签 key（`n` 由 `tool-tabs.ts` 的自增源给） */
export function localTabKey(seq: number): string {
  return `${LOCAL_TAB_PREFIX}${seq}`
}

export function isLocalTabKey(key: string): boolean {
  return key.startsWith(LOCAL_TAB_PREFIX)
}

/**
 * 脚本管理面板：`scripts:list`（**全局单例**）。
 *
 * 这一页是脚本的**清单**（分组 / 新建 / 编辑 / 重命名 / 删除 / 运行）。脚本清单横跨
 * 所有主机（同一个脚本可以选任意主机跑），所以和定时任务 / 隧道一样做成全局单例。
 *
 * 前缀用复数 `scripts:`：它指的是「脚本这一堆」，而单个脚本的编辑**已经不是标签**了
 * （`ScriptEditDialog` 模态框，见该文件头）—— 留复数是为了别让人以为它对应某一个脚本。
 */
const SCRIPTS_TAB_PREFIX = 'scripts:'

/** 脚本管理面板唯一的标签 key */
export function scriptsTabKey(): string {
  return `${SCRIPTS_TAB_PREFIX}list`
}

export function isScriptsTabKey(key: string): boolean {
  return key.startsWith(SCRIPTS_TAB_PREFIX)
}

/**
 * 设置面板唯一的标签 key（`settings:list`，**全局单例**）。
 *
 * 为什么设置也进主区域：桌面端原先把它开成独立 BrowserWindow
 * （`apps/desktop/src/renderer/app/SettingsWindow.tsx`），而那是**另一个渲染进程 =
 * 另一份模块级 store 单例**。于是「在设置里停用了插件，主窗口活动栏的图标还在」
 * 这类问题只能靠焦点重拉 / 轮询去猜（见 `shared/lib/plugin-surfaces.ts` 的注释）；
 * 改成标签后设置与对话共享同一个 `AppProvider`，改完主窗口立刻就是对的。
 *
 * 与日志 / 脚本 / 定时任务同一取舍：一份现场、一条标签，已开着时只聚焦。
 */
const SETTINGS_TAB_PREFIX = 'settings:'

export function settingsTabKey(): string {
  return `${SETTINGS_TAB_PREFIX}list`
}

export function isSettingsTabKey(key: string): boolean {
  return key.startsWith(SETTINGS_TAB_PREFIX)
}

/**
 * 是不是工具标签（主机 / 本机终端 / 脚本管理面板 / 插件界面 / SFTP 文件管理 /
 * 隧道 / 应用日志 / 文件管理 / 系统监控 / 定时任务 / 设置面板）—— 它们
 * 不参与「当前会话」的同步。
 *
 * 容器型项目的预览**不在此列**：它是会话 SidePanel 的一条标签（`SideTabKey` 的
 * `preview`），不是主区域的工具标签。
 *
 * ⚠️ **新增一种工具标签类型就必须加进这个 OR**：`group-actions` 的「点标签 = 切当前会话」
 * 只认对话标签（`isConversationTabKey`，按 `chat:` 前缀判），不经过这张表；
 * 但标签条的展示信息（`tab-meta`）与任何「按类型盘点标签」的地方都靠它分类，
 * 漏了新类型会被当成「未知标签」。`panel-tabs.test.ts` 里那组用例就是把这条钉住的
 * （新增前缀往 `cases` 补一行）。
 */
export function isToolTabKey(key: string): boolean {
  return (
    isHostTabKey(key) ||
    isLocalTabKey(key) ||
    isScriptsTabKey(key) ||
    isPluginTabKey(key) ||
    isSftpTabKey(key) ||
    isTunnelTabKey(key) ||
    isLogsTabKey(key) ||
    isFilesTabKey(key) ||
    isSysmonTabKey(key) ||
    isTriggersTabKey(key) ||
    isSettingsTabKey(key)
  )
}

/** 第 n 颗对话标签的 key（`n` 由会话功能标签状态的自增源给） */
export function chatTabKey(seq: number): string {
  return `${CHAT_TAB_PREFIX}${seq}`
}

/**
 * 是不是**对话标签**（含新对话内容）。它指向哪条会话要问会话功能的
 * `conversationOfTab`，**不能从 key 里取**。
 *
 * 「点标签 = 切当前会话」这条同步只对对话标签成立：点一个主机标签去改
 * `activeConversationId`，会让顶栏 / 侧栏高亮跟着跳到一个跟它无关的会话上。
 */
export function isConversationTabKey(key: string): boolean {
  return key.startsWith(CHAT_TAB_PREFIX)
}
