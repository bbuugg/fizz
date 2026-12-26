/** 终端助手只挂发起请求的可见终端工具。历史由客户端提供，审批与流式响应复用聊天链路。 */
import type { AssistantSendInput } from '@fizz/contracts/agent-api'
import { resolveContextWindow } from '@fizz/contracts/types'
import type { AgentChatMessage, AgentStreamEvent } from '@fizz/contracts/types'
import {
  defaultContextWindowFromEnv,
  runAgent,
  type AgentAssemblyDeps,
  type RunAgentResult
} from '@fizz/agent'
import { buildTerminalAssistantAssembly } from './profiles/terminal-assistant'
import { buildClientToolset, createClientToolGate } from './client-tool-gate'
import { domain, markDirty } from './state'
import { refreshPluginModels } from './plugin-models'
import { createConfirmGate } from './confirm-gate'
import { agentPrefs } from './prefs'
import {
  createRun,
  emit,
  finishRun,
  releaseConversationRunStart,
  reserveConversationRunStart,
  type ChatRun
} from './chat-run'
import { describeError, errorDetail } from './lib/http'
import { appLog } from '@fizz/workspace'
import { isAiPermissionMode, resolvePermissionMode } from './permission-mode'

export type StartAssistantTurnResult =
  | { ok: true; run: ChatRun }
  | { ok: false; status: 400 | 404 | 409 | 500; message: string }

/**
 * 启动一轮助手对话并立刻返回:run 已登记、runner 已在后台跑。
 * 调用方(POST /api/assistant)拿 `run` 接到 SSE 上(`pipeRun`)。
 */
export async function startAssistantTurn(input: AssistantSendInput): Promise<StartAssistantTurnResult> {
  const text = input.text?.trim()
  if (!input.sessionId || !text) {
    return { ok: false, status: 400, message: '缺少 sessionId 或 text' }
  }
  if (input.permissionMode !== undefined && !isAiPermissionMode(input.permissionMode)) {
    return { ok: false, status: 400, message: 'permissionMode 非法' }
  }
  if (input.scope !== 'terminal') {
    return { ok: false, status: 400, message: 'scope 非法' }
  }
  if (!Array.isArray(input.clientTools) || !input.clientTools.length) {
    return { ok: false, status: 400, message: '终端助手需要绑定一条可用的可见终端' }
  }
  if (input.clientTools.length > 32 || input.clientTools.some((spec) => !spec || typeof spec.name !== 'string')) {
    return { ok: false, status: 400, message: 'clientTools 非法或数量过多' }
  }
  if (!reserveConversationRunStart(input.sessionId)) {
    return { ok: false, status: 409, message: '这个助手会话正在启动或回复中，请等待当前轮结束' }
  }
  try {
    return await startAssistantTurnReserved(input, text)
  } finally {
    releaseConversationRunStart(input.sessionId)
  }
}

