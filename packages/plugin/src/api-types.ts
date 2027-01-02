/**
 * 插件界面清单 / 客户端分包 / RPC / 监听服务 / 桌面挂件的 API DTO。
 * 类型真源在本包，前端一律 `import type` 引用。
 */
import type { DesktopWidgetOptions } from './widget-types'
import type { PluginPaletteProviderView } from './plugin-palette'

export interface PluginListeningServiceInfo {
  /** 唯一记录 key */
  key: string;
  /** 监听进程归属的插件 id */
  pluginId: string;
  /** 插件显示名 */
  pluginName: string;
  /** 插件运行模式：host = 宿主同进程，process = 隔离子进程 */
  runtime: "host" | "process";
  /** 服务类型：HTTP 服务或裸 TCP 监听 */
  kind: "http" | "tcp";
  /** 实际绑定地址 */
  host: string;
  /** 实际监听端口（含随机端口分配后的真实端口） */
  port: number;
  /** 监听开始时间（ms 时间戳） */
  startedAt: number;
}

export interface PluginListeningServicesResponse {
  services: PluginListeningServiceInfo[];
}

/** 挂件定义与窗口实例分离。同步清单只包含定义，实例由用户管理。 */
export type WidgetSpec = { key: string; rev: string; options?: DesktopWidgetOptions }

export type WidgetAction = 'add' | 'remove' | 'open' | 'close' | 'pin' | 'pass' | 'display' | 'reset' | 'larger' | 'smaller'

export type WidgetStatus = 'idle' | 'working' | 'approval'

export type WidgetState = { key: string; enabled: boolean; pinned: boolean; pass: 'auto' | 'always' | 'never'; failed: boolean }

/** 插件声明的一个界面（浏览器侧的形态；只有数据，bundle 负责怎么画） */
export interface PluginSurfaceView {
  /** 全局唯一的 key：`插件id:面id`。插件 id 是绝对路径，所以跨目录也不会撞 */
  key: string;
  /** 哪个插件（= 入口文件绝对路径） */
  pluginId: string;
  /** 插件显示名（标签页 / 侧栏里标一下归属） */
  pluginName: string;
  kind: "view";
  /** 面 id（插件内部唯一） */
  id: string;
  title: string;
  /** 面放在哪：主区域标签页（缺省）/ 活动栏侧边栏 / 会话右侧 SidePanel 标签 / 输入框上方槽位 / 插件设置详情 / 只能 ctx.openView 带参打开的子页 */
  placement?: "tab" | "sidebar" | "sidePanel" | "composer" | "settings" | "statusBar" | "overlay" | "desktop-widget" | "subpage";
  /** 状态栏挂载区域，默认 right。 */
  statusBarSide?: "left" | "right";
  widget?: DesktopWidgetOptions;
  /** `placement: 'settings'` 时：自定义面取代自动生成的设置表单（true 整页接管；string[] 按字段 id 部分接管） */
  replacesSettings?: boolean | string[];
  /** 插件声明的活动栏入口（每个面都带同一份，前端按 pluginId 去重） */
  pluginActivity?: {
    id: string;
    title: string;
    icon?: string;
    surfaceId: string;
  };
  /** 这个**面**的图标：`data:image/*` 的 data URI（服务端只放行这个形状） */
  icon?: string;
  /**
   * **插件**的图标（清单 `icon`）—— 「插件」侧栏的列表行用它。
   *
   * 与 `icon` 分开：一个插件可能有多个面，面图标是给面用的，列表行要的是「这个插件长什么样」。
   */
  pluginIcon?: string;
  /**
   * **插件**的说明（清单 `description`）—— 「插件」侧栏的列表行用它。
   *
   * 与面自己的 `title` 不是一回事：`title` 是「这一面叫什么」，说明是「这个插件干什么」。
   * 清单里没写就是 undefined（不编默认文案，界面自己决定要不要留空）。
   */
  pluginDescription?: string;
  /** 清单静态文案多语言词典（`manifest.i18n`，按当前界面语言本地化插件名 / 描述 / 面标题等） */
  pluginI18n?: Record<string, Record<string, string>>;
  /** **插件**的版本（清单 `version` 原文，semver）—— 列表行标一下，便于排查「装的是哪版」 */
  pluginVersion?: string;
  /** **插件**的安装时间（毫秒时间戳）—— 插件侧栏按它把新安装的排在前面 */
  pluginInstalledAt?: number;
  /** 排序（小在前） */
  order: number;
  /**
   * 前端 bundle 的源码指纹（`client.entry` 的 mtime + size）。
   *
   * 用来失效缓存：插件改过 `client.js` 之后指纹变，前端据此重新拉取并执行。
   */
  clientRev: string;
}

