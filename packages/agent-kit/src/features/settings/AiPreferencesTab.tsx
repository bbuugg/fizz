/**
 * AI 通用设置（导航上：设置 → AI → 通用）：从「通用」组里抽出来的、**只作用于 AI 的那几条**
 * —— 命令沙箱 + 工具调用并发 + 工具步数上限 + 消息展开与折叠 +
 * 命令审批超时 + 模型请求重试。
 *
 * 为什么单开一页而不是留在通用里：通用里真正「跟 AI 无关」的只剩通知 / 常亮 / 监控 / 更新
 * 那几项，而守在通用里找「它能改什么、能跑多快」的正好是 AI 组里的这些配置。现在
 * 设置 → AI → 通用 就是「这套 AI 怎么干活、消息怎么展示」的唯一入口。
 *
 * ⚠️ 导航上叫「通用」不叫「偏好」：这一页装的是 AI 的**默认行为**（沙箱 / 并发 / 步数 /
 * 意图 / 消息折叠），不是个人口味，叫「偏好」会让人以为里面是主题、字号。**tab id 仍是
 * `ai-prefs`**，别跟着改（`SettingsContent` / `types.ts` 都按它分发）。
 *
 * ⚠️ 子智能体（subagent）已经单独成页（`SubagentsTab`，tab id `subagents`）：内置项也要能
 * 编辑 / 恢复默认，塞在「通用」里会把这一页撑成第二个能力面板。
 *
 * ⚠️ 这里只搬了 UI：所有偏好仍然读写同一份 store（`useAgentStore` / `app.*`），
 * 落盘字段、`DATA_VERSION` 迁移、服务端上送路径一律没动 —— 搬家不改数据。
 *
 * 留在「通用」组里的：结束通知 / 屏幕常亮 / 语音输入静音超时 / 远程访问 / 软件更新
 * （它们是宿主环境与提醒的事，不是 AI 的行为）。
 */
import { useEffect, useState, type ReactNode } from 'react'
import {
  Box,
  Brain,
  Footprints,
  Layers,
  MessageSquareText,
  RotateCcw,
  Shrink,
  SquareTerminal,
  Timer,
  Wrench
} from 'lucide-react'
import { LoopGuardSettingsGroup } from '@fizz/agent-kit/shared/components/LoopGuardSettings'
import { NumberField } from '@fizz/ui/number-field'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import type { CommandSandboxMode } from '@fizz/workspace/model-settings'
import type { ShellDetectResult } from '@fizz/workspace/shells'
import { DEFAULT_BACKGROUND_HARD_TIMEOUT_MIN, DEFAULT_COMPACTION_MAX_OUTPUT_TOKENS, MAX_BACKGROUND_HARD_TIMEOUT_MIN, MAX_COMPACTION_MAX_OUTPUT_TOKENS, MIN_BACKGROUND_HARD_TIMEOUT_MIN, MIN_COMPACTION_MAX_OUTPUT_TOKENS, normalizePref, type AgentCommandShell } from '@fizz/workspace/prefs'
import { readPref, subscribePrefs, writePref } from '@fizz/agent-kit/shared/lib/prefs-sync'
import { DEFAULT_MAX_STEPS, DEFAULT_TOOL_CALL_CONCURRENCY, MAX_MAX_STEPS, MIN_MAX_STEPS } from '@fizz/workspace/turn-limits'
import {
  type SettingsChoicePopoverOption,
  SettingsChoicePopover
} from '@fizz/agent-kit/features/settings/ChoicePopover'
import {
  SettingsGroup,
  SettingsPage,
  SettingsRow
} from '@fizz/ui/settings-navigation'
import {
  SettingsInlineSubpageHeader,
  useSettingsNavigation
} from '@fizz/agent-kit/features/settings/navigation'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import {
  saveMessageDisplayPrefs,
  useMessageDisplayPrefs,
  type GroupAutoCollapse,
  type MessageDisplayPrefs,
  type ReasoningAutoCollapse,
  type ToolAutoCollapse
} from '@fizz/agent-kit/shared/lib/message-display-prefs'

const FOLD_DEFAULT_OPTIONS: ReadonlyArray<SettingsChoicePopoverOption<'closed' | 'open'>> = [
  { value: 'closed', label: '折叠' },
  { value: 'open', label: '展开' }
]

const GROUP_COLLAPSE_OPTIONS: ReadonlyArray<SettingsChoicePopoverOption<GroupAutoCollapse>> = [
  { value: 'never', label: '从不' },
  { value: 'text-output', label: '正文开始输出后' },
  { value: 'turn-end', label: '整轮结束后' }
]

