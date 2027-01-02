/**
 * 插件框架的公共类型（纯类型，无运行时）。
 */
import type { Context } from './context'
import type { PluginDataTransferDeclaration } from '@fizz/contracts'
import type { UiSettingItem } from './services/ui'
export type { PaletteAction, PaletteItem, PaletteQuery, PaletteResult, PaletteResultItem, PluginPaletteDeclaration } from '@fizz/contracts'

/** 清理函数：`ctx.effect()` / `ctx.plugin()` 的返回值都长这样；可异步 */
export type Dispose = () => void | Promise<void>

/**
 * 对象形式的插件。
 *
 * - `name`：给人看的名字（日志 / 冲突报错里出现）；缺省用 `plugin`；
 * - `inject`：依赖的服务名清单。缺任何一项时**推迟挂载**，等那一项被 `ctx.set`
 *   提供出来再自动挂上（见 Context 的 pending 机制）——这样挂载顺序无关紧要；
 * - `apply`：真正干活的函数。返回值是「卸载时要跑的清理」，可省略。
 */
export interface PluginObject<C = unknown> {
  name?: string
  inject?: string[]
  apply(ctx: Context, config: C): void | Dispose | Promise<void | Dispose>
}

/** 函数形式的插件：等价于只有 `apply` 的对象插件 */
export type PluginFunction<C = unknown> = (ctx: Context, config: C) => void | Dispose | Promise<void | Dispose>

/**
 * 类形式的插件：`new Plugin(ctx, config)`，实例上若有 `dispose()` 会在卸载时调用。
 * 一般配合 `Service` 基类使用。
 */
export type PluginClass<C = unknown> = new (
  ctx: Context,
  config: C
) => { dispose?(): void | Promise<void> } | void

export type Plugin<C = unknown> = PluginObject<C> | PluginFunction<C> | PluginClass<C>

/** 事件监听器；`waterfall` 场景下最后一个参数是 `next` */
export type Listener = (...args: unknown[]) => unknown

// ---------- 发现 / 加载（镜像技能根的形态；纯类型，加载实现在子路径 loader） ----------

/** 插件来源根目录 */
export interface PluginRoot<S extends string = string> {
  source: S
  dir: string
}

/** 已安装插件统一来自用户目录，安装渠道不影响运行时。 */
export type StandardPluginSource = 'user'

/** 插件运行方式：`host` 在宿主进程内加载；`process` 起独立监督进程隔离 */
export type PluginRuntimeMode = 'host' | 'process'

/**
 * 插件自带前端 bundle 里声明的一个界面。
 *
 * 为什么声明放 manifest 而不是让 bundle 运行时注册：界面清单是**服务端驱动**的
 * （`listPluginSurfaces` 一次返回全部条目，前端按下标渲染）。让 bundle 再注册一遍就会有两份
 * 真源 —— 刷新前后条目顺序会变、插件没加载出来时列表整段消失。所以清单只声明「我有哪些面」，
 * bundle 只负责「这个面长什么样」（按 `id` 认领）。
 *
 * **面只有一种：`view`（标签页）**。插件不占图标栏、也没有自己的侧栏 —— 活动栏里那颗
 * 「插件」打开的是插件列表，点插件就在主区域开标签页（见 `activity-ids.ts` 的说明）。
 */