/** 插件声明的一个文件格式打开器（只列已启用插件，扩展名已归一成小写不带点） */
export interface PluginFileOpenerView {
  pluginId: string;
  pluginName: string;
  id: string;
  surfaceId: string;
  extensions: string[];
  priority: number;
  /** 在文件面板 / 文件管理器的现有预览区渲染，params.fileUrl 由宿主读取并管理生命周期。 */
  preview?: boolean;
  /** 目标面的位置：缺省 / tab 开主区域标签；sidePanel 开进会话右侧 SidePanel */
  placement?: "tab" | "sidePanel";
  /** 插件清单静态文案词典（本地化插件名等） */
  pluginI18n?: Record<string, Record<string, string>>;
}

/** GET /api/plugins/surfaces 的响应 */
/** 插件贡献的斜线命令（只列已启用插件） */
export interface PluginCommandView {
  pluginId: string;
  pluginName: string;
  name: string;
  title: string;
  description: string;
  argsHint?: string;
  noArgs?: boolean;
  noAttachments?: boolean;
  requiresFullAccess?: boolean;
  requiresBuiltinAgent?: boolean;
  requiresWorkspacePath?: boolean;
  confirm?: { title: string; description: string; confirmLabel?: string };
  rpc: string;
  statusRpc?: string;
  createConversation?: boolean;
  pluginI18n?: Record<string, Record<string, string>>;
}

/** 带前端 bundle 的已启用插件（即使没有 declared surfaces，也可能提供工具渲染扩展） */
export interface PluginClientChunk {
  /** 相对于 client.js 的产物路径，只允许 client-chunks 下的 JS。 */
  file: string;
  imports: string[];
  bytes: number;
  sha256: string;
}

export interface PluginClientChunkManifest {
  version: 1;
  entry: string;
  chunks: PluginClientChunk[];
  /** 将清单绑定到本次生成的 client.js，避免更新中途混用。 */
  entrySha256: string;
}

export interface PluginClientBundle {
  code: string;
  rev: string;
  chunks?: PluginClientChunkManifest;
}

export interface PluginClientEntryView {
  pluginId: string;
  /** 前端 bundle 版本指纹（同 PluginSurfaceView.clientRev） */
  rev: string;
}

export interface PluginSurfacesResult {
  surfaces: PluginSurfaceView[];
  /** 当前已启用插件贡献的文件格式打开器（可选以兼容旧服务端响应） */
  fileOpeners?: PluginFileOpenerView[];
  /** 当前已启用插件贡献的斜线命令（可选以兼容旧服务端响应） */
  commands?: PluginCommandView[];
  /** 命令面板数据源，独立于斜线命令。 */
  palette?: PluginPaletteProviderView[];
  /** 当前全部已启用插件的 id（含无前端界面的插件，供斜线命令等判断插件可用性） */
  enabledPluginIds?: string[];
  /** 所有带前端 bundle 的已启用插件（供工具渲染扩展按 toolPluginId 加载模块） */
  pluginClients?: PluginClientEntryView[];
}

/**
 * POST /api/plugins/rpc：调用插件注册的一个方法（`ctx.rpc.handle` 的另一头）。
 *
 * 为什么要有这条通道：插件的前端半拿不到任何后端能力（也不能自己开 HTTP 路由，
 * desktop 走 IPC 桥、根本没有端口）。RPC 是它取数据的唯一入口，三端同一条。
 */
export interface PluginRpcRequest {
  /** 插件 id（= 入口文件绝对路径） */
  pluginId: string;
  /** 方法名（插件里 `ctx.rpc.handle(name, fn)` 注册过） */
  method: string;
  /** 原样传给处理器的 JSON（体积上限由服务端限） */
  payload?: unknown;
  /** 当前项目根目录（项目级插件按它分流；全局调用时缺省） */
  workspacePath?: string;
}

/** POST /api/plugins/rpc 的响应 */
export interface PluginRpcResponse {
  ok: boolean;
  /** 处理器的返回值（必须可 JSON 序列化） */
  data?: unknown;
  /** 失败原因的人话（处理器抛错时是它抛的原话） */
  error?: string;
}
