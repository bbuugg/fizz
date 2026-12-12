/**
 * 模型选择器右侧的「选项」列：ACP agent 的**会话级配置**。
 *
 * 两块内容，顺序固定：
 * 1. **模式**（Session Modes / `category: 'mode'`）—— 以前是输入框上方那颗独立的 pill，
 *    现在并进这一列：改模型和改模式是同一件事的两面，放一起少一次来回；
 * 2. **其它 configOptions**（`permission mode` / `sandbox` / `multitask` 这类）—— 语义由
 *    agent 定义，客户端不猜、不翻译，agent 给什么名字就显示什么。
 *
 * **ACP 二级里这一列常驻**，宽度不随内容伸缩：有些模型本来就没有任何 configOptions，
 * 若按内容决定列在不在，切换模型时整块列表会先胀后缩、闪一下。所以列框始终立着，
 * 没有配置项时内容区留空。
 *
 * 数据来源有两条：
 * - 已有 ACP 会话 → `conversation.acpModes` / `conversation.acpOptions`（用户意图，切换立刻落盘）；
 * - 「开始新对话」页 → `draftAcp`（用户改过的值记在 `optionValues`，建会话后下发）。
 *
 * 草稿页的能力探测（`probeDraftAcp`）挂在这里：打开模型选择器进到 ACP 二级就是「现在需要
 * 知道这个 agent 有什么」的时刻。
 */
import { ChevronRight, SlidersHorizontal, TriangleAlert } from 'lucide-react'
import { useEffect } from 'react'
import { toast } from 'sonner'
import type { AcpConfigOptionState, AcpModesState, AcpThoughtLevelState } from '@fizz/contracts/types'
import type { AcpAgentView } from '@fizz/contracts/agent-api'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@fizz/ui/dropdown-menu'
import { Switch } from '@fizz/ui/switch'
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from '@fizz/ui/empty'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { Loader } from '@fizz/agent-kit/shared/ai-elements/loader'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { resolveAcpOptionCurrent, type AcpOptionValues } from '@fizz/agent-kit/shared/lib/acp-options'