export interface PluginStaticSurface {
  /** 面种类：清单里只能是 `view` */
  kind: 'view'
  /** 面 id（插件内唯一；bundle 用它认领渲染函数） */
  id: string
  /** 展示名（标签标题） */
  title: string
  /** 这一面的图标（data URI）；一般不用写 —— 插件图标在 `PluginManifest.icon` */
  icon?: string
  /** 排序（升序；缺省 100）。最小的那个就是点插件时默认打开的面（`placement: 'subpage'` 的面不参与） */
  order?: number
  /**
   * 这一面放在哪：`tab`（主区域标签页，缺省）/ `sidebar`（活动栏功能区的侧边栏）/
   * `sidePanel`（会话右侧 SidePanel 里的标签）/ `composer`（对话输入框上方槽位）/
   * `subpage`（只能由 `ctx.openView` 带参打开的子页）。
   *
   * `sidebar` 面由清单的 `client.activity` 引用；`sidePanel` 面不进「插件」列表可点击行，
   * 由 `ctx.openView({ surfaceId })`、宿主 `openPluginSideTabOf`、面板菜单或 `fileOpeners` 打开。
   * `subpage` 面同样不进「插件」列表 / 手机插件中心 / 命令面板，也不参与「点插件默认开哪个面」的
   * 推导：它依赖打开方传入的 `params`（如 `gameId` / `requestId` / `tool`），缺参直接打开会报错或
   * 错页。主入口请用 `tab` 面或 `client.activity` 的 `sidebar` 面；`ctx.openView` 照常能打开它。
   * `desktop-widget` 由桌面端设置按实例开启，独立窗口内通过 ctx.widget 控制自身。
   * `overlay` 面常驻应用窗口的透明全屏层，空白区域穿透，可用 ctx.OverlayWidget 放置浮动组件。
   * `statusBar` 面常驻 Web / 桌面底部状态栏，插件自行渲染紧凑入口与浮层。
   * `settings` 面在启用插件的设置详情内嵌渲染，可与静态 settings 共存，不占标签页。
   * `composer` 面由宿主挂在输入框 header 里，随当前会话渲染，不占标签页 / 插件列表。
   */
  placement?: 'tab' | 'sidebar' | 'sidePanel' | 'composer' | 'settings' | 'statusBar' | 'overlay' | 'desktop-widget' | 'subpage'
  /** 仅 statusBar 可用；省略时保留右侧操作区位置。 */
  statusBarSide?: 'left' | 'right'
  /** 独立桌面挂件的初始窗口偏好；是否启用由用户决定。 */
  widget?: import('@fizz/contracts/types').DesktopWidgetOptions
  /**
   * 仅 `placement: 'settings'` 可用：自定义设置面取代自动生成的设置表单。
   * - `true`：整页接管，详情页不再显示自动生成的设置分组列表；
   * - `string[]`：按字段 id 部分接管——列出的字段不在自动分组与子页里出现，其余字段
   *   仍由宿主生成表单（被接管字段仍参与其它字段的 `dependsOn` 解析；空数组等同不设置）。
   * 插件仍需在 `settings` 里声明字段（服务端据此做类型收敛 / 密钥加密），自定义界面
   * 通过 `ctx.pluginSettings`（load / save / Field）读写设置值。
   */
  replacesSettings?: boolean | string[]
}

/** 插件在活动栏贡献一个独立入口（图标 + 自己的侧边栏面） */
export interface PluginActivityDeclaration {
  /** 活动 id（全局唯一，建议 `<pluginId>` 前缀；缺省用 pluginId） */
  id?: string
  /** 活动栏悬浮提示 */
  title: string
  /** 活动栏图标（data URI；缺省用插件图标） */
  icon?: string
  /** 侧边栏用哪个面渲染（`client.surfaces` 里 placement: 'sidebar' 的面 id） */
  surfaceId: string
}

/**
 * 插件的前端半（浏览器端）。
 *
 * `entry` 指向插件目录里**已经构建好**的单文件 JS（浏览器跑不了 TS/TSX，宿主不做运行时转译——
 * 那等于把编译器塞进服务端、还多一份「插件源码能执行任意编译期代码」的攻击面）。
 *
 * bundle 契约（见 `packages/agent-kit/src/features/plugins/plugin-client.ts`）：
 * 顶层调用 `window.__FIZZ_PLUGIN__(<id>, factory)`，factory 收到宿主注入的模块表，
 * 返回 `{ render(surfaceId, ctx) }`。**React 只能从模块表取**，自带一份会让 hooks 报错。
 */
/**
 * 文件格式打开器声明：声明「我支持用 `surfaceId` 这个面打开这些扩展名」。
 *
 * 宿主在工作区里打开文件（文件树、@点名、工具卡文件名等）时先查这份清单：
 * 命中且插件已启用就开 `surfaceId` 对应的面，并把 `{ workspaceId, path }` 放进 `ctx.params`；
 * 不命中再回落宿主内置预览。清单随插件界面清单一并下发，不执行插件代码。
 */