const TOOL_COLLAPSE_OPTIONS: ReadonlyArray<SettingsChoicePopoverOption<ToolAutoCollapse>> = [
  { value: 'never', label: '从不' },
  { value: 'tool-end', label: '工具完成后' },
  { value: 'turn-end', label: '整轮结束后' }
]

const REASONING_COLLAPSE_OPTIONS: ReadonlyArray<SettingsChoicePopoverOption<ReasoningAutoCollapse>> = [
  { value: 'never', label: '从不' },
  { value: 'reasoning-end', label: '思考结束后' },
  { value: 'turn-end', label: '整轮结束后' }
]

/** Agent `run_command` 使用哪个 shell（服务端偏好，随 PREF_KEYS 跨端同步） */
const COMMAND_SHELL_KEY = 'fizz.web.commandShell'
const readCommandShell = (): AgentCommandShell =>
  normalizePref(COMMAND_SHELL_KEY, readPref(COMMAND_SHELL_KEY)) as AgentCommandShell

function MessageFoldPreferenceRow<T extends string>({
  title,
  icon,
  defaultOpen,
  autoCollapse,
  autoCollapseOptions,
  onDefaultOpenChange,
  onAutoCollapseChange
}: {
  title: string
  icon: ReactNode
  defaultOpen: boolean
  autoCollapse: T
  autoCollapseOptions: ReadonlyArray<SettingsChoicePopoverOption<T>>
  onDefaultOpenChange: (open: boolean) => void
  onAutoCollapseChange: (value: T) => void
}) {
  const tr = useT()
  const autoCollapseLabel = autoCollapseOptions.find((option) => option.value === autoCollapse)?.label ?? ''
  return (
    <>
      <SettingsChoicePopover
        title={tr(title)}
        icon={icon}
        description={tr('默认状态')}
        valueLabel={tr(defaultOpen ? '展开' : '折叠')}
        value={defaultOpen ? 'open' : 'closed'}
        onSelect={(value) => onDefaultOpenChange(value === 'open')}
        options={FOLD_DEFAULT_OPTIONS.map((option) => ({ ...option, label: tr(option.label) }))}
      />
      <SettingsChoicePopover
        title={tr(title)}
        icon={icon}
        description={tr('自动折叠')}
        valueLabel={tr(autoCollapseLabel)}
        value={autoCollapse}
        onSelect={onAutoCollapseChange}
        options={autoCollapseOptions.map((option) => ({ ...option, label: tr(option.label) }))}
      />
    </>
  )
}

