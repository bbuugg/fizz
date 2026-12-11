/**
 * 会话详情那颗「模型 / 后端」pill —— `ModelPicker` 的**会话版薄壳**。
 *
 * 主要职责：
 * 1. 把 `app` 里的清单灌给 `ModelPicker`（`models` / `acpAgents` / 默认窗口）；
 * 2. 空闲时可切换 Agent，运行中仍锁定本轮后端；工作区限制始终生效；
 * 3. 读写 `chatTarget`（`setChatTarget` 会顺手探 ACP 档位、把目标持久化到会话目录），
 *    并把思考强度 / 会话上下文窗口控制放在模型选择器底部，让它们随当前目标即时变化。
 *
 * 控件本身（分组 / 齿轮 / 手机拍平 / 勾选）全在 `ModelPicker` 里，定时任务表单复用的
 * 就是同一份 —— 那边没有 `AgentApp`，只多了一层局部状态。
 */
import {
  DEFAULT_CONTEXT_WINDOW,
  isContainerWorkspace,
  isRemoteWorkspace,
  resolveContextWindow,
  resolveEffectiveContextWindow,
} from '@fizz/contracts/types'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { ModelPicker } from '@fizz/agent-kit/features/chat/ModelPicker'
import { ReasoningEffortPanel } from '@fizz/agent-kit/features/chat/ReasoningEffortPanel'
import { ContextWindowSlider } from '@fizz/agent-kit/features/chat/ContextWindowSlider'
import { AcpOptionsPanel, acpOptionsState } from '@fizz/agent-kit/features/chat/AcpOptionsPanel'
import { useConversationPanelContext } from '@fizz/agent-kit/shared/hooks/use-app-context'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { t } from '@fizz/i18n'