export interface PluginFileOpenerDeclaration {
  /** opener id（插件内唯一） */
  id: string
  /** 接管的扩展名（不含点，大小写不敏感；发现阶段归一为小写） */
  extensions: string[]
  /** 渲染预览用的 `client.surfaces` 面 id（placement 不能是 sidebar、settings、statusBar、overlay 或 desktop-widget；为 sidePanel 时预览开进右侧 SidePanel） */
  surfaceId: string
  /** 多个插件命中同一扩展名时，数值大的优先（缺省 0） */
  priority?: number
  /** 在现有文件预览区嵌入渲染；宿主传 params.fileUrl（blob URL）与 params.path，不另开 View。URL 由宿主回收。 */
  preview?: boolean
}

/**
 * 插件贡献的斜线命令（`/name args`）。
 *
 * 宿主只做通用流程：检查插件已启用 / 会话后端、可选的完全访问权限检查、确认框、
 * 必要时新建草稿会话、调用插件 RPC，并在失败时清理未使用的草稿。命令业务逻辑全在插件里。
 * 文案可用 `i18n` 的 `command.<name>.*` 键覆盖（`title` / `description` / `argsHint` /
 * `confirm.title` / `confirm.description` / `confirmLabel`）。
 */
export interface PluginCommandDeclaration {
  /** 可选：由同插件的 boolean 设置控制命令是否可见；缺省值取设置声明。 */
  enabledSetting?: string
  /** 命令名（不含斜线）：`[a-z][a-z0-9-]*`，在已启用插件之间唯一 */
  name: string
  title: string
  description: string
  argsHint?: string
  noArgs?: boolean
  noAttachments?: boolean
  /** 命令要求当前会话处于完全访问权限档（宿主不会自动提权） */
  requiresFullAccess?: boolean
  /** 命令只在本机内置 Agent 会话可用（ACP / 远端 / 容器工作区不显示） */
  requiresBuiltinAgent?: boolean
  /** 命令要求工作区有磁盘目录（`activeWorkspace.path` 非空） */
  requiresWorkspacePath?: boolean
  confirm?: { title: string; description: string; confirmLabel?: string }
  /** 调用的插件 RPC 方法名（缺省 = 命令名） */
  rpc?: string
  /** 启动失败时用来检查任务是否已建立的 RPC 方法名（缺省 `get`）；返回空则清理草稿会话 */
  statusRpc?: string
  /** 没有活动会话时允许新建草稿会话（缺省 true） */
  createConversation?: boolean
}

export interface PluginClientManifest {
  /** 命令面板数据源（与聊天 /命令独立）；不需要前端 bundle 也可声明。 */
  palette?: import('@fizz/contracts').PluginPaletteDeclaration[]
  /** bundle 相对路径（目录内，如 `client.js`；必须以 `.js` 结尾）。只有 `commands` / `palette` 时可省 */
  entry?: string
  /** 这个插件要占的界面 */
  surfaces?: PluginStaticSurface[]
  /** 可选：在活动栏贡献一个独立入口 + 自己的侧边栏 */
  activity?: PluginActivityDeclaration
  /** 可选：接管某些文件格式的打开 / 预览 */
  fileOpeners?: PluginFileOpenerDeclaration[]
  /** 可选：贡献斜线命令（宿主走通用流程，业务由插件 RPC 执行） */
  commands?: PluginCommandDeclaration[]
}

/**
 * 插件目录里的 `plugin.json`（**唯一的接口判据**：没有它 / 字段不合格的目录不会被加载）。
 *
 * 一个插件 = 一个目录，入口由 manifest 的 `entry` 指定（不再支持单文件插件）。
 * `id` 是**稳定身份**：启停状态、设置值、模型配置 id 都按它记，改目录名不会失联。
 */
/**
 * 清单静态文案的多语言词典（宿主 UI 直接展示：插件名 / 描述 / 面标题 / 活动栏 / 设置项）。
 *
 * key 是固定点路径：`name`、`description`、`surface.<id>.title`、`activity.title`、
 * `settings.<id>.title`、`settings.<id>.description`、`settings.<id>.section`、
 * `dataTransfer.<id>.title`、`dataTransfer.<id>.description`、
 * `settings.<id>.actionLabel`、`settings.<id>.options.<value>`、`palette.<id>.title` / `.description`、
 * `palette.<id>.item.<用 / 连接的完整路径>.title` / `.description`；`zh` 可省（缺省用清单原字段）。
 * 运行时插件界面文案不放这里，放插件源码 `locales/*.ts`（经 `ctx.i18n.t` 使用）。
 */
