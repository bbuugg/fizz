/**
 * 一轮对话的启动服务：把「Agent 循环的生命周期」从「客户端那条 SSE 连接」上摘下来。
 *
 * 背景：以前一轮对话就活在 `POST /api/chat` 的那个 `streamSSE` 回调里 —— 客户端一断开
 * （刷新页面、Ctrl+R、切标签页）服务端就把整轮 abort 掉，助手回复也只在那条流结束时
 * 才落盘，于是「刷新 = 现场全丢」。
 *
 * 现在改成：run 由 `chat-run.ts` 的注册表托管，这里的 `startTurn` 只负责**启动**它。
 * 连接断开只是退订（`sub.close()`），run 继续跑完并照常落盘 —— 已经产生的正文 / 思考
 * / 工具调用一点不少。客户端（刷新后 / 切回会话时）发现 run 还在跑而本地没人订着它，
 * 用 `GET /api/chat/active` 查到后经 `GET /api/chat/stream?requestId=` 重新 attach：
 * 先回放帧日志再转直播，现场就回来了。`POST /api/chat/abort` 仍可按 conversationId
 * 直接停掉一条 run（用户点「停止」，或 attach 不可用时的兜底）。
 *
 * **为什么独立成服务**：除了聊天路由，定时任务的调度器（`lib/server/scheduler.ts`）也要
 * 起「没有人发消息」的会话 —— 两者必须走完全相同的机制（帧日志 / 落盘 / 审批 / 事件广播），
 * 否则触发的会话在界面上就是二等公民。所以整段逻辑抽到这里，路由与调度器各自调用。
 *
 * ⚠️ 这里刻意**只放内存**：服务端进程重启后 run 全丢（半截正文不再恢复，用户消息仍在）。
 */
import { assistantSliceId } from '@fizz/workspace/message-parts'
import { buildUserParts } from '@fizz/workspace/upload'
import { resolveMaxSteps, resolveToolCallConcurrency } from '@fizz/workspace/turn-limits'
import type { ChatRequest } from '@fizz/agent'
import type { ConversationQueuePumpInput } from '@fizz/workspace'
import type { UploadFileRef } from '@fizz/workspace/message-types'
import { defaultContextWindowFromEnv, rawToolsPlugin, runAgent, type AgentConfirmInput, type MountedPlugin, type RunAgentResult } from '@fizz/agent'
import { isRemoteWorkspace } from '@fizz/workspace/workspace-types'
import { normalizeReasoningEffort, resolveContextWindow, resolveEffectiveContextWindow, resolveModelSettings } from '@fizz/workspace/model-settings'
import type { AgentStopInfo } from '@fizz/workspace/conversation-types'
import type { NativeTurnHistory } from '@fizz/workspace/native-history'
import { DEFAULT_BROWSER_SETTINGS } from '@fizz/workspace/browser-types'
import { nativeSessionOf, withNativeSession } from '@fizz/workspace/native-history'
import { buildMcpToolset } from '@fizz/mcp'
import {
  browserRuntimeInfo,
  buildAskFollowupTool,
  buildBrowserToolSet,
  buildOrchestrationTools,
  ORCHESTRATION_HINT,
  externalHistoryEvidence,
  resolveBrowserChannel,
  resolveCommandSandbox,
  sandboxPolicyForMode,
  spawnBackgroundShell
} from '@fizz/tools'
import { getAcpImageSupport, runAcpAgent } from '@fizz/acp'
import { discoverChatPlugins, serverPiExtensionDir } from './plugin-roots'
import { getPluginRuntime, pluginRuntimeContribution } from './plugin-runtime'
import { refreshPluginModels } from './plugin-models'
import { serverSkillsForAgent } from './skill-roots'
import { initialConversationTitle, scheduleConversationTitle } from './conversation-title'
import {
  createAttachmentResolver,
  readAttachmentBytes,
  validateUploadFiles
} from './upload/index'
import { acpPromptAttachments } from './acp-attachments'
import { acpHistory } from './acp-history'
import { acpMcpServers, readableAcpHistory } from './acp-mcp'
import { mcpOAuthProviderFor } from './mcp-oauth'
import type { AcpContextUsage } from '@fizz/acp/session-types'
import type { AgentChatMessage } from '@fizz/workspace/message-types'
import type { AgentConversation, TurnUsage } from '@fizz/workspace/conversation-types'
import type { AgentStreamEvent, DelegationStreamEvent } from '@fizz/agent/types'
import type { AiModelConfig, AiPermissionMode } from '@fizz/workspace/model-settings'
import type { AcpAgentConfig } from '@fizz/acp'
import { conversationQueueDispatching, domain, store, emitServerEvent, markDirty } from './state'
import { createConfirmGate, releaseConfirmsFor } from './confirm-gate'
import { agentPrefs } from './prefs'
import { createFollowupGate, releaseFollowupsFor } from './followup-gate'
import { createElicitationGate } from './acp-elicitation-gate'
import { startContainerTurn } from './container-projects/turn'
import { buildCodingAssembly } from './profiles/coding'
import { excerptOf, foldEventIntoParts } from './agent-parts'
import {
  abortRun,
  createRun,
  emit,
  finishRun,
  findActiveByConversation,
  releaseConversationRunStart,
  reserveConversationRunStart,
  type ChatRun
} from './chat-run'
import { startBackgroundTask, stopSessionSubagents } from './background-tasks'
import { adoptAgentCommand, createAgentTaskBridge } from './agent-tasks'
import { refreshAcpSessionState } from './acp-session-state'
import { pickAcpAutoPermissionOption } from './acp-permission'
import { appendAcpTranscript } from './acp-transcripts'
import { describeError, errorDetail } from './lib/http'
import { appLog } from '@fizz/workspace'
import { buildAssistantMessage } from './assistant-message'
import { imageTools } from './image-tools'
import { createLocalBackend } from '@fizz/tools'
import { createRemoteBackend } from './ssh/workspace-backend'
import { isAiPermissionMode, resolvePermissionMode } from './permission-mode'
import { dispatchConversationQueue } from './conversation-queue-pump'
import { createOrchestrationToolCallbacks } from './orchestration'
import { scheduleConversationWake, takePendingNoticeMessageForSteer } from './conversation-notices'

/** confirm 模式审批的缺省超时与等待体工厂迁到了 `./confirm-gate`(聊天 / 助手共用) */

/**
 * 确认等待体与四 kind 选项迁到了 `./confirm-gate`；提问（followup）的挂起逻辑迁到了
 * `./followup-gate`（聊天与容器型项目共用一个工厂，释放按 requestId 走）。
 */

/**
 * 无人值守场景的兜底（定时任务起的会话没有人在看）：把这条 run 挂着的审批 / 提问
 * 全部按「拒绝 / 跳过」放行，别让一轮对话永远停在等答复上。worker 在起跑后挂个
 * 定时器调它；正常跑完的场景 `finishRun` 前的收尾已经清过，这里再调是幂等空转。
 */
export function releaseUnattendedWaits(requestId: string): void {
  releaseConfirmsFor(requestId, false)
  releaseFollowupsFor(requestId)
}

/**
 * 组装这一轮发往模型的历史：会话已有消息 + 本轮用户消息。
 *
 * 容器型项目也走这一份（`container-projects/turn.ts`）：容器里跑的是同一个引擎运行时，
 * 拿到的历史与本地一致。
 */
export function historyForTurn(
  conversation: AgentConversation,
  userMessage: AgentChatMessage
): AgentChatMessage[] {
  return withNativeSession([...conversation.messages, userMessage], nativeSessionOf(conversation.messages) ?? null)
}

/**
 * 服务端取而不是让前端从帧里自己摘：只有把 `conversation:finished` 的内容放在**事件**里，
 * 才能在别的标签页 / 别的会话（那些地方没有这轮的帧日志）也弹出带摘要的通知。
 * 实现迁到了 `./agent-parts`(聊天 / 助手共用)。
 */

export function persistAssistantMessage(
  conversationId: string,
  parts: AgentChatMessage['parts'],
  usage?: TurnUsage,
  /**
   * 落盘用的 id。客户端给了就用它（见 `ChatRequest.assistantMessageId`）—— 收尾时客户端
   * 拿服务端权威历史覆盖本地现场，id 不变才不会把刚跑完这一轮的子树整棵重挂载。
   * 缺省（老客户端 / 插话兜底起的新一轮）才自生成。
   */
  id?: string,
  /**
   * 这一轮的耗时 —— **只在没有 `usage` 时才需要**（`usage` 自带 `durationMs`，两个都写
   * 会打架）。
   *
   * 内置后端被中止的那一轮常常一个 usage chunk 都没收到（用户点停止时模型可能正卡在
   * 思考或工具执行里），这时耗时只能由 finish 帧单独给（见 `agent.ts` 的 `finishTiming`）。
   * 折叠条抬头读 `usage?.durationMs ?? message.durationMs`（`message-parts.tsx`），
   * 少了它整轮就退回「思考 ×5 · 工具调用 ×5」的计数摘要 —— 用户看到的是「这一轮
   * 好像没结束」。
   */
  durationMs?: number,
  /**
   * 被单轮步数上限截断时给（见 `AgentStopReason`）：落盘后刷新仍在，用户不会过一会儿
   * 又不知道为什么停的。与 `durationMs` 不互斥（一个说「为什么停」、一个说「花了多久」）。
   */
  stop?: AgentStopInfo,
  contextUsage?: AcpContextUsage,
  agentTarget?: AgentChatMessage['agentTarget'],
  historyReceipt?: AgentChatMessage['historyReceipt'],
  nativeHistory?: NativeTurnHistory
): void {
  try {
    domain.appendMessages(
      conversationId,
      [{ ...buildAssistantMessage({ parts, usage, id, durationMs, contextUsage, ...(stop ?? {}) }),
        ...(agentTarget ? { agentTarget } : {}), ...(historyReceipt ? { historyReceipt } : {}) }],
      // 标题：助手回复不改标题（由这一轮的用户消息决定）
      undefined,
      // 会话级用量统计：没有 `usage`（中止的轮次）就不累计
      usage,
      nativeHistory
    )
  } catch (err) {
    console.error('[server] 助手回复落盘失败：', err)
    appLog.error('chat', '助手回复落盘失败', errorDetail(err))
  }
}