export function AiPreferencesTab({ app, subpage }: { app: AgentApp; subpage?: string }) {
  const tr = useT()
  const messageDisplayPrefs = useMessageDisplayPrefs()
  const saveMessageDisplay = (next: MessageDisplayPrefs): void => saveMessageDisplayPrefs(next)
  const [commandShell, setCommandShell] = useState<AgentCommandShell>(readCommandShell)
  useEffect(
    () => subscribePrefs(COMMAND_SHELL_KEY, () => setCommandShell(readCommandShell())),
    []
  )
  const selectCommandShell = (next: AgentCommandShell): void => {
    setCommandShell(next)
    writePref(COMMAND_SHELL_KEY, next)
  }
  /** 服务端检测到的可用 shell（与终端设置同一份清单） */
  const [shells, setShells] = useState<ShellDetectResult | null>(null)
  const { listTerminalShells } = app
  useEffect(() => {
    let cancelled = false
    void listTerminalShells()
      .then((result) => {
        if (!cancelled) setShells(result)
      })
      .catch(() => {
        if (!cancelled) setShells(null)
      })
    return () => {
      cancelled = true
    }
  }, [listTerminalShells])
  /**
   * Windows 开启命令沙箱时 Agent 的 shell 被后端强制成 PowerShell，这里同步锁定不可改
   * （与服务端 `resolveAgentShell` 的判定一致）。
   */
  const windowsSandboxLocked = app.sandboxMode === 'workspace-write' && shells?.platform === 'win32'
  const forcedShellLabel =
    shells?.shells.find((shell) => shell.id === 'pwsh')?.name ??
    shells?.shells.find((shell) => shell.id === 'powershell')?.name ??
    'PowerShell'
  const commandShellLabel =
    commandShell === 'auto'
      ? tr('自动（跟随平台）')
      : (shells?.shells.find((shell) => shell.id === commandShell)?.name ?? commandShell)
  /** 根页 + 四个钻取页：执行、上下文显示、上下文压缩、超时重试。 */
  const view = subpage === 'execution' || subpage === 'context' || subpage === 'compaction' || subpage === 'timeout'
    ? subpage
    : 'root'
  const nav = useSettingsNavigation()
  const subpageTitle =
    view === 'execution'
      ? tr('执行与工具')
      : view === 'context'
        ? tr('上下文与显示')
        : view === 'compaction'
          ? tr('上下文压缩')
          : tr('超时与重试')

  if (view === 'root') {
    return (
      <SettingsPage>
        <SettingsGroup
          title={tr('AI 通用')}
          footer={tr('这些设置只作用于 AI 的默认行为，不影响界面外观。')}
        >
          <SettingsRow
            icon={<Wrench className="size-3.5" />}
            title={tr('执行与工具')}
            description={tr('命令沙箱、工具并发、最大步数与防循环')}
            onClick={() => nav.openSubpage('execution', { title: tr('执行与工具') })}
          />
          <SettingsRow
            icon={<MessageSquareText className="size-3.5" />}
            title={tr('上下文与显示')}
            description={tr('消息展开、折叠与过程组显示')}
            onClick={() => nav.openSubpage('context', { title: tr('上下文与显示') })}
          />
          <SettingsRow
            icon={<Shrink className="size-3.5" />}
            title={tr('上下文压缩')}
            description={tr('Pi 摘要与输出长度上限')}
            onClick={() => nav.openSubpage('compaction', { title: tr('上下文压缩') })}
          />
          <SettingsRow
            icon={<Timer className="size-3.5" />}
            title={tr('超时与重试')}
            description={tr('审批超时、后台硬上限与模型重试')}
            onClick={() => nav.openSubpage('timeout', { title: tr('超时与重试') })}
          />
        </SettingsGroup>
      </SettingsPage>
    )
  }

  return (
    <SettingsPage>
      <SettingsInlineSubpageHeader
        title={subpageTitle}
        backLabel={tr('返回 AI 通用')}
      />
      {view === 'execution' && (
        <SettingsGroup title={tr('执行与工具')}>
          <SettingsChoicePopover
            title={tr('命令沙箱')}
            icon={<Box className="size-3.5" />}
            description={tr('只约束文件写入，不拦网络；缺后端时命令直接失败，请保持关闭')}
            valueLabel={app.sandboxMode === 'workspace-write' ? tr('仅工作区') : tr('关闭')}
            value={app.sandboxMode}
            onSelect={app.setSandboxMode}
            options={[
              { value: 'off', label: tr('关闭') },
              { value: 'workspace-write', label: tr('仅工作区') }
            ]}
          />
          {shells === null ? (
            <SettingsRow
              icon={<SquareTerminal className="size-3.5" />}
              title={tr('执行命令的 Shell')}
              description={tr('仅影响 AI 的 run_command，不改终端')}
              value={tr('检测中…')}
            />
          ) : windowsSandboxLocked ? (
            <SettingsRow
              icon={<SquareTerminal className="size-3.5" />}
              title={tr('执行命令的 Shell')}
              description={tr('Windows 文件沙箱下自动使用 PowerShell，不可修改')}
              value={tr(forcedShellLabel)}
            />
          ) : (
            <SettingsChoicePopover
              title={tr('执行命令的 Shell')}
              icon={<SquareTerminal className="size-3.5" />}
              description={tr('仅影响 AI 的 run_command，不改终端；选项来自服务端检测到的 shell')}
              valueLabel={tr(commandShellLabel)}
              value={commandShell}
              onSelect={selectCommandShell}
              options={[
                { value: 'auto', label: tr('自动（跟随平台）') },
                ...(shells?.shells ?? []).map((shell) => ({ value: shell.id, label: shell.name }))
              ]}
            />
          )}
          <SettingsRow
            icon={<Layers className="size-3.5" />}
            title={tr('工具调用并发')}
            description={(
              <>
                {tr('多出的排队；1 = 串行，默认')}{' '}
                {DEFAULT_TOOL_CALL_CONCURRENCY}{tr('，上限 10。')}
              </>
            )}
            trailing={(
              <span className="flex shrink-0 items-center gap-1.5">
                {/* 草稿态输入：删空不会回填，失焦才夹到 1–10（见 @fizz/ui/number-field） */}
                <NumberField
                  variant="muted"
                  value={app.toolCallConcurrency}
                  min={1}
                  max={10}
                  onValueChange={(next) => app.setToolCallConcurrency(next ?? DEFAULT_TOOL_CALL_CONCURRENCY)}
                  invalidHint={tr('需为 1–10 的整数，离开输入框会夹到最近的边界')}
                  aria-label={tr('工具调用并发')}
                  className="w-24 font-mono"
                />
                <span className="text-xs text-muted-foreground">{tr('个')}</span>
              </span>
            )}
          />
          <SettingsRow
            icon={<Footprints className="size-3.5" />}
            title={tr('工具调用最大步数')}
            description={(
              <>
                {tr('达到上限即停下这一轮；调大后成本随步数累加。默认')}{' '}
                {DEFAULT_MAX_STEPS}{tr('，上限')} {MAX_MAX_STEPS}
                {tr('。')}
              </>
            )}
            trailing={(
              <span className="flex shrink-0 items-center gap-1.5">
                <NumberField
                  variant="muted"
                  value={app.maxSteps}
                  min={MIN_MAX_STEPS}
                  max={MAX_MAX_STEPS}
                  onValueChange={(next) => app.setMaxSteps(next ?? DEFAULT_MAX_STEPS)}
                  invalidHint={tr('需为 {min}–{max} 的整数，离开输入框会夹到最近的边界', {
                    min: MIN_MAX_STEPS,
                    max: MAX_MAX_STEPS
                  })}
                  aria-label={tr('工具调用最大步数')}
                  className="w-24 font-mono"
                />
                <span className="text-xs text-muted-foreground">{tr('步')}</span>
              </span>
            )}
          />
        </SettingsGroup>
      )}

      {view === 'execution' && <LoopGuardSettingsGroup />}

      {view === 'context' && (
        <>
          <SettingsGroup title={tr('上下文与显示')}>
            <SettingsRow
              icon={<Shrink className="size-3.5" />}
              title={tr('上下文压缩')}
              description={tr('Pi 摘要与输出长度上限')}
              onClick={() => nav.openSubpage('compaction', { title: tr('上下文压缩') })}
            />
          </SettingsGroup>
          <SettingsGroup
            title={tr('消息展开与折叠')}
            description={tr('分别设置过程组、工具调用和思考内容的默认状态与自动折叠时机；过程组还可在正文开始输出后收起。')}
          >
            <MessageFoldPreferenceRow
              title={tr('过程组')}
              icon={<MessageSquareText className="size-3.5" />}
              defaultOpen={messageDisplayPrefs.group.defaultOpen}
              autoCollapse={messageDisplayPrefs.group.autoCollapse}
              autoCollapseOptions={GROUP_COLLAPSE_OPTIONS}
              onDefaultOpenChange={(defaultOpen) => saveMessageDisplay({
                ...messageDisplayPrefs,
                group: { ...messageDisplayPrefs.group, defaultOpen }
              })}
              onAutoCollapseChange={(autoCollapse) => saveMessageDisplay({
                ...messageDisplayPrefs,
                group: { ...messageDisplayPrefs.group, autoCollapse }
              })}
            />
            <MessageFoldPreferenceRow
              title={tr('工具调用')}
              icon={<Wrench className="size-3.5" />}
              defaultOpen={messageDisplayPrefs.tool.defaultOpen}
              autoCollapse={messageDisplayPrefs.tool.autoCollapse}
              autoCollapseOptions={TOOL_COLLAPSE_OPTIONS}
              onDefaultOpenChange={(defaultOpen) => saveMessageDisplay({
                ...messageDisplayPrefs,
                tool: { ...messageDisplayPrefs.tool, defaultOpen }
              })}
              onAutoCollapseChange={(autoCollapse) => saveMessageDisplay({
                ...messageDisplayPrefs,
                tool: { ...messageDisplayPrefs.tool, autoCollapse }
              })}
            />
            <MessageFoldPreferenceRow
              title={tr('思考内容')}
              icon={<Brain className="size-3.5" />}
              defaultOpen={messageDisplayPrefs.reasoning.defaultOpen}
              autoCollapse={messageDisplayPrefs.reasoning.autoCollapse}
              autoCollapseOptions={REASONING_COLLAPSE_OPTIONS}
              onDefaultOpenChange={(defaultOpen) => saveMessageDisplay({
                ...messageDisplayPrefs,
                reasoning: { ...messageDisplayPrefs.reasoning, defaultOpen }
              })}
              onAutoCollapseChange={(autoCollapse) => saveMessageDisplay({
                ...messageDisplayPrefs,
                reasoning: { ...messageDisplayPrefs.reasoning, autoCollapse }
              })}
            />
          </SettingsGroup>
        </>
      )}

      {view === 'compaction' && (
        <SettingsGroup
          title={tr('上下文压缩')}
          description={tr('上下文接近模型预留阈值时自动压缩较早历史；摘要由 Pi 生成，完整请求超出预算时保留原上下文并报告原因。')}
          footer={tr('摘要最大输出限制摘要长度；上下文预留与最近消息保留预算由 Pi 管理。')}
        >
          <SettingsRow
            icon={<MessageSquareText className="size-3.5" />}
            title={tr('摘要最大输出 token')}
            description={tr('压缩摘要允许输出的最大 token 数')}
            trailing={(
              <span className="flex shrink-0 items-center gap-1.5">
                <NumberField
                  variant="muted"
                  value={app.compactionMaxOutputTokens}
                  min={MIN_COMPACTION_MAX_OUTPUT_TOKENS}
                  max={MAX_COMPACTION_MAX_OUTPUT_TOKENS}
                  onValueChange={(next) =>
                    app.setCompactionMaxOutputTokens(next ?? DEFAULT_COMPACTION_MAX_OUTPUT_TOKENS)
                  }
                  invalidHint={tr('需为 {min}–{max} 的整数，离开输入框会夹到最近的边界', {
                    min: MIN_COMPACTION_MAX_OUTPUT_TOKENS,
                    max: MAX_COMPACTION_MAX_OUTPUT_TOKENS
                  })}
                  aria-label={tr('摘要最大输出 token')}
                  className="w-24 font-mono"
                />
                <span className="text-xs text-muted-foreground">token</span>
              </span>
            )}
          />
        </SettingsGroup>
      )}

      {view === 'timeout' && (
        <SettingsGroup title={tr('超时与重试')}>
          <SettingsRow
            icon={<Timer className="size-3.5" />}
            title={tr('命令审批超时')}
            description={tr('超时按拒绝处理；0 = 一直等待')}
            trailing={(
              <span className="flex shrink-0 items-center gap-1.5">
                <NumberField
                  variant="muted"
                  value={app.confirmTimeoutMin}
                  min={0}
                  onValueChange={(next) => app.setConfirmTimeoutMin(next ?? 0)}
                  invalidHint={tr('需为不小于 0 的整数（0 = 一直等待）')}
                  aria-label={tr('命令审批超时')}
                  className="w-24 font-mono"
                />
                <span className="text-xs text-muted-foreground">{tr('分钟')}</span>
              </span>
            )}
          />
          <SettingsRow
            icon={<Timer className="size-3.5" />}
            title={tr('后台命令硬上限')}
            description={(
              <>
                {tr('命令超时转后台后仍可继续运行；到达硬上限才终止整棵进程树。默认')}{' '}
                {DEFAULT_BACKGROUND_HARD_TIMEOUT_MIN} {tr('分钟，最长')} {MAX_BACKGROUND_HARD_TIMEOUT_MIN}{tr('。')}
              </>
            )}
            trailing={(
              <span className="flex shrink-0 items-center gap-1.5">
                <NumberField
                  variant="muted"
                  value={app.backgroundHardTimeoutMin}
                  min={MIN_BACKGROUND_HARD_TIMEOUT_MIN}
                  max={MAX_BACKGROUND_HARD_TIMEOUT_MIN}
                  onValueChange={(next) =>
                    app.setBackgroundHardTimeoutMin(next ?? DEFAULT_BACKGROUND_HARD_TIMEOUT_MIN)
                  }
                  invalidHint={tr('需为 {min}–{max} 的整数，离开输入框会夹到最近的边界', {
                    min: MIN_BACKGROUND_HARD_TIMEOUT_MIN,
                    max: MAX_BACKGROUND_HARD_TIMEOUT_MIN
                  })}
                  aria-label={tr('后台命令硬上限')}
                  className="w-24 font-mono"
                />
                <span className="text-xs text-muted-foreground">{tr('分钟')}</span>
              </span>
            )}
          />
          <SettingsRow
            icon={<RotateCcw className="size-3.5" />}
            title={tr('模型请求重试')}
            description={tr('0 = 不限；已跑完的工具步骤不会重跑')}
            trailing={(
              <span className="flex shrink-0 items-center gap-1.5">
                <NumberField
                  variant="muted"
                  value={app.maxRetries}
                  min={0}
                  onValueChange={(next) => app.setMaxRetries(next ?? 0)}
                  invalidHint={tr('需为不小于 0 的整数（0 = 不限）')}
                  aria-label={tr('模型请求重试')}
                  className="w-24 font-mono"
                />
                <span className="text-xs text-muted-foreground">{tr('次')}</span>
              </span>
            )}
          />
        </SettingsGroup>
      )}
    </SettingsPage>
  )
}
