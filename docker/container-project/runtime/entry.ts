/**
 * 容器内运行时的 **bundle 入口**。
 *
 * 只 re-export 容器里真正需要的那几样 —— 这不是为了好看：vite 库模式按**可达性**打包，
 * 多导出一项就可能把宿主专用的东西（Electron 相关、浏览器面板、MCP 客户端）拖进镜像。
 * 所以这里**逐条列**，不写 `export * from '@fizz/agent'`。
 *
 * 产物：同目录的 `runtime.mjs`（构建命令见根 `build:runtime`）。
 * 容器内 `agent-host.mjs` 直接 `import('./runtime.mjs')`。
 */

/** 单轮对话编排（引擎 agent + 流事件适配）—— 容器内 agent 的心脏 */
export { runAgent, rawToolsPlugin } from '@fizz/agent'

/** 内置文件 / 命令工具集（带路径安全与审批）；`root` 传容器内的 `/workspace` */
export { buildAgentTools } from '@fizz/tools'

/** 联网抓取（容器里也允许 agent 上网查东西） */
export { buildWebFetchTool } from '@fizz/tools'

/** 追问用户（宿主把它的闸挂在 SSE 帧上，见 `agent-host.mjs`） */
export { buildAskFollowupTool, ASK_FOLLOWUP_TOOL } from '@fizz/tools'

/**
 * 按白名单**裁剪并校验**工具集（`CONTAINER_AGENT_TOOL_KEYS`）。
 *
 * 容器里不用 `includeTools` 那种「选择性构建」：文件类工具来自 `buildAgentTools`、
 * 联网来自 `buildWebFetchTool`、追问来自 `buildAskFollowupTool`，三份各自成型后在
 * 这里合并过滤 —— 缺一个白名单键 `filterToolSet` 会**当场抛错**（不是静默少一个工具）。
 */
export { filterToolSet } from '@fizz/tools'

/** 工具白名单（宿主与容器**共用一份**，避免两边名单漂移） */
export { CONTAINER_AGENT_TOOL_KEYS } from '@fizz/contracts/types'

/** 窗口下限与解析工具；主轮窗口由宿主解析，通过控制端点更新容器活值。 */
export { resolveContextWindow, MIN_CONTEXT_WINDOW } from '@fizz/contracts/types'

/** 上下文窗口没配时的环境变量兜底（`FIZZ_CONTEXT_BUDGET`，与 `runAgent` 同源） */
export { defaultContextWindowFromEnv } from '@fizz/agent'

/** 容器内协议版本（宿主握手时比对） */
export { CONTAINER_PROTOCOL_VERSION } from '@fizz/contracts/types'

/**
 * 会话历史回溯插件（`history_search` / `history_read`）。
 *
 * 容器里**没有插件加载器**（`agent-host.mjs` 是独立 mjs，不扫 `plugins/` 目录），但容器
 * 会话照样会压缩上下文，压缩后的原文同样得找得回来。所以这里直接内联**同一个内置插件
 * 源码**（相对路径 import，vite 打进 bundle），而不是在容器里另写一份工具定义。
 */
export { default as conversationHistoryPlugin } from '../../../plugins/conversation-history/index'

/**
 * 待办清单插件（`todowrite`）。容器里同样没有插件加载器，所以也内联同一份源码。
 */
export { default as todowritePlugin } from '../../../plugins/todowrite/index'

/**
 * 工具意图插件（`tool-intent`）：容器没有插件加载器，而 `/runs` 会带一个 `toolIntent`
 * 开关（宿主按设置 →「插件」里的启停算好传进来），少了它容器会话就没有工具卡标题。
 */
export { default as toolIntentPlugin } from '../../../plugins/tool-intent/index'

/** 时间与预算提醒共用宿主那一份插件，按 /runs 的 timeAwareness 启停。 */
export { default as timeAwarenessPlugin } from '../../../plugins/time-awareness/index'