/**
 * 「一轮开始时的用户消息落盘 + 首轮自动标题」—— 本地一轮（`startTurn`）与容器型项目
 * （`container-projects/turn.ts`）**共用这一份**。两边各写一遍必然漂，而这里定下的正是
 * 「标题取什么」「统一历史如何落盘」这类会被反复调整的口径。
 *
 * 返回的 `conversationTitle` 是**广播用**的标题（首轮自动标题已算进去）：不能直接用
 * `conversation.title`（那是读会话时的快照），否则「新建会话的第一轮」推出去的通知
 * 标题永远是「新会话」。
 *
 * **发消息 = 取消归档**：归档的会话允许重新打开只读，用户一开口就说明它回到日常使用，
 * 这里直接清掉 `archivedAt`（与侧栏「取消归档」同一个 `setConversationArchived`，
 * 它刻意不动 `updatedAt`）。放在这一份里而不是 `appendMessages`：压缩等非用户动作
 * 调 `appendMessages` 时不该改动归档态。
 */
export function beginTurnUserMessage(
  input: ChatRequest,
  conversation: AgentConversation
): { userMessage: AgentChatMessage; title?: string; conversationTitle: string } {
  const text = input.text?.trim()
  const files = input.files ?? []
  const now = Date.now()
  const userMessage: AgentChatMessage = {
    // 插话收尾兜底会传入被广播过的那条消息 id（见 drainSteerInbox）：客户端按 id
    // 去重，起新一轮时不产生重复显示。普通轮缺省自生成。
    id: input.userMessageId ?? `u-${now}`,
    role: 'user',
    // 与本轮实际选用的目标一致，即使切模型的 PATCH 尚未完成。
    agentTarget: {
      backend: input.backend ?? conversation.backend ?? 'builtin',
      configId: input.configId ?? conversation.configId,
      modelId: input.modelId ?? conversation.modelId,
    },
    // files 在前、text 在后（附件展示在文本上方；客户端乐观消息用同一份 buildUserParts）
    parts: buildUserParts(text, files),
    createdAt: now
  }
  const title = initialConversationTitle(conversation, text, files.map((file) => file.name))
  // 归档会话被重新打开后发消息：用户已经在继续用它了，自动取消归档
  if (conversation.archivedAt) {
    try {
      domain.setConversationArchived(conversation.id, false)
    } catch {
      // 取消归档失败不影响对话
    }
  }
  domain.appendMessages(conversation.id, [userMessage], title)
  return { userMessage, ...(title ? { title } : {}), conversationTitle: title ?? conversation.title }
}

export type StartTurnResult =
  | { ok: true; run: ChatRun }
  | { ok: false; status: 400 | 404 | 409 | 500; message: string }

/**
 * 插话收尾兜底（spec §1.4/§1.5）：插话进了收件箱但没被任何边界消费（撞 maxSteps
 * 预算 / 收尾竞态）。成功收尾 → 循环 shift 交给 `startTurn` 起新一轮（它自己落
 * user 消息，这里**绝不预落盘**，防双重追加；`userMessageId` 传广播过的那条 id，
 * 客户端按 id 去重）。起不了新一轮（绑定悬空等）就把消息落成普通 user 消息收场，
 * 消息不能丢。仅成功收尾会走到这里（error / aborted 由收尾链内联处理）。
 *
 * 拉到模块级是因为**容器型项目也走这一份**（`container-projects/turn.ts` 的收尾链接它）：
 * 落在 `startTurn` 内部当闭包的话容器那侧就得抄一份，而这段正是「最容易漂」的地方
 * （附件回传 / id 去重 / 失败不自动跑）—— 两边共用一份才只有一个口径。
 */
export async function drainSteerInbox(
  run: ChatRun,
  conversation: AgentConversation,
  permissionMode: AiPermissionMode
): Promise<void> {
  while (run.steerInbox.length) {
    const next = run.steerInbox.shift()
    if (!next) break
    const text = next.parts
      .filter((p) => p.type === 'text')
      .map((p) => p.text)
      .join('\n')
      .trim()
    /**
     * ⚠️ 附件必须一起回传给 `startTurn`：兜底轮是**重新起一轮**（不是注入当前轮），
     * 只把 text 递过去的话，带附件的插话会在这里**悄悄丢图**（用户看不到任何报错，
     * 模型只是没收到图）。`userMessageId` 传的是被广播过的那条 id，客户端按 id 去重。
     */
    const files: UploadFileRef[] = next.parts.flatMap((p) =>
      p.type === 'file' ? [{ name: p.name, mediaType: p.mediaType, url: p.url }] : []
    )
    if (!text && files.length === 0) continue
    try {
      const started = await startTurn({
        conversationId: conversation.id,
        text,
        ...(files.length > 0 ? { files } : {}),
        ...(next.id ? { userMessageId: next.id } : {}),
        // 兜底轮沿用被打断那一轮的权限档（交互语境一致；无人看管的确认会等超时按拒绝）
        ...(permissionMode ? { permissionMode } : {})
      })
      if (!started.ok) {
        try {
          domain.appendMessages(conversation.id, [next])
        } catch (err) {
          console.error('[server] 插话兜底落盘失败：', err)
          appLog.error('chat', '插话兜底落盘失败', errorDetail(err))
        }
        break
      }
    } catch (err) {
      console.error('[server] 插话兜底起新一轮失败：', err)
      appLog.error('chat', '插话兜底起新一轮失败', errorDetail(err))
      break
    }
  }
}

/**
 * 启动一轮对话并立刻返回：run 已登记、runner 已在后台跑。
 * 调用方拿 `run` 想接到 SSE 上（聊天路由 → `pipeRun`），还是只想等它跑完
 * （队列 worker → `await run.done`），都行 —— 这正是抽成服务的原因。
 * 失败不抛：返回 `{ ok: false }` 让调用方决定回 400 还是记任务失败。
 */
/** 仅宿主内部使用，不进入 HTTP 请求契约。插件不能靠请求体绕过调度闸。 */
export interface TurnHostOptions {
  guard?: () => boolean
  plugins?: MountedPlugin[]
  onRun?: (run: ChatRun) => void
  /** 用户插话与待发送队列已获得优先调度权；不能仅等待 run.done 就抢起下一轮。 */
  onSettled?: () => void
}

export async function startTurn(input: ChatRequest, host: TurnHostOptions = {}): Promise<StartTurnResult> {
  const conversationId = input.conversationId
  if (conversationId && !reserveConversationRunStart(conversationId)) {
    return { ok: false, status: 409, message: '这个会话正在启动或回复中，请等待当前轮结束' }
  }
  try {
    if (host.guard && !host.guard()) return { ok: false, status: 409, message: '后台执行已暂停或失效' }
    return await startTurnReserved(input, host)
  } finally {
    if (conversationId) releaseConversationRunStart(conversationId)
  }
}