export type PluginManifestI18n = Partial<Record<'zh' | 'en', Record<string, string>>>

export type PluginActivation = 'onAgentTurn' | 'onConversation' | 'onModelDiscovery' | 'onSpeech' | 'onTts' | 'onStartup' | 'onRpc' | 'onWs'
export type PluginRequirement = 'tools' | 'prompt' | 'models' | 'rpc' | 'speech' | 'tts' | 'storage' | 'stream' | 'workspace' | 'locale' | 'i18n' | 'hooks' | 'ws' | 'sessions' | 'trace' | 'tasks' | 'turns' | 'dataTransfer' | 'syncHooks' | 'toolDecorators'

export interface PluginManifest {
  /** 未声明时沿用旧版全量发现。显式 RPC/WS 入口始终可以按需激活。 */
  activationEvents?: PluginActivation[]
  requires?: { services: PluginRequirement[] }
  /** 仅供无状态、无后台工作、只提供 RPC 的独立进程使用。 */
  idleTimeoutMs?: number
  /** 全局唯一 id（`[A-Za-z0-9][A-Za-z0-9._-]*`，最长 64）；装插件时也用它做目录名 */
  id: string
  /** 展示名（设置页 / 报错里出现） */
  name: string
  /** 插件版本（semver，如 `1.0.0`） */
  version: string
  /** 宿主接口版本；当前只认 1 */
  apiVersion: number
  /** 入口源码（目录内相对路径，如 `index.ts` / `src/main.ts`） */
  entry: string
  /**
   * 插件图标（「插件」列表行与活动栏入口使用）：可以是 `data:image/*` 的 data URI，
   * 也可以是插件目录内图片文件的相对路径（如 `icon.svg`；发现时读成 data URI）。
   *
   * 静态声明，列表不必先把插件跑起来；停用后图标也仍可见。尺寸控制在 64KB 以内（太重会让
   * 每次拉清单都变慢），只放行图片类型。
   */
  icon?: string
  /** 可选说明 */
  description?: string
  /**
   * 可选标签（用于插件设置页按标签分组 / 搜索）。字符串数组，最多 16 个，
   * 每个 1–24 字符；发现时去首尾空白并按大小写不敏感去重。
   */
  tags?: string[]
  /** 可选：清单静态文案的多语言词典（`zh` / `en`），宿主 UI 按当前语言取 */
  i18n?: PluginManifestI18n
  /** 可选作者 */
  author?: string
  /**
   * 前端半（可选）。给了它，这个插件的界面就在**浏览器里**渲染，
   * 由 `manifest.client.surfaces` 声明有哪些面。
   */
  client?: PluginClientManifest
  /**
   * 这个插件要装哪些服务端 npm 包（包名 → semver range）。
   *
   * 不能在 `plugin.json` 里声明：本字段由加载器从插件目录 `package.json` 的
   * `dependencies` 读出（前端构建期依赖写 `devDependencies`，不会被当作服务端依赖）。
   * 装进**本插件目录**自己的 `node_modules`（非扁平，每个插件独立一份），版本互不顶掉；
   * 卸载插件删掉目录即连依赖一起删除。npm 参数带 `--legacy-peer-deps --omit=dev`，
   * 不装 peer 也不装 devDependencies，缺的 peer 由宿主解析层兜底。
   *
   * 禁止写 `@fizz/*` 与宿主共享包（`zod` / `ai` 等，见 `loader.ts` 的 `HOST_ALIAS_PACKAGES`）：
   * 那是宿主自己的包，插件版本一旦覆盖上去，`ctx` 的 `instanceof` 判定或 schema 实例就会分裂。
   */
  dependencies?: Record<string, string>
  /** 兼容性声明：`{ "fizz": ">=1.2.0" }`。不满足时**不加载**（与配置无关，是作者声明） */
  engines?: { fizz?: string }
  /**
   * 运行方式声明：`host` 在宿主进程内加载（共享主线程事件循环），`process` 起独立
   * 隔离进程。缺省 `process`；声明 `host` 的插件与宿主同进程，崩溃 / 阻塞会影响整个
   * 服务，只适合可信代码。
   */
  runtime?: PluginRuntimeMode
  /** 静态设置声明。提供（包括 []）后，列表和配置校验不执行插件 apply。 */
  settings?: UiSettingItem[]
  /**
   * 可导入 / 导出的插件数据集声明（插件设置页的「数据导入导出」分组据此列出）。
   * 插件在 apply 里用 `ctx.dataTransfer.provide(id, { export, import })` 注册对应处理器；
   * 标题 / 说明可用 i18n 的 `dataTransfer.<id>.title` / `.description` 覆盖。
   */
  dataTransfer?: PluginDataTransferDeclaration[]
  /**
   * 是否需要在后台服务启动时即挂载长驻运行时（缺省 false，首次 RPC / 对话轮再按需挂载）。
   * 适用于被动订阅追踪或会话事件、不希望漏掉首条事件的插件。停用或改配置后由宿主按同一声明重挂。
   */
  eager?: boolean
  /** 允许挂载到远端工作区（无本地工作区目录）的对话轮；默认 false（仅本地工作区加载）。 */
  supportsRemote?: boolean
  /** 允许容器项目由宿主渲染该插件的 prompt 段拼进 systemPrompt（容器内无插件加载器）；默认 false。 */
  containerPrompt?: boolean | string[]
}