export function ModelSelect({ app }: { app: AgentApp }) {
  // 订阅语言：tooltip 文案是渲染期求值的
  useT()
  const { openSettingsTab } = useConversationPanelContext()

  const activeConversation = app.conversations.find((c) => c.id === app.activeConversationId)
  // acp 会话绑定的 agent 被删了（会话里记的还是旧 id）→ 当作没锁：`lockedAgent` 为
  // undefined 时两组全出，用户能看到「原来那个已经不在清单里」并重选
  const lockedAgent =
    activeConversation?.backend === 'acp'
      ? app.acpAgents.find((a) => a.id === activeConversation.configId)
      : undefined

  /**
   * 这条「下一轮」属于哪个工作区：有会话按**会话自己的** `workspaceId`（分屏下两个标签
   * 可能来自不同工作区），没有会话就是输入框下方选的那个。
   *
   * 两类工作区**不能选外部 Agent（ACP）**，判据与服务端一致，ACP 分组整组不可选、只留
   * 一行说明（不直接隐藏，免得用户以为自己没配好）：
   *
   * - 远端：ACP 是服务端在本机 `spawn` 的进程、cwd 指向工作区目录，SSH 主机上的目录够不着
   *   （建会话接口按同一条判据拒掉，见 `apps/server/src/api/conversations/route.ts`）；
   * - 容器型：容器里跑的是我们自己的内置 Agent 运行时，没有 ACP 客户端（容器轮次入口按
   *   `workspace.container` 拒掉，见 `apps/server/src/server/container-projects/turn.ts`）。
   */
  const workspace = app.workspaces.find(
    (w) => w.id === (activeConversation?.workspaceId ?? app.activeWorkspaceId)
  )
  const acpDisabledReason = isRemoteWorkspace(workspace)
    ? t(
        '远端工作区不能用外部 Agent（ACP）：它要在服务端本机起一个进程，够不到 SSH 主机上的目录。请用内置模型。'
      )
    : isContainerWorkspace(workspace)
      ? t(
          '容器型项目不能用外部 Agent（ACP）：容器里跑的是内置 Agent 运行时，没有 ACP 客户端。请用内置模型。'
        )
      : undefined

  /**
   * 下拉底部「思考强度」的显示条件：只有这一轮确实会走**内置模型**才出现。
   *
   * - ACP 会话一律没有（`activeConversation.backend === 'acp'`）：即使绑定的 agent
    *   被删，仍要先切到内置模型，档位才会生效；
   * - 切到外部 Agent（ACP）→ 使用同一卡片内的能力驱动面板；
   * - 选中的配置还没有具体模型 → 隐藏（没有可作用的档位）。
   *
   * 它读的是 `app.chatTarget`，所以在下拉里换模型时会立即跟着变。
   */
  const showReasoningEffort =
    activeConversation?.backend !== 'acp' &&
    app.chatTarget?.backend === 'builtin' &&
    !!app.chatTarget.configId &&
    !!app.chatTarget.modelId
  const showContextWindow = !!activeConversation && showReasoningEffort
  const selectedModelConfig = showContextWindow
    ? app.models.find((model) => model.id === app.chatTarget?.configId)
    : undefined
  const contextWindowMaximum = showContextWindow
    ? resolveContextWindow(
        selectedModelConfig?.models,
        app.chatTarget?.modelId,
        app.defaultContextWindow ?? DEFAULT_CONTEXT_WINDOW,
      )
    : undefined
  const effectiveContextWindow = showContextWindow
    ? resolveEffectiveContextWindow(
        selectedModelConfig?.models,
        app.chatTarget?.modelId,
        app.contextWindowOverride,
        app.defaultContextWindow ?? DEFAULT_CONTEXT_WINDOW,
      )
    : undefined
  return (
    <ModelPicker
      models={app.models}
      acpAgents={app.acpAgents}
      value={app.chatTarget}
      onChange={(target) => {
        if (!app.acpConfigLoading && !app.preparingSend) app.setChatTarget(target)
      }}
      // 本轮结束前不能换 Agent；同一 Agent 的模型仍按既有规则下一轮生效。
      // ⚠️ 不要带 `preparingSend`：切 agent 的握手里它也会被置 true（`persistTarget`
      // 用它挡并发），但那只是「正在应用选择」，不是「这一轮在跑」—— 带上它会让
      // 二级的返回按钮在选择的一瞬间消失、请求回来又出现。
      agentLocked={!!activeConversation && (app.streaming || !!app.runningConversations[activeConversation.id])}
      {...(lockedAgent ? { lockedAgent } : {})}
      showAcp
      {...(acpDisabledReason ? { acpDisabledReason } : {})}
      emptyTitle={t('这一轮用哪个模型 / 哪个外部 Agent（下一轮生效）')}
      // `defaultContextWindow` 是 `number | null`（服务端没配就是 null），
      // 这里转成 undefined 让 `ModelPicker` 走它自己的 DEFAULT_CONTEXT_WINDOW 兜底
      defaultContextWindow={app.defaultContextWindow ?? undefined}
      onOpenSettings={openSettingsTab}
      // ACP 模型清单：首次进入某个 agent 时拉一次并落盘，标题行尾的刷新按钮强制重拉
      onLoadAcpModels={app.loadAcpModels}
      // 选完模型不关闭：底部思考强度要能接着调；首次选模型时面板也会当场出现
      closeOnSelect={false}
      // ACP agent 的会话配置（模式 / 思考强度 / 其它 configOptions）：
      // 进它的二级时在右侧列出来，切换立刻下发 / 记进草稿。
      // ⚠️ 只有真有内容（或正在探测）才返回节点：返回一个「渲染结果是 null」的组件
      // 也会让 `ModelPicker` 认为有右列，加宽后留一片空白。
      asideForAcpAgent={(agent) => {
        const state = acpOptionsState(app, agent)
        const visible =
          state.needsProbe ||
          !!state.loading ||
          !!state.error ||
          (state.modes?.available.length ?? 0) > 0 ||
          (state.thought?.options.length ?? 0) > 0 ||
          state.options.length > 0
        return visible ? <AcpOptionsPanel app={app} agent={agent} /> : null
      }}
      {...(showReasoningEffort
        ? {
            footer: (
              <div className="space-y-3">
                <ReasoningEffortPanel
                  value={app.reasoningEffort}
                  onChange={app.setReasoningEffort}
                />
                {showContextWindow && contextWindowMaximum !== undefined && effectiveContextWindow !== undefined && (
                  <ContextWindowSlider
                    maximum={contextWindowMaximum}
                    value={effectiveContextWindow}
                    override={app.contextWindowOverride}
                    onChange={app.setContextWindow}
                  />
                )}
              </div>
            ),
          }
        : {})}
    />
  )
}
