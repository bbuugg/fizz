/** 对话消息与 parts 类型：AgentChatMessage / AgentMessagePart / 附件引用。 */
import { NATIVE_HISTORY, type NativeHistory } from './native-history'
import type { AgentHandoff, SubagentDelegation } from '@fizz/agent/types'
import type { AcpToolCallContent } from '@fizz/acp'
import type { AcpContextUsage } from '@fizz/acp/session-types'
import type { AgentStopReason, LoopStopInfo, TurnUsage } from './conversation-types'
import type { AgentTarget, AiReasoningEffort } from './model-settings'
import type { HistoryReceipt } from '@fizz/mcp/history-types'

/** Agent 聊天消息：原生记录的客户端投影，part 形状与 AiChatMessage 一致。 */
export interface AgentChatMessage {
  /** 仅服务端历史文件序列化；签名与扩展状态不随浏览器视图或 SSE 发送；模型直接使用受信任的原生记录。 */
  [NATIVE_HISTORY]?: NativeHistory
  id: string
  /** 产生此消息的目标；只作来源标记，不进入模型上下文。 */
  agentTarget?: AgentTarget
  handoff?: AgentHandoff
  historyReceipt?: HistoryReceipt
  role: 'user' | 'assistant'
  parts: AgentMessagePart[]
  createdAt: number
  /** 这一轮的用量统计（只有助手消息、且一轮跑完后才有） */
  usage?: TurnUsage
  /**
   * 这一轮的耗时（毫秒）—— **只在没有 `usage` 时单独给**。
   *
   * 两种来路：
   * - **ACP**：它的 finish 帧从不带 token 用量（agent 协议里没有这层），每轮都只能给这个数；
   * - **内置后端被中断 / 出错**：中止的那一轮常常一个 usage chunk 都没收到（用户点停止时
   *   模型可能正卡在思考或工具执行里），`usage` 做不出来，但「已经工作了多久」仍然要看。
   *
   * 「这一轮用了多久」是 UI 真需要的一个数 —— 折叠条抬头拿它显示「已工作 1 分 12 秒」，
   * 缺了就只剩「思考 ×3 · 工具调用 ×5」的计数摘要（看着像这一轮没结束）。
   *
   * 因此耗时单独一个字段，`usage` 保持「有 token 才算有」（用量统计 / 消息底部那行
   * 不会被 0 token 污染）。渲染端读 `usage.durationMs ?? durationMs`。
   *
   * 内置与 ACP 均随统一时间线落盘；旧 ACP 首次回放无法恢复之前未保存的耗时。
   */
  durationMs?: number
  /**
   * 这一轮的**估算用量**：只在拿不到真实 `usage` 时由客户端填（目前就是 ACP 轮次）。
   *
   * 为什么不在 `usage` 里造一份假数据：`usage` 的语义是「上游上报的真值」，伪造的数字
   * 会让「输入 / 合计 / 缓存命中」这些根本没有的格子显示成 0，比不显示更误导。这里只
   * 记客户端**确实能估出来**的两个量（输出 token、生成速度），界面也必须明确标成估算。
   *
   * 口径见 `agent-kit/src/shared/lib/live-tps.ts`：分子按字符估算（CJK 加权），分母是
   * 「只累计有输出增量的时间片」。**只活在客户端本地消息上**：不落盘、不经服务端，
   * 刷新后没有这个字段。
   */
  estimatedUsage?: {
    /** 估算的生成速度（tok/s），与 `TurnUsage.tps` 同口径 */
    tps: number
    /** 按字符估算的输出 token 累计（含思考与工具入参） */
    outputTokens: number
  }
  /**
   * 这一轮是**被截断**的（步数上限或防循环保护）：有值就说明模型
   * 是被闸停下的，不是自己说完的。
   *
   * 为什么挂在消息上而不是做成一个 part：part 会被 `toModelMessages` 回传进模型上下文，
   * 等于每轮白付一句「你上次被截断了」；这个字段只给渲染层，**不进模型上下文**
   * （与 `durationMs` 同一口径），落盘后刷新仍在，用户不会过一会儿又不知道为什么停的。
   *
   * 缺省 = 正常结束（老数据也都没有这个字段，渲染完全不变）。
   */
  stopReason?: AgentStopReason
  loop?: LoopStopInfo
  /** 这一轮实际跑了多少步（只有 `stopReason` 存在时给：撞上限时用户要看「用满了多少」） */
  steps?: number
  /**
   * 上下文占用快照（见流事件的 `context-usage`）。
   *
   * 与 `usage` 分开：`usage` 是一轮跑完才有的完整统计；这个字段是「当前上下文用了
   * 多少 / 窗口多大」，**流式期间就会更新**，给上下文圆环当分子 / 分母用。
   *
   * 两条来源都写这里（同名同形，渲染端不分叉）：
   * - **ACP**：agent 侧通过 `usage_update` 上报，仅 ACP 会话会有；只在**本次会话进程内**
   *   有效（刷新就没了），跨刷新保留的是会话配置里的 `AgentConversation.acpContextUsage`；
   * - **内置**：`runAgent` 在每个工具步骤边界（`onIterationComplete`）估算后推来
   *   （口径同 `TurnUsage.contextTokens`），圆环因此在一轮之内也持续刷新。
   */
  contextUsage?: AcpContextUsage
}