/** 一行：名字在上、当前值在下；select 点开菜单，boolean 就地切换 */
function OptionRow({
  option,
  current,
  disabled,
  onPick,
}: {
  option: AcpConfigOptionState
  current: string | boolean | null
  disabled: boolean
  onPick: (value: string | boolean) => void
}) {
  const t = useT()
  if (option.kind === 'boolean') {
    const checked = current === true
    return (
      <label
        className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm"
        title={option.description ?? option.name}
      >
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-xs text-muted-foreground">{option.name}</span>
          <span className="truncate">{checked ? t('已开启') : t('已关闭')}</span>
        </span>
        <Switch
          checked={checked}
          disabled={disabled}
          onCheckedChange={(next) => onPick(next)}
          aria-label={option.name}
        />
      </label>
    )
  }
  const choices = option.options
  const value = typeof current === 'string' ? current : undefined
  const selected = choices.find((choice) => choice.value === value)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          title={option.description ?? option.name}
          className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm outline-none hover:bg-accent focus-visible:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
        >
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-xs text-muted-foreground">{option.name}</span>
            <span className="truncate">{selected?.name ?? value ?? t('未设置')}</span>
          </span>
          <ChevronRight aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="right" align="start" sideOffset={6} className="min-w-52 max-w-72">
        <DropdownMenuRadioGroup
          aria-label={option.name}
          value={value}
          onValueChange={(next) => onPick(next)}
        >
          {choices.map((choice) => (
            <DropdownMenuRadioItem
              key={choice.value}
              value={choice.value}
              title={choice.description ?? choice.name}
            >
              <span className="truncate">{choice.name}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** 读当前应该显示哪份配置：已有 ACP 会话优先，其次是同一 agent + 模型的草稿 */
export function acpOptionsState(app: AgentApp, agent: AcpAgentView) {
  const conversation = app.conversations.find((c) => c.id === app.activeConversationId)
  const isConversation = conversation?.backend === 'acp' && conversation.configId === agent.id
  const target = app.chatTarget
  const draft =
    !conversation && target?.backend === 'acp' && target.configId === agent.id &&
    app.draftAcp?.agentId === agent.id && app.draftAcp.modelId === target.modelId
      ? app.draftAcp
      : null
  const modes: AcpModesState | null = isConversation
    ? conversation.acpModes ?? null
    : draft?.modes ?? null
  const thought: AcpThoughtLevelState | null = isConversation
    ? conversation.acpThoughtLevel ?? null
    : draft?.thoughtLevel ?? null
  const options = isConversation ? conversation.acpOptions?.options ?? [] : draft?.options ?? []
  const values: AcpOptionValues = draft?.optionValues ?? {}
  const loading = (isConversation && !!app.acpConfigLoading) || !!draft?.loading
  const error = isConversation ? app.acpConfigError : draft?.error ?? null
  /** 草稿页选中 ACP 目标后还没探过能力 → 打开这一列时懒探一次 */
  const needsProbe =
    !conversation && target?.backend === 'acp' && target.configId === agent.id && !draft
  const disabled =
    loading || needsProbe || app.streaming || (!conversation && app.creatingConversation)
  return { conversation, draft, modes, thought, options, values, loading, error, disabled, needsProbe }
}

export function AcpOptionsPanel({ app, agent }: { app: AgentApp; agent: AcpAgentView }) {
  const t = useT()
  const state = acpOptionsState(app, agent)
  const { conversation, draft, modes, thought, options, values, loading, error, disabled, needsProbe } = state
  const targetModelId = app.chatTarget?.backend === 'acp' ? app.chatTarget.modelId : undefined
  const probe = app.probeDraftAcp
  const busy = loading || needsProbe

  useEffect(() => {
    if (!needsProbe) return
    void probe(agent.id, targetModelId)
  }, [needsProbe, agent.id, targetModelId, probe])

  const modeChoices = (modes?.available ?? []).map((mode) => ({
    value: mode.id,
    name: mode.name ?? mode.id,
    ...(mode.description ? { description: mode.description } : {}),
  }))
  const modeValue =
    draft?.mode && modeChoices.some((choice) => choice.value === draft.mode)
      ? draft.mode
      : modes?.current ?? null

  const thoughtChoices = (thought?.options ?? []).map((option) => ({
    value: option.value,
    name: option.name,
    ...(option.description ? { description: option.description } : {}),
  }))
  const thoughtValue =
    draft?.thought && thoughtChoices.some((choice) => choice.value === draft.thought)
      ? draft.thought
      : thought?.current ?? null

  const pickThought = (value: string | boolean): void => {
    if (typeof value !== 'string') return
    if (!conversation) {
      app.setDraftAcpThought(value)
      return
    }
    void app
      .setAcpThoughtLevel(agent.id, conversation.id, value)
      .then((res) => {
        if (!res.ok) {
          toast.error(t('切换思考档失败：{error}', { error: res.error ?? t('未知错误') }))
        }
      })
      .catch((err) => {
        toast.error(
          t('切换思考档失败：{error}', {
            error: err instanceof Error ? err.message : t('未知错误'),
          })
        )
      })
  }

  const pickMode = (value: string | boolean): void => {
    if (typeof value !== 'string') return
    if (!conversation) {
      app.setDraftAcpMode(value)
      return
    }
    void app
      .setAcpAgentMode(agent.id, conversation.id, value)
      .then((res) => {
        if (!res.ok) {
          toast.error(t('切换模式失败：{error}', { error: res.error ?? t('未知错误') }))
        }
      })
      .catch((err) => {
        toast.error(
          t('切换模式失败：{error}', {
            error: err instanceof Error ? err.message : t('未知错误'),
          })
        )
      })
  }

  const pickOption = (option: AcpConfigOptionState, value: string | boolean): void => {
    if (!conversation) {
      app.setDraftAcpOption(option.configId, value)
      return
    }
    void app
      .setAcpConfigOption(agent.id, conversation.id, option.configId, value)
      .then((res) => {
        if (!res.ok) {
          toast.error(t('切换配置失败：{error}', { error: res.error ?? t('未知错误') }))
        }
      })
      .catch((err) => {
        toast.error(
          t('切换配置失败：{error}', {
            error: err instanceof Error ? err.message : t('未知错误'),
          })
        )
      })
  }

  /** 加载完了但一个配置项都没有（有些模型本来就没有）→ 列里给空状态，不留一片纯空 */
  const empty = modeChoices.length === 0 && thoughtChoices.length === 0 && options.length === 0

  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      onKeyDown={(event) => {
        // 此列不是 cmdk 的模型列表：保留按钮 / 菜单原生按键，不能让 Enter 误选左列模型。
        // Escape / Tab 继续交给浮层关闭与焦点管理；不 preventDefault，否则会吞原生激活。
        if (event.key !== 'Escape' && event.key !== 'Tab') event.stopPropagation()
      }}
    >
      {/* 与左列搜索框外壳同一档内边距（`px-2 py-1` + `h-8`），两边标题才会齐平 */}
      <div className="shrink-0 px-2 py-1">
        <div className="flex h-8 items-center px-2.5 text-xs font-medium text-muted-foreground">
          {t('选项')}
        </div>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto overscroll-contain px-2 pt-1 pb-1.5">
        {busy ? (
          <div
            role="status"
            aria-label={t('正在读取这个外部 Agent 的配置…')}
            className="flex flex-1 items-center justify-center py-2 text-muted-foreground"
          >
            <Loader size={16} />
          </div>
        ) : error ? (
          // 与设置页同一款错误块：图标 + 边框底纹，比一行红字清楚，也适合这条窄列
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-2.5 text-xs leading-5 text-destructive"
          >
            <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
            <div className="min-w-0 space-y-1">
              <div className="font-medium">{t('读取配置失败')}</div>
              <div className="break-words">{error}</div>
            </div>
          </div>
        ) : empty ? (
          <Empty className="flex-1 gap-2 p-3">
            <EmptyHeader className="gap-1.5">
              <EmptyMedia variant="icon">
                <SlidersHorizontal />
              </EmptyMedia>
              <EmptyTitle className="text-xs">{t('没有可配置项')}</EmptyTitle>
            </EmptyHeader>
          </Empty>
        ) : (
          <>
            {modeChoices.length > 0 ? (
              <OptionRow
                option={{
                  configId: '__mode',
                  // 名字跟 agent 走：configOptions 通道带名字就用它（如 "Session Mode"），
                  // 老式 Session Modes 没有名字才回落到本地文案
                  name: modes?.name ?? t('模式'),
                  kind: 'select',
                  current: modeValue,
                  options: modeChoices,
                }}
                current={modeValue}
                disabled={disabled}
                onPick={pickMode}
              />
            ) : null}
            {thoughtChoices.length > 0 ? (
              <OptionRow
                option={{
                  configId: '__thought',
                  name: thought?.name ?? t('思考强度'),
                  kind: 'select',
                  current: thoughtValue,
                  options: thoughtChoices,
                }}
                current={thoughtValue}
                disabled={disabled}
                onPick={pickThought}
              />
            ) : null}
            {(modeChoices.length > 0 || thoughtChoices.length > 0) && options.length > 0 ? (
              <div className="mx-2 my-1 border-t border-border/60" />
            ) : null}
            {options.map((option) => (
              <OptionRow
                key={option.configId}
                option={option}
                current={conversation ? option.current : resolveAcpOptionCurrent(option, values)}
                disabled={disabled}
                onPick={(value) => pickOption(option, value)}
              />
            ))}
          </>
        )}
      </div>
    </div>
  )
}