/** 扫描到的一个插件（一个目录 + 一份 manifest） */
export interface PluginCandidate<S extends string = string> {
  /** 插件 id = manifest.id（稳定；启停状态按它记） */
  id: string
  /** 给人看的名字 = manifest.name */
  name: string
  /** manifest 原文（发现阶段已校验） */
  manifest: PluginManifest
  /** 入口文件绝对路径（manifest.entry 解析后） */
  file: string
  /** 前端 bundle 绝对路径（`manifest.client.entry` 解析后；没有就是 undefined） */
  clientFile?: string
  /** 插件目录 */
  dir: string
  /** 来源根目录 */
  root: string
  source: S
  /**
   * 安装时间（毫秒时间戳，取插件目录的创建时间；不支持 birthtime 的文件系统退到 ctime）。
   *
   * 只用于列表排序（新装的排前面），不参与身份 / 启停判断；取不到就是 undefined。
   */
  installedAt?: number
}

/** 带配置与启停态的插件描述（API 返回给设置页的形状） */
export interface PluginDescriptor<S extends string = string> extends PluginCandidate<S> {
  /** 最终是否启用（plugins.yml 的 enabled + 用户设置合并后的结果） */
  enabled: boolean
  /** plugins.yml 里配给它的 config（原样透传） */
  config?: unknown
}

/**
 * 插件库中的候选项（扫描随产品分发的 `plugins/` 目录得到）。
 *
 * 插件**不自动安装**：只有用户在「安装插件 → 从插件库安装」里选中并安装后，
 * 它才会被复制进用户级插件根（`~/.fizz/plugins`）并出现在已安装插件列表里。
 */
export interface PluginCatalogItem {
  id: string
  name: string
  description?: string
  version?: string
  /** 清单声明的标签（安装弹窗按它展示） */
  tags?: string[]
  /** 已转成 data URI 的图标 */
  icon?: string
  /** 清单静态文案多语言词典（安装弹窗按当前语言展示） */
  i18n?: PluginManifestI18n
  /** 是否已安装（同 id 已存在于已发现的插件列表） */
  installed: boolean
  /** 当前已安装版本（未安装或清单缺失版本时省略） */
  installedVersion?: string
  /** 插件库版本按 semver 严格高于已安装版本；由服务端判定。 */
  updateAvailable?: boolean
}

/** Git 预检静态信息及限时暂存凭据；确认后安装同一份源码，不再次请求仓库。 */
export type PluginGitPreview = Omit<PluginCatalogItem, 'installed'> & { revision: string; previewId: string }

/** 插件启停偏好：**默认全启用**，`disabled` 里是被用户关掉的插件 id */
export interface PluginSettings {
  disabled: string[]
  /**
   * 不在活动栏显示的插件 id（只影响声明了 `client.activity` 的插件）。
   *
   * 与 `disabled` 分开：停用是整颗插件不生效，这里只是把活动栏那颗入口收起来，
   * 插件本身照常启用、标签页照常可开。
   */
  hiddenActivities: string[]
}