/** 工作区目录项（文件树用；`path` 相对工作区根、统一 '/' 分隔） */
export type FileLinkKind = 'symlink' | 'lnk' | 'url'
export interface FileLinkInfo {
  state: 'ok' | 'missing' | 'denied' | 'loop' | 'outside' | 'unknown' | 'unverified'
  /** 展示 / 复制用；不可直接交给文件操作。 */
  target?: string
  /** 仅已验证目标提供，工作区为相对路径，文件管理器为绝对路径。 */
  path?: string
  isDir?: boolean
  size?: number
}

export interface LocalLinkMetadata {
  /** 普通文件有多个硬链接时才填。 */
  nlink?: number
  /** Win32 已确认是目录联接；无法确认时按符号链接展示。 */
  junction?: boolean
}

export interface AgentFsEntry extends LocalLinkMetadata {
  isLink?: boolean
  linkInfo?: FileLinkInfo
  name: string
  path: string
  type: 'file' | 'dir'
  /**
   * 命中忽略规则的条目（默认黑名单 / 工作区 `.gitignore`）。
   *
   * 平时列表**根本不会返回**它们；只有显式要求「连被忽略的也列出来」（文件树的
   * 「显示被忽略」开关）时才会带上这个标记 —— 树里据此把它压暗，用户一眼能看出
   * 「这东西平时是被藏起来的」，而不是以为它本来就该在这儿。
   */
  ignored?: boolean
}

/** 读到的文件内容（编辑器用；二进制与超大文件在主进程就被挡掉） */
export interface AgentFsFile {
  path: string
  content: string
  /** 字节数 */
  size: number
}

/**
 * 附件引用：先经 POST /api/uploads 上传拿到的 url，再随消息提交 / 入队 / 落历史。
 * 三处共用同一形状（ChatRequest.files / QueuedMessage.files / file part），改一处三处同步。
 */
export interface UploadFileRef {
  /** 原始文件名（仅展示用；存储名是服务端生成的 uuid） */
  name: string
  mediaType: string
  url: string
}

/**
 * 待发送队列里的一条消息：会话进行中用户继续发的内容先排在这里，本轮结束依次发出。
 *
 * 与 `AgentChatMessage` 的区别：它**还没发给模型**，因此不落消息历史（否则刷新后
 * 会看到两遍）。队列整体持久化在会话上（`AgentConversation.queuedMessages`），
 * 换设备 / 刷新都能续上，拖拽排序通过队列操作接口同步。
 */
export interface QueuedMessage {
  /** 前端生成的稳定 id（本地 `nextLocalId('q')`），删除 / 排序 / 编辑都认它 */
  id: string
  /** 消息正文（trim 后非空才入队；带附件时允许为空串） */
  text: string
  /** 入队时间（毫秒；只用于展示与排序稳定性，不参与业务） */
  createdAt: number
  /** 附件（先上传拿到 url 的那份引用），随消息一起入队与发出 */
  files?: UploadFileRef[]
  /**
   * 入队时这条消息选中的模型目标。队列轮由服务端在上一轮收尾后派发，那时如果只按
   * 会话落盘解析模型，会撞上「切模型的 PATCH 还没落盘 / 串行队列里排在后面」的竞态，
   * 用旧模型跑（用户报过的 bug）。入队时把目标一并冻进消息，派发时显式带上，
   * 与前台发送走同一条请求解析路径。
   */
  target?: AgentTarget
  /** 与目标一起冻结，避免后续调档改变已排队的轮次。 */
  acpOverrides?: {
    modeId?: string
    thoughtLevel?: string
    configOptionValues?: Record<string, string | boolean>
  }
  reasoningEffort?: AiReasoningEffort | null
  contextWindow?: number | null
}