async function startTurnReserved(input: ChatRequest, host: TurnHostOptions): Promise<StartTurnResult> {
  const text = input.text?.trim()
  const files = input.files ?? []
  if (!input.conversationId || (!text && files.length === 0)) {
    return { ok: false, status: 400, message: '缺少 conversationId 或 text' }
  }
  if (input.permissionMode !== undefined && !isAiPermissionMode(input.permissionMode)) {
    return { ok: false, status: 400, message: 'permissionMode 非法' }
  }

  // 附件校验**前置到会话查找之前**：坏引用（类型 / 归属不过）第一时间拒绝，
  // 不给「会话不存在 / 后端没选」之类更早的报错机会盖掉它，也防任意 URL 注进历史
  // （判据与插话 steer 路由共用一份：upload 的 validateUploadFiles）
  const invalidFile = validateUploadFiles(files)
  if (invalidFile) return { ok: false, status: 400, message: invalidFile }

  let conversation = domain.getConversation(input.conversationId)
  if (!conversation) return { ok: false, status: 404, message: '会话不存在' }

  // 与选择器 PATCH 共用领域变更；请求携带目标用于「刚选完立即发送」的兼容兜底。
  if ((input.backend && input.backend !== conversation.backend) ||
      (input.configId && input.configId !== conversation.configId)) {
    try {
      conversation = domain.setConversationTarget(conversation.id, {
        backend: input.backend ?? conversation.backend, configId: input.configId,
        modelId: input.modelId ?? null,
      })
    } catch (error) {
      return { ok: false, status: 400, message: error instanceof Error ? error.message : String(error) }
    }
  }

  /**
   * 容器型项目：这一轮**不在宿主进程里跑**，宿主只当「帧的中继」（见
   * `container-projects/turn.ts`）。分派点刻意放在**用户消息落盘之前** —— 那边自己落
   * （同一份 `beginTurnUserMessage`），这边再落一遍就是重复追加一条用户消息。
   */
  if (domain.getWorkspace(conversation.workspaceId)?.container) return startContainerTurn(input)

  // 用户消息落盘：内置会话全量落；acp 会话的消息保存在 agent 侧（session/load 接回），
  // 本地只留会话元数据 —— 首轮顺手把自动标题补上（与容器型项目共用同一份口径）
  const { userMessage, title: autoTitle, conversationTitle } = beginTurnUserMessage(input, conversation)
  const isAcpConversation = conversation.backend === 'acp'

  /**
   * 这一轮助手消息的落盘 id：客户端给了就用它；**服务端主动开的轮次**（后台完成通知唤醒、
   * 队列泵）没有客户端递上来的 id，必须在这里现定一个，并同时交给 run 与落盘。
   *
   * 缺了它，接上这条 run 的端只能自建本地占位 id，收尾拉权威历史时两边对不上 ——
   * 长会话（append 增量合并）会把同一轮助手消息留成两条，刷新后才恢复正常。
   */
  const assistantMessageId = input.assistantMessageId ?? `a-${Date.now()}`

  const rejectTurn = (status: 400 | 404 | 409 | 500, message: string): StartTurnResult => {
    // 错误通过 HTTP 响应交给客户端弹 toast，不再落成 `⚠️ ` 助手消息：
    // 落盘会让它永久留在消息列表最下（用户消息已经落过盘，保持原样即可）。
    return { ok: false, status, message }
  }

  /**
   * 会话的工作区**必须真实存在**：会话创建时就绑死了归属（`POST /api/conversations`
   * 要求必须给 workspaceId），所以走到这里找不到就是脏数据
   * （项目被删、手改坏了数据文件）—— 明说 404，别静默降级成「没有目录的会话」。
   */
  const workspace = domain.getWorkspace(conversation.workspaceId)
  if (!workspace) return rejectTurn(404, '会话所属工作区不存在')

  /**
   * 远端工作区：Agent 的文件 / 命令工具经 SSH 走远端，引擎、会话、审批仍在本进程。
   * backend 本身不建连接（两个 service 懒建 + 池化），这里每轮现建一个即可。
   */
  const remoteWorkspace = isRemoteWorkspace(workspace)
  const workspaceBackend = remoteWorkspace && workspace.remote
    ? createRemoteBackend(workspace.remote.hostId, workspace.path)
    : undefined

  // 会话必须显式绑定后端（创建/选择时落库）—— 不存在任何「跟随工作区 / 跟随默认」的回退
  const backend = input.backend ?? conversation.backend
  if (!backend) {
    return rejectTurn(400, '会话还没有选择模型 / Agent，请在输入框上方选择后重新发送')
  }

  /**
   * 外部 Agent（ACP）在本进程起子进程，只能跑本地目录。远端工作区首期不支持 ACP
   * —— 直接说清，别让它们拿远端
   * POSIX 路径当本地 cwd 去执行。
   */
  if (remoteWorkspace) {
    if (backend === 'acp') {
      return rejectTurn(400, '远端工作区首期不支持外部 Agent（ACP），请改用内置模型')
    }
  }

  // 插件注册的模型：解析前刷新一次（指纹没变时只是几次 stat），否则插件加 / 改的配置
  // 要等重启或打开设置页才看得到。
  await refreshPluginModels()

  let modelConfig: AiModelConfig | undefined
  let acpAgent: AcpAgentConfig | undefined
  let acpToolProfile: string | undefined
  const requestedConfigId = input.configId ?? conversation.configId
  const requestedModelId = input.modelId ?? conversation.modelId
  /**
   * 思考强度：请求里带了的优先（避免刚点完 pill 立刻发送、PATCH 还没回来的竞态），
   * 否则用会话记住的那份。ACP 外部 agent 不读它（那边走 acpThoughtLevel）。
   */
  const reasoningEffort =
    input.reasoningEffort !== undefined
      ? normalizeReasoningEffort(input.reasoningEffort)
      : conversation.reasoningEffort
  if (!requestedConfigId) {
    return rejectTurn(
      400,
      backend === 'acp' ? '会话还没有绑定 ACP agent，请重新选择' : '会话还没有选择模型，请重新选择'
    )
  }
  try {
    // 严格解析：配置 / agent 悬空（被删了）直接报错让重新选，不做任何静默回退
    if (backend === 'acp') {
      // 外部 agent 要一个真实 cwd 才能起进程：`path` 为空的虚拟工作区明确拒绝
      if (!workspace.path) {
        return rejectTurn(400, '这个会话没有可用的项目目录，不能用外部 Agent（ACP 需要目录）')
      }
      acpAgent = domain.resolveAcpAgent(requestedConfigId)
      acpToolProfile = acpAgent.preset
    } else {
      if (!requestedModelId) return rejectTurn(400, '会话还没有选择模型，请重新选择')
      modelConfig = domain.resolveModelConfig(requestedConfigId, requestedModelId)
    }
  } catch (err) {
    const { message } = describeError(err)
    appLog.warn('agent', '解析会话的模型 / Agent 配置失败', errorDetail(err))
    return rejectTurn(400, message)
  }

  /**
   * 图片输入开关：关着的模型**在发送时明确拒绝**，不悄悄把图丢掉 ——
   * 附件仍留在历史里而模型看不见，用户会以为「它看了图但答错了」。
   *
   * 历史里已有的图片由 `toModelMessages` 过滤成一行说明（换过模型的老会话仍能继续跑），
   * 所以这里只拦「这一条新消息带的图片」。
   */
  if (modelConfig) {
    const target = resolveModelSettings(modelConfig.models, modelConfig.model)
    if (!target.imageInput && files.some((f) => f.mediaType?.startsWith('image/'))) {
      return rejectTurn(
        400,
        `模型「${modelConfig.name}」没有开启图片输入：请移除图片附件，或到 设置 →「模型」里打开「图片输入」`
      )
    }
  }

  /**
   * 首轮自动标题的后半段：`beginTurnUserMessage` 已把截断文本落盘（立刻有名字），
   * 这里再让模型润色一次。只在「这一轮刚写下占位标题」时排 —— 后续轮次 `autoTitle`
   * 为空。用哪档模型只认设置里的「标题生成模型」：没选就静默跳过，内置 / ACP 会话
   * 同一口径（由 `conversation-title.ts` 解析）。失败记后台任务和应用日志，不影响对话。
   */
  if (autoTitle) {
    scheduleConversationTitle({
      conversationId: conversation.id,
      placeholder: autoTitle,
      ...(text ? { userText: text } : {}),
      fileNames: files.map((file) => file.name)
    })
  }

  // `path` 空的虚拟工作区（「任务」）：技能目录在项目里，没有就跳过。
  //
  // 远端工作区首期不注入项目级技能（要经 SFTP 读，且项目工具的路径语义都按本地写死），
  // 模型只能靠远端文件本身。
  //
  // 项目规则（AGENTS.md）不在这里读：读取与注入全归内置插件 `context-injection`
  // （它拿 `ctx.workspace` 自己读盘，远端工作区由 `workspace.remote` 自然跳过）。
  const skills = !remoteWorkspace && workspace.path ? await serverSkillsForAgent(workspace.path) : []

  /**
   * 服务端权威的一份偏好（`CoreData.prefs`）：请求体给了就用请求体（会话级覆盖 / 旧客户端），
   * 没给就落到这里。关键是**定时任务**也走同一条 `startTurn`，而它没有任何渲染端可问 ——
   * 以前这些值只能吃 `runAgent` 的缺省，设置页填的数字对无人值守的任务完全不生效。
   */
  const prefs = agentPrefs()
  const permissionMode = resolvePermissionMode(input.permissionMode, prefs.permissionMode)
  const confirmTimeoutMs =
    typeof input.confirmTimeoutMs === 'number' && Number.isFinite(input.confirmTimeoutMs) && input.confirmTimeoutMs >= 0
      ? input.confirmTimeoutMs
      : prefs.confirmTimeoutMs
  // 模型请求自动重试次数（0 = 不限制）；非法值回落服务端偏好
  const maxRetries =
    typeof input.maxRetries === 'number' && Number.isFinite(input.maxRetries) && input.maxRetries >= 0
      ? Math.round(input.maxRetries)
      : prefs.maxRetries
  // 子智能体有独立的重试次数配置（不跟随主 Agent）；非法值回落服务端偏好
  const subagentMaxRetries =
    typeof input.subagentMaxRetries === 'number' &&
    Number.isFinite(input.subagentMaxRetries) &&
    input.subagentMaxRetries >= 0
      ? Math.round(input.subagentMaxRetries)
      : prefs.subagentMaxRetries
  // 同一批 tool-call 的并发上限（设置页里的偏好）；非法值回落服务端偏好
  const toolCallConcurrency =
    typeof input.toolCallConcurrency === 'number' && Number.isFinite(input.toolCallConcurrency)
      ? resolveToolCallConcurrency(input.toolCallConcurrency)
      : prefs.toolCallConcurrency
  // 一轮最多跑多少步（设置页里的偏好）；非法值回落服务端偏好
  const maxSteps =
    typeof input.maxSteps === 'number' && Number.isFinite(input.maxSteps)
      ? resolveMaxSteps(input.maxSteps)
      : prefs.maxSteps

  /**
   * 起始窗口按「这一轮真正选中的模型」解析；会话覆盖值只会调低模型上限。
   * 和权限档一样存到 run 上，让 `POST /api/chat/context-window` 能在轮中改活值。
   * ACP 没有 server 侧窗口（`modelConfig` 为空），留空即可。
   */
  const initialContextWindow = modelConfig
    ? resolveEffectiveContextWindow(
        modelConfig.models,
        modelConfig.model,
        input.contextWindow === undefined ? conversation.contextWindow : input.contextWindow ?? undefined,
        defaultContextWindowFromEnv()
      )
    : undefined

  // 异步准备期间可能发生停止 / 降权。必须在登记 run 前最后检查一次。
  if (host.guard && !host.guard()) return rejectTurn(409, '后台执行已暂停或失效')
  const run = createRun({
    conversationId: conversation.id,
    workspaceId: workspace.id,
    backend,
    userMessage,
    // 起始活权限档：`runAgent` 拿 `() => run.permissionMode` 现取，POST /api/chat/permission 改它
    permissionMode,
    contextWindow: initialContextWindow,
    ...(modelConfig
      ? {
          contextWindowMax: resolveContextWindow(
            modelConfig.models,
            modelConfig.model,
            defaultContextWindowFromEnv()
          )
        }
      : {}),
    ...(backend === 'acp' && acpAgent
      ? { acpTarget: { agentId: acpAgent.id, conversationId: conversation.id } }
      : {}),
    // 给 run 也记一份：接手这条 run 的端（刷新后 / 另一个标签页）从 ChatRunSummary 拿它建占位
    assistantMessageId
  })
  const requestId = run.requestId
  host.onRun?.(run)

  // 「这一轮开跑了」广播给所有连接（侧栏转圈 / 系统通知都靠它）；运行态的权威清单走
  // `activeRuns` 快照（对话结束时同样会 markDirty），两者互补，见 contracts 的 ServerEvent。
  markDirty(['activeRuns'])
  emitServerEvent({
    type: 'conversation:started',
    conversationId: conversation.id,
    requestId,
    title: conversationTitle,
    startedAt: run.startedAt
  })

  /**
   * 审批等待体(聊天 / 助手共用的工厂,见 `confirm-gate.ts`):confirm 帧、挂起、
   * 瞬时事件广播与「始终」记忆都在里面;这里只传入会话坐标与广播出口。
   * `approvedCommandsPath` 把「始终允许此命令」落进项目自己的
   * `.fizz/workspace.json`(虚拟工作区没有 path,不传 = 内存记忆、重启清零)。
   */
  const gate = createConfirmGate({
    run,
    ownerKey: conversation.id,
    title: conversationTitle,
    confirmTimeoutMs,
    workspace: { id: workspace.id, name: workspace.name },
    ...(workspace.path && !remoteWorkspace ? { approvedCommandsPath: workspace.path } : {}),
    broadcast: (event) => emitServerEvent(event)
  })
  const waitForConfirmReply = gate.waitForConfirmReply
  const requestConfirm = gate.requestConfirm
  run.requestConfirm = requestConfirm

  /**
   * ACP 的权限请求答复。
   *
   * - 会话档 `confirm`（缺省）：答复体带用户挑中的 optionId，原样回给 agent（弹确认卡）；
   * - 会话档 `allow`：仅自动答 `allow_once`，Agent 未提供时仍弹确认卡。
   *
   * ⚠️ `allow` **绝不能自动回 `allow_always`**：那会被 agent 自己**永久记住**，之后把会话
   * 切回「确认」也要不回询问了（实测踩过）。自动答复统一只允许本次，不读旧 agent 策略。
   * ⚠️ 拿不到想要的选项时**退回弹卡**，不替用户答一个更宽的 —— 宁可见到卡片，
   * 也别悄悄把「还会问我」这件事送掉。
   * ⚠️ 只在 agent 真的发问时生效：agent 自己配成 `deny` 时它根本不发这个请求。
   *
   * ⚠️ 每次都**现取会话当前的 `acpPermissionMode`**，不要读本轮开头捕获的 `conversation`
   * 快照：`AcpPermissionPill` 中途切档走的是 `PATCH /api/conversations/:id/target`，
   * 它同步更新 `domain` 里的会话，但不会改这个局部快照 —— 读快照会让中途切的档要等到
   * 下一轮才生效（用户在本轮里切了「完全放行」，后面的权限请求却照样弹卡）。
   * 现取之后：切档只影响**之后到达**的权限请求；已经挂起在等答复的那一张仍按旧路径
   * 等用户处理（不会自动替用户结算）。
   */
  const requestPermission = (req: AgentConfirmInput) => {
    const acpMode = domain.getConversation(conversation.id)?.acpPermissionMode
    const picked = pickAcpAutoPermissionOption(acpMode, req.options)
    if (picked) return Promise.resolve({ approved: true, optionId: picked.optionId })
    return waitForConfirmReply(req)
  }

  /**
   * 提问（`ask`）的推帧 / 挂起 / 答复：聊天与容器型项目共用同一个工厂
   * （见 `followup-gate.ts`），这里只传入会话坐标与广播出口。
   */
  const followupGate = createFollowupGate({
    run,
    conversationId: conversation.id,
    title: conversationTitle
  })
  const requestFollowup = followupGate.requestFollowup

  /**
   * ACP agent 的结构化追问（elicitation）—— 复用与 `ask` 相同的表单卡与答复通道，
   * 只在服务端把 ACP 的 form schema / 答复做双向映射（见 `acp-elicitation-gate`）。
   */
  const elicitationGate = createElicitationGate({
    run,
    conversationId: conversation.id,
    title: conversationTitle
  })

  const assistantParts: AgentChatMessage['parts'] = []
  let turnUsage: TurnUsage | undefined
  let turnHandoff: AgentChatMessage['handoff']
  let nativeHistory: NativeTurnHistory | undefined
  let historyReceipt: AgentChatMessage['historyReceipt']
  let turnContextUsage: AcpContextUsage | undefined
  /**
   * 这一轮的耗时（finish 帧的 `durationMs`）。收尾时挂到助手消息上，折叠条抬头才报得出
   * 「已工作 N 秒」（见 `AgentChatMessage.durationMs`）。
   *
   * 两个来源：
   * - **ACP**：它没有 token 用量，每轮都只能给这个数；
   * - **内置**：只在**没有 `usage`** 时给 —— 中止 / 出错的那一轮常常一个 usage chunk 都
   *   没收到（用户点停止时模型可能正卡在思考或工具执行里），正常完成则有
   *   `usage.durationMs`，不该重复。
   */
  let turnDurationMs: number | undefined
  /**
   * 这一轮**被预算截断**了（撞上 `maxSteps`）。从 finish 帧取，收尾时落进助手消息
   * （`AgentChatMessage.stopReason`），界面据此在消息底部补一行「已用满 N 步」。
   */
  let turnStop: AgentStopInfo | undefined
  /**
   * 运行中插话的注入记录：`index` = user-injected 事件到达时 assistantParts 的长度
   * （= 该条插话之前已产出的部分），`message` = 那条 user 消息（含 id）。
   * 收尾时按这些边界把 assistantParts 切成多段，与插话交错落盘（真实时序）。
   */
  const steerBoundaries: { index: number; message: AgentChatMessage }[] = []
  /** 收尾事件的 `error` 字段：`.then` 里是 runner 自报的错误，`.catch` 里是抛出来的 */
  let runError: string | undefined
  /** 本轮助手消息是否已落盘：后台子智能体可能活过这一轮，收场时要改写已落盘的消息 */
  let assistantPersisted = false

  /**
   * 轮次已收场后到达的后台子智能体终态：SSE 已关闭且追加消息不会再进历史，
   * 只能直接改写已落盘的派活卡，再广播事件让在线客户端同步。
   */
  const onLateSubagentSettled = (event: Extract<AgentStreamEvent, { type: 'subagent-end' }>): void => {
    if (event.status === 'background') return
    const endedAt = Date.now()
    const settled = domain.settleSubagentDelegation(conversation.id, event.toolCallId, {
      status: event.status,
      ...(event.result !== undefined ? { result: event.result } : {}),
      ...(event.taskId ? { taskId: event.taskId } : {}),
      endedAt
    })
    if (!settled) return
    emitServerEvent({
      type: 'conversation:subagent-settled',
      conversationId: conversation.id,
      toolCallId: event.toolCallId,
      status: event.status,
      ...(event.result !== undefined ? { result: event.result } : {}),
      ...(event.taskId ? { taskId: event.taskId } : {}),
      ...(event.durationMs !== undefined ? { durationMs: event.durationMs } : {}),
      endedAt
    })
  }

  /**
   * 轮次已落盘后仍在跑的后台子智能体：过程事件立刻广播给在线客户端（子智能体页面
   * 实时追加），同时攒批写回已落盘的派活卡。
   *
   * 批写不能省：文本增量一秒几十帧，每帧 commitConversation 都会整份重写会话文件；
   * 攒到 `LATE_SUBAGENT_FLUSH_MS` 一次只写一次，收场（`subagent-end`）前强制 flush，
   * 刷新后过程与结论都不缺。
   */
  const LATE_SUBAGENT_FLUSH_MS = 200
  let lateSubagentPending: Array<{ toolCallId: string; event: DelegationStreamEvent }> = []
  let lateSubagentFlushTimer: ReturnType<typeof setTimeout> | undefined
  const flushLateSubagentEvents = (): void => {
    if (lateSubagentFlushTimer) {
      clearTimeout(lateSubagentFlushTimer)
      lateSubagentFlushTimer = undefined
    }
    if (lateSubagentPending.length === 0) return
    const batch = lateSubagentPending
    lateSubagentPending = []
    try {
      domain.applySubagentEvents(conversation.id, batch)
    } catch (err) {
      console.error('[server] 后台子智能体过程落盘失败：', err)
      appLog.error('chat', '后台子智能体过程落盘失败', errorDetail(err))
    }
  }
  const onLateSubagentEvent = (event: Extract<AgentStreamEvent, { type: 'subagent-event' }>): void => {
    emitServerEvent({
      type: 'conversation:subagent-event',
      conversationId: conversation.id,
      toolCallId: event.toolCallId,
      event: event.event
    })
    lateSubagentPending.push({ toolCallId: event.toolCallId, event: event.event })
    if (!lateSubagentFlushTimer) {
      lateSubagentFlushTimer = setTimeout(flushLateSubagentEvents, LATE_SUBAGENT_FLUSH_MS)
      ;(lateSubagentFlushTimer as { unref?: () => void }).unref?.()
    }
  }

  const onEvent = (rawEvent: AgentStreamEvent): void => {
    if (assistantPersisted) {
      if (rawEvent.type === 'subagent-end') {
        flushLateSubagentEvents()
        onLateSubagentSettled(rawEvent)
      } else if (rawEvent.type === 'subagent-event') {
        onLateSubagentEvent(rawEvent)
      }
      return
    }
    // 让持久化消息携带明确的工具展示来源：ACP 按 agent config id 选择专属适配器，
    // 旧消息没有该字段时仍由前端按 ACP metadata 做兼容推断。
    const event = (rawEvent.type === 'tool-call' || rawEvent.type === 'tool-call-delta') && !rawEvent.toolAdapterId
      ? {
          ...rawEvent,
          toolAdapterId: isAcpConversation
            ? `acp:${acpAgent?.id ?? conversation.configId ?? 'unknown'}`
            : 'builtin',
          ...(isAcpConversation && acpToolProfile
            ? { toolAdapterProfile: acpToolProfile }
            : {})
        }
      : rawEvent
    if (
      event.type === 'context-usage' &&
      (!Number.isFinite(event.used) || !Number.isFinite(event.size) || event.used <= 0 || event.size <= 0)
    ) {
      return
    }
    if (event.type === 'context-usage' && isAcpConversation) {
      // ACP 上报的上下文占用：一并写进会话配置，刷新页面后圆环还能显示。
      // 值没变时 `setAcpContextUsage` 内部直接返回（不写盘、不标脏）；也刻意不动 updatedAt。
      domain.setAcpContextUsage(conversation.id, { used: event.used, size: event.size })
    }
    if (event.type === 'context-usage') {
      // 内置 Agent 的 base 是手动压缩完整预算校验所需的数据；随助手消息落盘，
      // 否则下一次手动压缩无法复用固定提示词 / 工具 schema 开销。
      turnContextUsage = {
        used: event.used,
        size: event.size,
        ...(event.base !== undefined ? { base: event.base } : {})
      }
    }
    if (event.type === 'user-injected') {
      // 先记边界再 fold：fold 对这个类型是 no-op（agent-parts 的 if/else 链自然穿透），
      // 但边界必须取「这条插话之前」的 parts 长度。
      steerBoundaries.push({ index: assistantParts.length, message: event.message })
    }
    if (event.type === 'finish') {
      // 两个来源互斥：有 `usage` 时耗时在它里面（内置后端正常跑完），没有时才是单独的
      // `durationMs`（ACP 全程如此；内置被中止 / 出错时也常常一个 usage chunk 都没收到）
      if (event.usage) turnUsage = event.usage
      turnHandoff = event.handoff
      historyReceipt = event.historyReceipt
      if (event.durationMs != null) turnDurationMs = event.durationMs
      // 撞步数上限：**不是错误**（finishReason 仍是 done），只是多了这一位
      if (event.stopReason) {
        turnStop = { stopReason: event.stopReason, steps: event.steps ?? 0, ...(event.loop ? { loop: event.loop } : {}) }
      }
    }
    // 内容折叠（聊天 / 助手共用，见 agent-parts.ts）：tool-call-delta 不落盘；
    // Pi retry 回滚到真实请求检查点，ACP 无检查点时按原工具边界回滚。
    // 帧本身照旧下发(前端要的就是它)。
    foldEventIntoParts(assistantParts, event)
    emit(run, { type: 'event', requestId, event })
  }

  const runPiTurn = async (): Promise<RunAgentResult> => {
    /**
     * 这一轮额外挂的能力，全部走**插件**通道（`RunAgentOptions.plugins`）。
     *
     * 与从前的差别只在**形式上**：以前是手工 `Object.assign(extraTools, …)` 拼一个大对象，
     * 现在是「一项能力 = 一个插件」，由 `runAgent` 的装配管线依序挂进工具注册表。
     * 挂载顺序：MCP → 提问 → 浏览器。
     * 走插件通道的好处是后续可以按插件粒度做覆盖 / 卸载 / 冲突体检（见 @fizz/plugin）。
     */
    const plugins: MountedPlugin[] = [...(host.plugins ?? [])]
    /**
     * 浏览器偏好：**按会话**（输入框上方工具条那颗「浏览器」开关，落在会话自己身上）。
     * 总开关关掉时**既不挂 browser_* 工具，也不追加系统提示词里那段浏览器说明**。
     *
     * 与外部 playwright-mcp 的同名冲突由下面的「让位」逻辑自动处理（MCP 有同名工具时
     * 内置对应的 browser_* 直接不挂），不需要用户手动二选一。
     */
    // 会话没单独设过 → 用常量默认（关 + bundled）。已经没有「全局默认」那一层了：
    // 浏览器是「用到才开」的能力，没有「新会话默认开」这个东西。
    const browserSettings = conversation.browserSettings ?? DEFAULT_BROWSER_SETTINGS
    /**
     * 内置浏览器工具集：由最新 `@playwright/mcp` 经 CDP 驱动内置浏览器动态提供
     * （拉不起来时回退手写工具集）。构建本身不启动浏览器（`ensureSession` 在 execute 里才拉），
     * 但要起一个 `npx @playwright/mcp@latest` 子进程 listTools，所以放在外部 MCP 之后：
     * 外部 playwright-mcp 已接管浏览器时直接跳过多余的子进程。
     *
     * ⚠️ 运行时**没装**（headless shell 没下载）时也在这里就不挂：开关点开了也白点 ——
     * 引擎的 `ensureChromiumReady` 会在 execute 里静默触发 150MB 下载，而界面上没有任何
     * 进度，看起来就是「一轮对话卡住不动」。升级上来的老会话里 `enabled: true` 是常态，
     * 因此这条判断不是多余的。装 / 卸在「设置 → 浏览器」，装好后下一轮自然挂上
     * （这里每次装配都现读状态，不用重启）。
     */
    const browserEnabled =
      !remoteWorkspace && browserSettings.enabled && browserRuntimeInfo().installed
    const browserImageInput = modelConfig
      ? resolveModelSettings(modelConfig.models, modelConfig.model).imageInput !== false
      : true
    const browserTools: Record<string, unknown> = {}
    let externalBrowserTools: string[] = []

    // 只接**这个会话选中**的 MCP server（未选 = 一个都不接，MCP 工具缺席是预期行为，不是故障）。
    // 选了但已被删掉的 id 在 setConversationTarget 时就剔过了，这里再按现存配置过一遍，
    // 避免「设置里刚删掉、本轮仍在跑」的窗口期把已消失的配置也去连。
    const allServers = domain.listMcpServers()
    const chosen = new Set(conversation.mcpServerIds ?? [])
    const selectedServers = chosen.size
      ? allServers.filter((s) => chosen.has(s.id))
      : []
    if (selectedServers.length) {
      try {
        const { tools, errors: mcpErrors } = await buildMcpToolset(selectedServers, {
          authProvider: (config) => mcpOAuthProviderFor(config)
        })
        if (mcpErrors.length) {
          console.warn(`[server] MCP 连接失败（继续跑本地工具）：\n${mcpErrors.join('\n')}`)
          appLog.warn('mcp', 'MCP 连接失败（继续跑本地工具）', mcpErrors.join('\n'))
        }
        /**
         * 撞名让位：外部 MCP（playwright-mcp）的浏览器工具名与内置这套（同样来自
         * Playwright MCP）一致，而工具注册表对「同名并列最高 priority」直接抛错（见
         * @fizz/plugin 的 ToolsService）。只要外部 MCP 带了浏览器工具，内置**整组让位** ——
         * 否则会出现「部分 browser_* 指向外部浏览器、其余指向内置浏览器」的混合状态。
         */
        externalBrowserTools = Object.keys(tools).filter((name) =>
          /^(?:.*__)?browser_/.test(name)
        )
        if (externalBrowserTools.length) {
          const message =
            `[server] 外部 MCP 提供了 ${externalBrowserTools.length} 个浏览器工具，` +
            `内置浏览器工具组整组让位（浏览器能力由外部 MCP 接管）：` +
            `${externalBrowserTools.slice(0, 8).join(', ')}${externalBrowserTools.length > 8 ? ' …' : ''}`
          console.warn(message)
          appLog.warn('mcp', message.replace(/^\[server\]\s*/, ''))
        }
        // MCP 工具来自外部 server，按「插件」来源登记（不被当作内置能力）
        plugins.push({
          plugin: rawToolsPlugin('server:mcp', tools, { origin: 'plugin', source: 'mcp' })
        })
      } catch (err) {
        console.warn('[server] MCP 工具集构建失败（继续跑本地工具）：', err)
        appLog.warn('mcp', 'MCP 工具集构建失败（继续跑本地工具）', errorDetail(err))
      }
    }
    if (browserEnabled && externalBrowserTools.length === 0) {
      const built = await buildBrowserToolSet({
        channel: resolveBrowserChannel,
        conversationId: conversation.id,
        workspacePath: workspace.path,
        imageInput: browserImageInput
      })
      Object.assign(browserTools, built.tools)
      if (built.errors.length) {
        console.warn(
          `[server] 内置浏览器的 Playwright MCP 不可用（已回退内置浏览器工具）：\n${built.errors.join('\n')}`
        )
        appLog.warn(
          'browser',
          '内置浏览器的 Playwright MCP 不可用（已回退内置浏览器工具）',
          built.errors.join('\n')
        )
      }
    }
    plugins.push({
      plugin: rawToolsPlugin('server:images', imageTools({
        conversationId: conversation.id,
        browser: Object.keys(browserTools).length > 0,
        backend: workspaceBackend ?? (workspace.path && !remoteWorkspace ? createLocalBackend(workspace.path) : undefined),
        deliver: onEvent
      }), { origin: 'builtin', source: 'server:images' })
    })
    plugins.push({
      plugin: rawToolsPlugin(
        'server:ask-followup',
        buildAskFollowupTool(
          // `interrupted` 一起传：工具靠它区分「用户点了跳过」与「这一轮被中止」
          { ask: requestFollowup, interrupted: followupGate.interrupted },
          requestId
        ),
        { origin: 'builtin', source: 'server:ask-followup' }
      )
    })
    /**
     * 多智能体编排工具（worker_start / worker_wait / worker_send / worker_stop ...）：
     * 让内置协调者把任务派给终端里的 CLI agent worker。远端 / 容器型工作区没有本地终端
     * 可挂，跳过这组工具。
     */
    let orchestrationHint: string | undefined
    if (!remoteWorkspace && conversation.collaborationEnabled === true) {
      orchestrationHint = ORCHESTRATION_HINT
      plugins.push({
        plugin: rawToolsPlugin(
          'server:orchestration-workers',
          buildOrchestrationTools(
            createOrchestrationToolCallbacks({
              conversationId: conversation.id,
              workspaceId: workspace.id,
              getPermissionMode: () => run.permissionMode,
              requestConfirm
            })
          ),
          { origin: 'builtin', source: 'server:orchestration-workers' }
        )
      })
    }
    /**
     * 浏览器工具：一个会话一份浏览器（sessionId = `agent-browser:<conversationId>`），
     * 与渲染端面板共用同一份会话，Agent 操作浏览器时面板能实时看到画面。
     * 按本轮 conversationId 构建（闭包捕获），这样工具内部能推导出正确的 sessionId。
     *
     * 关掉总开关、或工具全被外部 MCP 顶掉时**整条不挂**：工具、提示词说明、以及
     * `runAgent` 的 `browser` 标记三处一起撤（漏一处就会出现「提示词说有浏览器工具、
     * 实际一个都没有」）。
     */
    const browserToolNames = Object.keys(browserTools)
    if (browserToolNames.length > 0) {
      plugins.push({
        plugin: rawToolsPlugin('server:browser', browserTools, {
          origin: 'builtin',
          source: 'server:browser'
        })
      })
    }
    /**
     * 磁盘上的插件：**内置**（随产品分发）与**用户级**（`~/.fizz/plugins`）。
     * 插件运行时全局只有一份（`plugin-runtime.ts`），每轮只把它的工具 / 提示词 /
     * 装饰器 / 钩子投影进本轮 turn context，不再每轮 fork 隔离进程。
     * 加载失败的插件只记一行日志，绝不因为一个坏插件拖垮整轮对话。
     */
    // 远端只加载 manifest.supportsRemote 的插件，其余插件跳过。
    try {
      const descriptors = await discoverChatPlugins({ remote: !!remoteWorkspace })
      for (const descriptor of descriptors) {
        try {
          const runtime = await getPluginRuntime(descriptor)
          const contribution = pluginRuntimeContribution(runtime)
          if (contribution) plugins.push({ plugin: contribution })
        } catch (err) {
          console.warn(`[server] 插件加载失败（已跳过）：${descriptor.id}`, err)
          appLog.warn('plugin', `插件加载失败（已跳过）：${descriptor.id}`, errorDetail(err))
        }
      }
    } catch (err) {
      console.warn('[server] 插件发现失败（继续跑内置能力）：', err)
      appLog.warn('plugin', '插件发现失败（继续跑内置能力）', errorDetail(err))
    }

    /**
     * 子智能体偏好：启停 + 可选专用模型。
     *
     * 模型配置被删 / 模型被移除时**退回父模型**（不能因为一个可选偏好让整轮打不开）；
     * `resolveModelConfig` 自带人话错误，这里只接住并记日志，不往用户界面抛。
     */
    const subagentSettings = domain.getSubagentSettings()
    let subagentModel: AiModelConfig | undefined
    if (
      backend === 'builtin' &&
      subagentSettings.enabled.length > 0 &&
      subagentSettings.modelConfigId &&
      subagentSettings.modelId
    ) {
      try {
        subagentModel = domain.resolveModelConfig(
          subagentSettings.modelConfigId,
          subagentSettings.modelId
        )
      } catch (err) {
        console.warn('[subagent] 子智能体模型不可用，沿用父会话模型：', err)
        appLog.warn('agent', '子智能体模型不可用，沿用父会话模型', errorDetail(err))
      }
    }

    /**
     * 用户自建的子智能体：定义随设置落盘，这里只做两件事 —— 决定要不要下传、
     * 把它们各自的专用模型解析成完整配置（解析失败退回全局 → 父模型，同上一个模型的降级口径）。
     */
    const subagentDefinitions = backend === 'builtin' ? (subagentSettings.definitions ?? []) : []
    /** 每个子智能体各自的模型：先并自定义定义里的，再并内置那份（同一个 id 上后者优先） */
    const subagentPerIdModels: Record<string, AiModelConfig> = {}
    for (const def of subagentDefinitions) {
      if (!def.modelConfigId || !def.modelId) continue
      try {
        subagentPerIdModels[def.id] = domain.resolveModelConfig(def.modelConfigId, def.modelId)
      } catch (err) {
        console.warn(`[subagent] 子智能体「${def.name}」的模型不可用，沿用父会话模型：`, err)
        appLog.warn(
          'agent',
          `子智能体「${def.name}」的模型不可用，沿用父会话模型`,
          errorDetail(err)
        )
      }
    }
    for (const [id, ref] of Object.entries(subagentSettings.models ?? {})) {
      // 归一化已经保证成对非空；这里再挡一次，免得手改的数据文件让整轮对话起不来
      if (!ref?.modelConfigId || !ref.modelId) continue
      try {
        subagentPerIdModels[id] = domain.resolveModelConfig(ref.modelConfigId, ref.modelId)
      } catch (err) {
        // 解析失败**不动**已有那份：降级链（全局 → 父模型）比「悄悄换个网关」可预测
        console.warn(`[subagent] 子智能体「${id}」的模型不可用，沿用兜底模型：`, err)
        appLog.warn('agent', `子智能体「${id}」的模型不可用，沿用兜底模型`, errorDetail(err))
      }
    }

    /**
     * 读图子智能体的图片来源：本轮用户消息里的图片附件 + 读字节的回调。
     *
     * 只在这一轮真的带了图片时注入。父模型虽然能看到图片本身，但 `ImagePart` 不带文件名 ——
     * 「看看刚才那张图」要派得出去，靠的是引擎那边「不传 images 就取全部附件」的默认值。
     */
    const turnImages = files
      .filter((f) => f.mediaType?.startsWith('image/'))
      .map((f) => ({ name: f.name, url: f.url, mediaType: f.mediaType }))

    return runAgent({
      piExtensionDir: serverPiExtensionDir(),
      assistantMessageId,
      onNativeHistory: state => { nativeHistory = state },
      hasPendingSteer: () => run.steerInbox.length > 0,
      loopGuard: prefs.loopGuard,
      traceTarget: { conversationId: conversation.id, requestId, workspaceId: workspace.id, backend: 'builtin' },
      scope: { kind: 'workspace', workspace },
      // 远端工作区的文件 / 命令走 SSH；不传 = 本地（行为与改造前一致）
      ...(workspaceBackend ? { workspaceBackend } : {}),
      ...(input.maxOutputTokens !== undefined ? { maxOutputTokens: input.maxOutputTokens } : {}),
      history: historyForTurn(conversation, userMessage),
      evidenceHistory: conversation.messages,
      historyMcp: domain.getHistoryMcp().builtin,
      model: modelConfig!,
      skills,
      permissionMode,
      // 命令沙箱：显式开启时 run_command 才经平台沙箱执行（默认 off，见 CommandSandboxMode）
      sandboxMode: prefs.sandboxMode,
      // run_command 使用的 shell（设置 → AI → 通用；只作用于本地工作区）
      commandShell: prefs.commandShell,
      ...(backend === 'builtin' && reasoningEffort ? { reasoningEffort } : {}),
      // 运行中活取权限档：用户在整轮中途切档时闸门立刻按新档裁决（改档端点改的就是 run 上这个字段）
      getPermissionMode: () => {
        // 无人值守不能在降到 confirm 后挂住等待审批。普通聊天仍保持原有动态权限语义。
        if (host.guard && run.permissionMode !== 'full') abortRun(run)
        return run.permissionMode
      },
      requestConfirm,
      // 所有附件统一读取字节，由模型 SDK 编码为 base64 内联发送。
      resolveAttachment: createAttachmentResolver(),
      // 单条命令停止表（POST /api/chat/command/stop 命中它；run 级，收尾时清空）
      commandStops: run.commandStops,
      // 单条命令 / 子智能体转后台控制表（POST /api/chat/command/detach 命中它）
      ...(remoteWorkspace ? {} : { commandDetaches: run.commandDetaches }),
      /**
       * 后台命令（`run_command` 的 `runInBackground`）：登记成一条**属于本会话**的
       * 后台任务，进程归登记表持有 —— 本轮的 abort 与超时都打不到它，这正是「dev server
       * 活过这一轮」的实现方式。
       *
       * 进程用 `spawnBackgroundShell` 起（与前台共用同一份 shell 判定，别在服务端抄第二份），
       * 输出按行写进任务日志：用户在输入框上方那一行展开，看到的就是这条进程的真实输出。
       *
       * 远端工作区不传：后台进程表在本机，远端命令没有对应的进程表（工具侧也会按
       * `backend.kind === 'remote'` 明确回绝）。
       */
      ...(remoteWorkspace
        ? {}
        : {
            onAdoptCommand: async (req) =>
              adoptAgentCommand(conversation.id, req, prefs.backgroundHardTimeoutMs),
            taskBridge: createAgentTaskBridge(conversation.id),
            onBackgroundCommand: async ({ command, cwd, title, sandboxMode, toolCallId }) => {
              // 工具会带上本次实际档位（含提权结果）；没带就退回设置里的开关。
              // 远端工作区也返回策略：包装由远端后端在远端主机上做（P4）。
              const backgroundSandbox = sandboxMode !== undefined
                ? sandboxPolicyForMode(sandboxMode, workspace.path)
                : resolveCommandSandbox(prefs.sandboxMode, { root: workspace.path })
              const handle = startBackgroundTask({
                // 与子智能体一致：有 toolCallId 就用它当后台任务 id
                ...(toolCallId?.trim() ? { id: toolCallId.trim() } : {}),
                sessionId: conversation.id,
                kind: 'agent-command',
                title,
                detail: cwd,
                run: async (signal, log) => {
                  log(`$ ${command}`)
                  // 块边界不等于行边界：两条流各留一个「半行」缓冲，收场时把剩下的吐出来
                  const pending: Record<'stdout' | 'stderr', string> = { stdout: '', stderr: '' }
                  const write = (stream: 'stdout' | 'stderr', chunk: string): void => {
                    const parts = (pending[stream] + chunk).split('\n')
                    pending[stream] = parts.pop() ?? ''
                    for (const line of parts) log(line)
                  }
                  const shell = await spawnBackgroundShell(command, cwd, {
                    signal,
                    onOutput: (stream, chunk) => write(stream, chunk),
                    shell: prefs.commandShell,
                    ...(backgroundSandbox ? { sandbox: backgroundSandbox } : {})
                  })
                  const exit = await shell.done
                  for (const stream of ['stdout', 'stderr'] as const) {
                    if (pending[stream].trim()) log(pending[stream])
                  }
                  // 三种收场都要让登记表知道为什么结束（它据此判 done / failed / canceled）
                  if (exit.error) throw new Error(`启动失败：${exit.error}`)
                  if (exit.runnerFailed) throw new Error(`沙箱启动失败：${exit.runnerFailed}`)
                  if (exit.killed) throw new Error('已停止')
                  if (exit.denied) throw new Error('命令被沙箱拒绝（workspace-write 只允许写工作区）')
                  if (exit.code !== 0) throw new Error(`退出码 ${exit.code}`)
                }
              })
              return { id: handle.id }
            }
          }),
      /**
       * 工作区 Agent profile：标准装配（文件 / 命令 / web_fetch + 工作区提示词），
       * 这一轮额外挂的插件（客户端 / MCP / 浏览器 / 磁盘插件）随 profile 一起装配。
       * 能力由这里显式声明：
       * - `browser`：内置 browser_* 真的挂上了才追加提示词里的浏览器说明
       *   （会话开关关掉、或工具全被外部 MCP 顶掉时都是 false）；
       * - `subagents`：只在内置后端声明（用户在设置里打开的 id 为空时不会生成派活工具）。
       *   ACP 走上面的 `runAcpAgent`，外部 agent 自己管编排。
       */
      assemble: (deps) =>
        buildCodingAssembly(deps, {
          plugins,
          browser: browserToolNames.length > 0,
          ...(orchestrationHint
            ? { extraPrompt: orchestrationHint, promptMode: 'collaboration' as const }
            : {}),
          ...(backend === 'builtin' && subagentSettings.enabled.length > 0
            ? {
                subagents: {
                  ids: subagentSettings.enabled,
                  ...(subagentDefinitions.length > 0 ? { defs: subagentDefinitions } : {}),
                  ...(subagentSettings.overrides
                    ? { overrides: subagentSettings.overrides }
                    : {}),
                  ...(Object.keys(subagentPerIdModels).length > 0
                    ? { perIdModels: subagentPerIdModels }
                    : {}),
                  ...(subagentModel ? { model: subagentModel } : {}),
                  ...(subagentSettings.maxSteps ? { maxSteps: subagentSettings.maxSteps } : {}),
                  maxRetries: subagentMaxRetries,
                  ...(turnImages.length > 0
                    ? { images: { attachments: turnImages, read: readAttachmentBytes } }
                    : {})
                }
              }
            : {})
        }),
      /**
       * 活窗口：用户在轮中调模型面板的上下文滑块时，`POST /api/chat/context-window`
       * 改的是 `run.contextWindow`；agent 的每个步骤边界现取，下一个边界就按新窗口判断压缩。
       * 没在跑的轮次由下一轮开跑时的 `initialContextWindow` 自然带上新值。
       */
      getContextWindow: () => run.contextWindow ?? defaultContextWindowFromEnv(),
      ...(maxRetries !== undefined ? { maxRetries } : {}),
      ...(toolCallConcurrency !== undefined ? { toolCallConcurrency } : {}),
      ...(maxSteps !== undefined ? { maxSteps } : {}),
      subagentIdleTimeoutMs: prefs.subagentIdleTimeoutMs,
      compactionMaxOutputTokens: prefs.compactionMaxOutputTokens,
      signal: run.controller.signal,
      onEvent,
      // 运行中插话：每个工具步骤边界从 run 的收件箱消费一条（agent 侧注入并强制续跑）。
      // 用户插话优先；没有用户插话时把本会话待投递的后台完成通知（worker 等）也注入当前轮，
      // 避免多个 worker 先后完成时主 Agent 在两次 worker_wait 之间的盲区里漏掉后完成的结果。
      pollSteer: async () =>
        run.steerInbox.shift() ?? takePendingNoticeMessageForSteer(conversation.id)
    })
  }

  /**
   * ACP 的附件：`session/prompt` 收的是 `ContentBlock[]`，图片只能**内联 base64**
   * （agent 是同机子进程，协议里没有「给我个 URL」这条路，`resource_link` 又要 agent 支持
   * `embeddedContext`）。所以在这里就把字节读出来 —— 读的动作在 `acpPromptAttachments`。
   *
   * 能力闸：agent 明说 `promptCapabilities.image === false` 就当场拒。放它到协议层再报
   * 一个 JSON-RPC invalid params，用户只会看到一句听不懂的话，也不知道是自己带了图。
   * `undefined`（还没连过 / 老版本不广告）放行 —— 首次使用按「能发就发」处理。
   */
  let acpTurnAttachments: Awaited<ReturnType<typeof acpPromptAttachments>> | undefined
  if (backend === 'acp' && acpAgent && files.length > 0) {
    if (
      getAcpImageSupport(acpAgent.id) === false &&
      files.some((file) => file.mediaType.startsWith('image/'))
    ) {
      return rejectTurn(
        400,
        `「${acpAgent.name}」不支持图片输入，请改用文字描述，或把文件放进工作区让我用工具读`,
      )
    }
    acpTurnAttachments = await acpPromptAttachments(files)
  }

  const historySettings = domain.getHistoryMcp()
  // 记录「这个会话用过哪个外部 ACP agent」，侧栏右下角层叠图标直接读它，不扫消息历史。
  if (backend === 'acp' && acpAgent) domain.recordAcpAgentUsed(conversation.id, acpAgent.id)
  let acpDeliveryConfirmed = false
  const runner: Promise<RunAgentResult> =
    backend === 'acp' && acpAgent
      ? runAcpAgent({
          workspace,
          history: acpHistory([...conversation.messages, userMessage]),
          ...(conversation.unifiedTimeline ? { handoff: {
            ...conversation.acpBindings?.find((binding) => binding.agentId === acpAgent.id),
            // 仅授权本轮之前的快照。编辑、回滚、删除、切换或停用后立即拒绝旧引用。
            historyScope: !historySettings.acp ? 'disabled' : historySettings.incrementalOnly ? 'incremental' : 'prior',
            historyEvidence: (sessionId: string, start: number) => {
              const settings = domain.getHistoryMcp()
              if (!settings.acp || (settings.incrementalOnly && !historySettings.incrementalOnly)) return
              const prior = readableAcpHistory(domain.getConversation(conversation.id), conversation, userMessage, acpAgent.id, sessionId)
              if (prior) return externalHistoryEvidence(prior.slice(start))
            },
            beforeDelivery: async (sessionId: string) => {
              domain.updateAcpBinding(conversation.id, acpAgent.id, { sessionId, pending: true })
              await store.flushConversation(conversation.id)
            },
            onDelivered: (sessionId: string, coveredThrough?: string) => {
              acpDeliveryConfirmed = true
              domain.updateAcpBinding(conversation.id, acpAgent.id, { sessionId, coveredThrough, pending: false })
            },
          } } : {}),
          agent: acpAgent,
          mcpServers: acpMcpServers(domain.listMcpServers(), conversation.mcpServerIds),
          browserEnabled: (conversation.browserSettings ?? DEFAULT_BROWSER_SETTINGS).enabled,
          collaborationEnabled: conversation.collaborationEnabled === true,
          conversationId: conversation.id,
          requestId,
          confirmTimeoutMs,
          ...(requestedModelId ? { modelId: requestedModelId } : {}),
          // 本轮显式选择优先，未动的选项保留目标 Agent 自己的会话值。
          modeId: input.acpOverrides?.modeId ?? (conversation.acpModes?.configId ? conversation.acpModes.current ?? undefined : undefined),
          thoughtLevel: input.acpOverrides?.thoughtLevel ?? conversation.acpThoughtLevel?.current ?? undefined,
          configOptionValues: {
            ...Object.fromEntries((conversation.acpOptions?.options ?? [])
              .filter((option) => option.current !== null)
              .map((option) => [option.configId, option.current as string | boolean])),
            ...input.acpOverrides?.configOptionValues,
          },
          requestPermission,
          requestElicitation: elicitationGate.requestElicitation,
          onEvent,
          signal: run.controller.signal,
          // 会话绑定了 agent 侧 session（轮次被停过 / 服务重启过）→ 用 session/load
          // 恢复上下文，而不是 session/new —— acp 对话不再失忆
          ...(conversation.acpSessionId ? { loadSessionId: conversation.acpSessionId } : {}),
          // 本轮随消息发的图片（缺省 = 纯文本，行为与之前一致）
          ...(acpTurnAttachments?.attachments.length
            ? { attachments: acpTurnAttachments.attachments }
            : {}),
          // 文档提取结果和未发送附件的说明统一作为文本块交给 ACP
          ...(acpTurnAttachments?.note ? { attachmentNote: acpTurnAttachments.note } : {}),
          // 会话就绪（session/new 建成 或 session/load 恢复）：绑定 sessionId + 回写广告的档位
          onSessionCreated: (info) => {
            domain.bindAcpSession(conversation.id, info.sessionId)
            refreshAcpSessionState(conversation.id, acpAgent.id)
            // initialize 顺带探测到了「这个 agent 收不收图」→ 让 Agent 列表那份快照跟着更新，
            // 前端的回形针闸门就靠它（见 ACP 列表 provider）
            markDirty(['acpAgents'])
          }
        })
      : runPiTurn()

  const persistAssistant = (parts: AgentChatMessage['parts']): void => {
    // ACP 收尾同样持久化进应用时间线；原生历史仅用于续接该 Agent。
    if (isAcpConversation) {
      appendAcpTranscript(conversation.id, [
        {
          id: assistantMessageId,
          role: 'assistant',
          agentTarget: { backend: backend ?? 'builtin', configId: requestedConfigId, modelId: requestedModelId },
          parts,
          createdAt: Date.now(),
          ...(turnUsage ? { usage: turnUsage } : {}),
          ...(turnHandoff ? { handoff: turnHandoff } : {}),
          ...(historyReceipt ? { historyReceipt } : {}),
          // ACP 没有 token 用量，耗时单独挂（前端折叠条抬头报「已工作 N 秒」靠它）
          ...(turnDurationMs != null ? { durationMs: turnDurationMs } : {})
        }
      ])
      const saved = domain.getConversation(conversation.id)
      const binding = saved?.acpBindings?.find((item) => item.agentId === acpAgent?.id)
      // 初始化 / 调模型失败也会落错误消息，但未确认投递时不能越过尚未交接的历史。
      if (acpDeliveryConfirmed && binding && !binding.pending) {
        domain.updateAcpBinding(conversation.id, binding.agentId, { coveredThrough: saved?.messages.at(-1)?.id })
      }
      return
    }
    /** 这一轮助手消息 id（客户端给的，或本轮开头现定的 —— 与 run 上记的是同一个） */
    const baseId = assistantMessageId
    if (steerBoundaries.length === 0) {
      persistAssistantMessage(
        conversation.id,
        parts,
        turnUsage,
        baseId,
        turnDurationMs,
        turnStop,
        turnContextUsage,
        { backend: backend ?? 'builtin', configId: requestedConfigId, modelId: requestedModelId },
        historyReceipt,
        nativeHistory
      )
      return
    }
    /**
     * 有运行中插话：按注入边界把 parts 切成多段，与插话 user 消息交错、**一次**原子
     * 落盘 —— 顺序即真实时序（`[assistant(前段), user, assistant(后段)]`），下一轮的
     * 模型上下文才自洽（模型看到的是「自己先做了 A，被插话纠正后做了 B」）。
     * usage 是整轮统计，挂最后一段 assistant 上。
     *
     * 各段 id 必须与客户端用**同一份推导**（contracts 的 `assistantSliceId`）：客户端把
     * 第 n 条插话之后的增量写进 `assistantSliceId(base, 那条插话的 id)`，这里落盘用同一个，
     * 收尾换权威历史时才不会把刚跑完的子树整棵重挂载。
     *
     * ⚠️ `segIndex` 数的是**段序**（第 0 段 = 第一条插话之前的部分，尾段紧随其后），
     * 与「哪些段非空」无关 —— 所以下面跳过空段也不会让它后面的段错位。客户端那边按
     * 插话消息 id 建占位，同样不依赖段序，两边才对得上。
     */
    const segmentId = (segIndex: number): string | undefined => {
      if (!baseId) return undefined
      if (segIndex === 0) return baseId
      return assistantSliceId(baseId, steerBoundaries[segIndex - 1].message.id)
    }
    const messages: AgentChatMessage[] = []
    let cursor = 0
    let segIndex = 0
    for (const boundary of steerBoundaries) {
      const segment = parts.slice(cursor, boundary.index)
      if (segment.length) {
        messages.push({
          id: segmentId(segIndex) ?? `a-${Date.now()}-${messages.length}`,
          role: 'assistant',
          agentTarget: { backend: backend ?? 'builtin', configId: requestedConfigId, modelId: requestedModelId },
          parts: segment,
          createdAt: Date.now()
        })
      }
      messages.push(boundary.message)
      cursor = boundary.index
      segIndex += 1
    }
    const tail = parts.slice(cursor)
    if (tail.length || messages.length === 0) {
      messages.push({
        id: segmentId(segIndex) ?? `a-${Date.now()}-${messages.length}`,
        role: 'assistant',
        agentTarget: { backend: backend ?? 'builtin', configId: requestedConfigId, modelId: requestedModelId },
        parts: tail,
        createdAt: Date.now(),
        // 整轮耗时与 `usage` 同口径：挂在尾段（有 usage 时它自带耗时，这里不重复）
        ...(turnUsage || turnDurationMs == null ? {} : { durationMs: turnDurationMs }),
        // 撞上限的标记同样挂尾段：它描述的是「这一轮怎么结束的」，不是某一段的事
        ...(turnStop ?? {}),
        ...(historyReceipt ? { historyReceipt } : {}),
        ...(turnContextUsage ? { contextUsage: turnContextUsage } : {})
      })
    }
    try {
      domain.appendMessages(conversation.id, messages, undefined, turnUsage, nativeHistory)
    } catch (err) {
      console.error('[server] 助手回复落盘失败：', err)
      appLog.error('chat', '助手回复落盘失败', errorDetail(err))
    }
  }

  void runner
    .then((result) => {
      persistAssistant(assistantParts)
      assistantPersisted = true
      if (result.finishReason === 'error' && result.error) {
        console.error('[server] 这一轮出错：', result.error)
        appLog.error('agent', '这一轮出错', result.error)
      }
      runError = result.error
      return result.finishReason
    })
    .catch((err: unknown) => {
      const message = describeError(err).message
      console.error('[server] 对话执行失败：', err)
      appLog.error('agent', '对话执行失败', errorDetail(err))
      // 错误只发 SSE 事件（客户端转成 toast），不写成 `⚠️ ` 文本 part 落盘；
      // 已生成的部分内容照常保存，避免刷新后整轮消失。
      persistAssistant(assistantParts)
      assistantPersisted = true
      emit(run, { type: 'event', requestId, event: { type: 'error', message } })
      runError = message
      return 'error'
    })
    .then((finishReason) => {
      gate.releaseAll()
      followupGate.releaseAll()
      elicitationGate.releaseAll()
      // 单条命令停止表收场：run 结束后没有「在跑的命令」可停（留着只是延迟释放）
      run.commandStops.clear()
      run.commandDetaches.clear()
      // 插话收尾兜底的**广播段**（spec §1.4/§1.5）：剩余插话还没被任何边界消费。
      // ⚠️ 必须在 finishRun 之前发 —— `emit` 对已结束的 run 是 no-op（chat-run.ts），
      // finish 之后就再也送不到客户端了。
      if (!run.controller.signal.aborted && run.steerInbox.length) {
        if (finishReason === 'error') {
          // 与队列「失败停链」同语义：失败后不自动跑。逐条落成普通 user 消息并广播，
          // 用户可编辑重发。
          while (run.steerInbox.length) {
            const msg = run.steerInbox.shift()
            if (!msg) break
            try {
              domain.appendMessages(conversation.id, [msg])
            } catch (err) {
              console.error('[server] 插话兜底落盘失败：', err)
              appLog.error('chat', '插话兜底落盘失败', errorDetail(err))
            }
            emit(run, { type: 'event', requestId, event: { type: 'user-injected', message: msg } })
          }
        } else {
          // 即将由兜底起新一轮：先广播让客户端立刻渲染（落盘用同一条 id，见 drainSteerInbox）
          for (const msg of run.steerInbox) {
            emit(run, { type: 'event', requestId, event: { type: 'user-injected', message: msg } })
          }
        }
      }
      finishRun(run, finishReason)
      // 先落未读再广播：离线 / 切到其它会话也保留红点，正在看的客户端自行确认已读。
      if (domain.getConversation(conversation.id)) domain.markConversationUnseen(conversation.id, requestId)
      // 运行态清单与「跑完了」都在 finishRun 之后发：此刻正文已落盘，客户端收到就能直接
      // 去拉权威历史（发早了会拉到半截）
      markDirty(['activeRuns'])
      const excerpt = excerptOf(assistantParts)
      emitServerEvent({
        type: 'conversation:finished',
        conversationId: conversation.id,
        requestId,
        title: conversationTitle,
        finishReason,
        ...(runError ? { error: runError } : {}),
        // 撞步数上限：通知文案据此换成「已用满 N 步」，别让用户以为这一轮是正常答完的
        ...(turnStop ?? {}),
        ...(excerpt ? { excerpt } : {}),
        finishedAt: Date.now()
      })
      // 广播完才起新一轮：兜底轮是独立的 run（自己的帧日志），这里不 await ——
      // 客户端通过 activeRuns 快照看到它，点开会话即可接上（与定时任务起的会话同一形态）
      if (finishReason === 'aborted') {
        domain.mutateConversationQueue(conversation.id, [{ type: 'pause', paused: true }])
        emitServerEvent({ type: 'conversation:queue-changed', conversationId: conversation.id })
        host.onSettled?.()
        scheduleConversationWake(conversation.id)
      } else if (finishReason === 'error') {
        if (domain.getConversationQueue(conversation.id).length > 0) {
          domain.setConversationQueueFailure(conversation.id)
          emitServerEvent({ type: 'conversation:queue-changed', conversationId: conversation.id })
        }
        host.onSettled?.()
        scheduleConversationWake(conversation.id)
      } else {
        void drainSteerInbox(run, conversation, permissionMode)
          .then(() => pumpConversationQueue(conversation.id))
          .catch((err: unknown) => {
            console.error('[server] 续发待发送队列失败：', err)
            appLog.error('chat', '续发待发送队列失败', errorDetail(err))
          })
          .finally(() => {
            host.onSettled?.()
            scheduleConversationWake(conversation.id)
          })
      }
    })

  run.controller.signal.addEventListener('abort', () => {
    gate.releaseAll()
    followupGate.releaseAll()
    elicitationGate.releaseAll()
    // 用户点了停止：意图是终止 —— 剩余插话一律丢弃（收尾链的兜底也会因 aborted 跳过）
    run.steerInbox.length = 0
    // 手动停止主智能体对话：前台子智能体由 settle 收掉，后台子智能体（含前台转后台的）
    // 在这里统一中止；模型自然结束本轮时不走 abort，后台子智能体继续跑。
    stopSessionSubagents(conversation.id)
  })

  return { ok: true, run }
}

/**
 * 服务端队列泵：会话自然收尾后在服务端启动下一条，不依赖仍有浏览器订阅 SSE。
 * 用户显式续发时可传 id / force；自动调用只遵守服务端持久化的暂停与失败状态。
 */
export async function pumpConversationQueue(
  conversationId: string,
  options: ConversationQueuePumpInput = {}
): Promise<{ started: boolean }> {
  return dispatchConversationQueue(conversationId, options, {
    domain,
    dispatching: conversationQueueDispatching,
    isRunning: (id) => !!findActiveByConversation(id),
    startTurn,
    onQueueChanged: (id) => emitServerEvent({ type: 'conversation:queue-changed', conversationId: id }),
    log: (message, error) => {
      if (error === undefined) {
        console.warn(`[server] ${message}`)
        appLog.warn('chat', message)
      } else {
        console.error(`[server] ${message}：`, error)
        appLog.error('chat', message, errorDetail(error))
      }
    }
  })
}