async function startAssistantTurnReserved(
  input: AssistantSendInput,
  text: string
): Promise<StartAssistantTurnResult> {
  // 插件注册的模型：解析前刷新（与 chat-turn 同一口径）
  await refreshPluginModels()

  // 模型:请求带了 configId 就严格解析(缺 modelId 用该配置第一个;悬空 / 不在清单给人话,
  // 不静默回退);没带 = 第一份带模型的配置的第一个模型(老客户端 / 未选时的缺省)。
  let modelConfig
  if (input.configId?.trim()) {
    const view = domain.listModels().find((m) => m.id === input.configId!.trim())
    if (!view) {
      return { ok: false, status: 400, message: '所选模型配置不存在或已被删除,请在助手面板重新选择模型' }
    }
    const modelId = input.modelId?.trim() || view.models[0]?.id
    if (!modelId || !view.models.some((m) => m.id === modelId)) {
      return {
        ok: false,
        status: 400,
        message: `模型配置「${view.name}」下没有「${input.modelId ?? ''}」这个模型,请重新选择`
      }
    }
    try {
      modelConfig = domain.resolveModelConfig(view.id, modelId)
    } catch (err) {
      const { message } = describeError(err)
      return { ok: false, status: 400, message }
    }
  } else {
    const configView = domain.listModels().find((m) => m.models.length > 0)
    if (!configView) {
      return { ok: false, status: 400, message: '没有可用模型,请先在「设置 → 模型」里添加' }
    }
    try {
      modelConfig = domain.resolveModelConfig(configView.id, configView.models[0]!.id)
    } catch (err) {
      const { message } = describeError(err)
      return { ok: false, status: 400, message }
    }
  }

  const userMessage: AgentChatMessage = {
    id: `u-${Date.now()}`,
    role: 'user',
    parts: [{ type: 'text', text }],
    createdAt: Date.now()
  }
  /**
   * 历史来自**客户端**（本地内存），服务端不留 —— 这就是「消息只暂存在本地」的实现。
   * 拼上本轮这条 user 消息后直接喂模型。
   */
  const history = [...(input.history ?? []), userMessage]

  const run = createRun({ conversationId: input.sessionId, workspaceId: '', backend: 'builtin' })
  markDirty(['activeRuns'])

  /**
   * 服务端权威的一份偏好（`CoreData.prefs`）：请求体给了就用请求体（见下面的
   * `permissionMode` / `maxRetries`），没给就落到这里 —— 与 `chat-turn.ts` 同一口径。
   */
  const prefs = agentPrefs()

  // 审批:与聊天同一套四 kind 选项与超时;不发 conversation:* 广播(助手没有跨页场景)
  const gate = createConfirmGate({
    run,
    ownerKey: input.sessionId,
    title: '终端助手',
    confirmTimeoutMs: prefs.confirmTimeoutMs
  })

  const permissionMode = resolvePermissionMode(input.permissionMode, prefs.permissionMode)
  /**
   * 模型请求自动重试次数（0 = 不限制）；非法值 = 不传，交给 runAgent 用缺省。
   *
   * **必须从请求里取**。这条链路早先漏了这个字段，于是助手恒按 `DEFAULT_MAX_RETRIES`（2）
   * 重试 —— 用户在设置页填 20 也没用：开头两次用完，会话中途再失败就直接报错。与主会话
   * `chat-turn.ts` 的口径保持一致（那里同样做了一遍非负整数校验）。
   */
  const maxRetries =
    typeof input.maxRetries === 'number' && Number.isFinite(input.maxRetries) && input.maxRetries >= 0
      ? Math.round(input.maxRetries)
      : prefs.maxRetries
  // 起始活权限档写回 run：上面 createRun 缺省是 confirm，这里用请求里的档位对齐，
  // 之后 POST /api/chat/permission 改的也是它（工具闸每次经 getter 现取）
  run.permissionMode = permissionMode
  const clientToolGate = createClientToolGate({ run })

  const onEvent = (event: AgentStreamEvent): void => {
    emit(run, { type: 'event', requestId: run.requestId, event })
  }


  const runner: Promise<RunAgentResult> = runAgent({
    loopGuard: prefs.loopGuard,
    maxSteps: prefs.maxSteps,
    // 助手是跨项目的全局会话：没有工作区根，也不该为了复用运行时伪造一个
    scope: { kind: 'global', id: input.sessionId, name: 'AI 助手' },
    history,
    model: modelConfig,
    skills: [],
    permissionMode,
    requestConfirm: gate.requestConfirm,
    commandStops: run.commandStops,
    assemble: (deps: AgentAssemblyDeps) => buildTerminalAssistantAssembly({
      hostLabel: '发起本轮对话的终端',
      specs: input.clientTools,
      tools: buildClientToolset(input.clientTools, clientToolGate, {
        permissionMode,
        getPermissionMode: () => run.permissionMode,
        requestConfirm: deps.requestConfirm ?? gate.requestConfirm
      })
    }),
    contextWindow: resolveContextWindow(
      modelConfig.models,
      modelConfig.model,
      defaultContextWindowFromEnv()
    ),
    // 客户端偏好（设置页的「模型请求重试」）；不传 = 缺省 2 次
    ...(maxRetries !== undefined ? { maxRetries } : {}),
    subagentIdleTimeoutMs: prefs.subagentIdleTimeoutMs,
    compactionThreshold: prefs.compactionThreshold,
    compactionTarget: prefs.compactionTarget,
    compactionMaxOutputTokens: prefs.compactionMaxOutputTokens,
    compactionSafetyMargin: prefs.compactionSafetyMargin,
    signal: run.controller.signal,
    onEvent
  })

  void runner
    .then((result) => {
      if (result.finishReason === 'error' && result.error) {
        console.error('[assistant] 这一轮出错:', result.error)
        appLog.error('agent', '终端助手这一轮出错', result.error)
      }
      return result.finishReason
    })
    .catch((err: unknown) => {
      const message = describeError(err).message
      console.error('[assistant] 对话执行失败:', err)
      appLog.error('agent', '终端助手对话执行失败', errorDetail(err))
      emit(run, { type: 'event', requestId: run.requestId, event: { type: 'error', message } })
      return 'error'
    })
    .then((finishReason) => {
      gate.releaseAll()
      clientToolGate.releaseAll()
      run.commandStops.clear()
      run.commandDetaches.clear()
      finishRun(run, finishReason ?? 'error')
      markDirty(['activeRuns'])
    })

  run.controller.signal.addEventListener('abort', () => {
    gate.releaseAll()
    clientToolGate.releaseAll()
  })

  return { ok: true, run }
}