/**
 * Agent 会话：一个工作区下可以有多个独立会话。
 *
 * 消息随会话一起持久化 —— 会话列表的意义就是能随时切回去接着聊，
 * 而 ACP 后端的 agent 上下文按会话隔离（见 services/ai/acp-agent.ts）。
 */


/**
 * 一条「错误」在 parts 里的**文本前缀**。
 *
 * 错误**不是**独立 part 类型，而是走消息流落成一条 `text` part（服务端
 * `server/agent-parts.ts` 的 `errorPart` 与前端 `shared/lib/parts.ts` 的 `applyEvent`
 * 两处都这么写），历史里存的也就是这段纯文本 —— 所以加新字段也救不了老数据。
 *
 * 两端共用这个常量、渲染层靠它认出「这一段是错误」（`isErrorText`）：
 * 认出来才能挂「重新加载」按钮，否则用户只能刷新整页 / 重启 App。
 * **改前缀 = 老消息上的按钮会消失**，别随手动。
 */
export const ERROR_TEXT_PREFIX = '⚠️ '

export type AgentMessagePart =
  | { type: 'text'; text: string }
  | {
      /** 附件（图片 / PDF）：`url` 是上传接口（POST /api/uploads）返回的地址，随历史落盘 */
      type: 'file'
      url: string
      mediaType: string
      /** 原始文件名（仅展示用；存储名是服务端生成的 uuid） */
      name: string
    }
  | { type: 'reasoning'; text: string }
  /**
   * 上下文压缩摘要：较早的对话被换成这段摘要，**随消息落盘**（刷新不丢）。
   *
   * 渲染复用思考折叠块（只有图标 / 标题不同，见 PartView 的 CompactionView）；
   * 成功结束后按 `retainedFrom` 替换较早历史、保留未摘要的尾部，原文仍在会话文件可回溯。
   */
  | {
      type: 'compaction-summary'
      text: string
      /** 压缩前 / 后的上下文 token（给标题上的「节省 N」提示用） */
      before?: number
      after?: number
      /** 原样保留的尾部从这条用户消息开始；缺失时不能安全替换历史。 */
      retainedFrom?: string
      /**
       * **轮内压缩**的锚点：摘要除了 `retainedFrom` 之前的历史，还覆盖了 `retainedFrom` 那一轮里
       * 到这条 tool-call（含）为止的过程 —— 重建上下文时这一段不再回传。
       * 缺失 = 整轮压缩（`retainedFrom` 那一轮原样保留）。旧摘要一律没有这个字段，行为不变。
       */
      compactedThrough?: string
      /** false 表示不可再安全切分的尾部仍超过预算；缺省表示未设置预算。 */
      tailBudgetMet?: boolean
    }
  | {
      type: 'tool-call'
      toolCallId: string
      toolName: string
      input: unknown
      /** 工具展示适配器来源：`builtin` / `acp:<agent-config-id>`；缺省兼容旧历史。 */
      toolAdapterId?: string
      /** ACP agent 的稳定预设身份，用于选择该 agent 的参数字段适配器。 */
      toolAdapterProfile?: string
      /**
       * **这一步在干什么**（一句话的自然语言标题）：由插件通过 `tool:annotate` 钩子给出
       * （内置实现见 `plugins/tool-intent`）。界面拿它当工具卡标题、工具名退到明细；
       * 缺失时退回工具名。
       *
       * 与 ACP 的 `title` 是两件事：那个是外部 agent 给的展示标题（可能是整段脚本），
       * 不能当卡标题。这个字段是我们自己的「步骤标题」通道，与具体后端无关。
       */
      label?: string
      /**
       * 插件工具注册时声明的展示元数据（`ctx.tools.register(..., { label, icon })`）：
       * 工具卡标题与图标，页面刷新后仍由落盘的 part 直接还原。
       * 标题优先级：`label`（步骤标题）> `toolLabel` > 内置表 > 原工具名；
       * 图标优先级：`toolIcon`（白名单名）> 内置表 > ACP 类别 > 扳手。
       */
      toolLabel?: string
      toolIcon?: string
      /**
       * 注册该工具的插件 id（`manifest.id`）：供前端加载插件的工具渲染扩展。
       * 旧历史与内置工具没有这个字段，界面落回通用卡片。
       */
      toolPluginId?: string
      /**
       * **流式期**的原始入参文本（累积的模型输出，通常是**截断的** JSON）。
       *
       * 只喂渲染（写文件时能看到内容一点点变长）；完整 `tool-call` 到达时会被丢掉
       * （见 `lib/parts.ts` 的 applyEvent），所以它**不会进落盘的历史** ——
       * 刷新 / 切会话后卡片回到「只有完整 input」的状态，这是预期行为。
       */
      inputText?: string
      /**
       * 子智能体（subagent）的**实时输出文本**（流式期间累积）。
       *
       * 与 `inputText` 分开的原因：那个装的是「截断的 JSON 入参」，喂给 JSON 预览
       * 逻辑；子 agent 的输出是自然语言，塞进去会被当成坏 JSON 高亮。两者都是
       * 只喂渲染、不进落盘历史的临时字段。
       */
      subagentText?: string
      /**
       * 子智能体**最近一次**工具调用（只给工具名，不铺开结果）。
       *
       * 与 `subagentText` 一样只喂渲染、不进落盘历史。子 agent 在长时间翻代码、
       * 还没吐出正文时，卡片靠它显示「正在 read」，避免看起来像卡死。
       */
      subagentTool?: string
      /** 子智能体已经发起过多少次工具调用（只增不减） */
      subagentToolCount?: number
      /**
       * 上一条 `subagentTool` 对应的子侧 toolCallId：同一调用重复上报时不再计数。
       * 只喂渲染，不进落盘历史。
       */
      subagentToolId?: string
      /**
       * 子智能体的**完整过程记录**（子 agent 自己的思考 / 工具调用 / 正文）。
       *
       * 与上面几个 `subagent*` 字段的本质区别：那些是「派活卡上的一行进度」，只喂渲染；
       * 这一份**随消息落盘**，让用户能 attach 进去看整段过程（折叠条 / 工具卡与主任务
       * 完全同一套渲染），也让人能回答「这次派活到底为什么没给结论」。
       *
       * 形状刻意与主消息的 `parts` 同构：`SubagentDelegation.parts` 就是
       * `AgentMessagePart[]`，渲染端直接复用 `MessageParts`（见 `SubagentPanel`）。
       * 子 agent 没有派活工具，所以这份 parts 里不会再有 `delegation`（不会递归）。
       */
      delegation?: SubagentDelegation
      /**
       * **流式期**的命令实时输出（stdout / stderr 分开累积）。
       *
       * 与 `inputText` / `subagentText` 同性质：只喂渲染、不进落盘历史；
       * 收口时机是 `tool-result` 回填（见 `lib/parts.ts` 的 applyEvent）——
       * 卡片随之换成结果直显。超 `MAX_LIVE_OUTPUT`（64_000 字符）只保留尾部，
       * 防 `yes` / `find /` 之类把前端内存吃光。
       */
      liveOutput?: { stdout: string; stderr: string }
      /**
       * ACP 工具种类（session/update 的 toolCall.kind：read / edit / execute …）。
       * 内置工具没有 —— 前端据此对 ACP 工具做「内容直显」。
       */
      acpKind?: string
      /**
       * ACP 工具的展示内容（toolCall.content 原样收窄，见 AcpToolCallContent）。
       * 有它就不走「输入 / 输出 JSON」的折叠卡，直接渲染 diff / 文本等。
       */
      acpContent?: AcpToolCallContent[]
      /**
       * ACP agent 给的展示标题（session/update 的 toolCall.title，例如
       * `Bash: npm test`）。**它不是工具名** —— 不少 agent 压根不给 name，
       * 标题里塞的是具体命令 / 脚本文本，拿它当工具名会把卡片标题撑成一长串命令。
       * 只悬停提示 / 兜底展示用，头部标题请看 `toolCardTitle`。
       */
      title?: string
      /**
       * 工具结果 —— **落盘形状就是「回填到对应的 tool-call 上」**，不另起一个
       * `tool-result` part（见 `apps/server/src/server/agent-parts.ts` 的
       * `foldEventIntoParts` 与前端 `lib/parts.ts` 的 `applyEvent`，两端同构）。
       *
       * 缺省 = 这次调用没有结果（用户中止 / 工具没跑完）：渲染端据此判「运行中」，
       * 历史转换据此补占位结果。
       *
       * 旧记录的独立结果在读入时由 normalizeHistoryMessages 回填。
       */
      output?: unknown
      /** 工具执行失败（`output` 是错误文本） */
      isError?: boolean
    }
