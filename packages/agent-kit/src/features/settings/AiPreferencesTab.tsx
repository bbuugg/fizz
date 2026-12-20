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
 * 留在「通用」组里的：结束通知 / 屏幕常亮 / 语音输入静音超时 / 系统监控 / 远程访问 / 软件更新
 * （它们是宿主环境与提醒的事，不是 AI 的行为）。
 */
import {
  Box,
  Footprints,
  Layers,
  MessageSquareText,
  RotateCcw,
  Shrink,
  Timer
} from 'lucide-react'
import { NumberField } from '@fizz/ui/number-field'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import type { CommandSandboxMode } from '@fizz/contracts/types'
import {
  DEFAULT_BACKGROUND_HARD_TIMEOUT_MIN,
  DEFAULT_COMPACTION_MAX_OUTPUT_TOKENS,
  DEFAULT_COMPACTION_SAFETY_MARGIN,
  DEFAULT_COMPACTION_TARGET,
  DEFAULT_COMPACTION_THRESHOLD,
  DEFAULT_MAX_STEPS,
  DEFAULT_TOOL_CALL_CONCURRENCY,
  MAX_BACKGROUND_HARD_TIMEOUT_MIN,
  MAX_COMPACTION_MAX_OUTPUT_TOKENS,
  MAX_COMPACTION_SAFETY_MARGIN,
  MAX_COMPACTION_TARGET,
  MAX_COMPACTION_THRESHOLD,
  MAX_MAX_STEPS,
  MIN_BACKGROUND_HARD_TIMEOUT_MIN,
  MIN_COMPACTION_MAX_OUTPUT_TOKENS,
  MIN_COMPACTION_SAFETY_MARGIN,
  MIN_COMPACTION_TARGET,
  MIN_COMPACTION_THRESHOLD,
  MIN_MAX_STEPS
} from '@fizz/contracts'
import { Segmented, type SegmentedOption } from '@fizz/agent-kit/shared/components/Segmented'
import { SettingsSectionGroup } from '@fizz/ui/settings-navigation'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import {
  saveMessageDisplayPrefs,
  useMessageDisplayPrefs,
  type GroupAutoCollapse,
  type MessageDisplayPrefs,
  type ReasoningAutoCollapse,
  type ToolAutoCollapse
} from '@fizz/agent-kit/shared/lib/message-display-prefs'

const FOLD_DEFAULT_OPTIONS: ReadonlyArray<SegmentedOption<'closed' | 'open'>> = [
  { value: 'closed', label: '折叠' },
  { value: 'open', label: '展开' }
]

const GROUP_COLLAPSE_OPTIONS: ReadonlyArray<SegmentedOption<GroupAutoCollapse>> = [
  { value: 'never', label: '从不' },
  { value: 'text-output', label: '正文开始输出后' },
  { value: 'turn-end', label: '整轮结束后' }
]

const TOOL_COLLAPSE_OPTIONS: ReadonlyArray<SegmentedOption<ToolAutoCollapse>> = [
  { value: 'never', label: '从不' },
  { value: 'tool-end', label: '工具完成后' },
  { value: 'turn-end', label: '整轮结束后' }
]

const REASONING_COLLAPSE_OPTIONS: ReadonlyArray<SegmentedOption<ReasoningAutoCollapse>> = [
  { value: 'never', label: '从不' },
  { value: 'reasoning-end', label: '思考结束后' },
  { value: 'turn-end', label: '整轮结束后' }
]

function MessageFoldPreferenceRow<T extends string>({
  title,
  defaultOpen,
  autoCollapse,
  autoCollapseOptions,
  onDefaultOpenChange,
  onAutoCollapseChange
}: {
  title: string
  defaultOpen: boolean
  autoCollapse: T
  autoCollapseOptions: ReadonlyArray<SegmentedOption<T>>
  onDefaultOpenChange: (open: boolean) => void
  onAutoCollapseChange: (value: T) => void
}) {
  const tr = useT()
  return (
    // 三列均分：名称 / 默认状态 / 自动折叠，各占 1/3（窄屏 `<sm` 上下堆叠）
    <div className="grid gap-3 rounded-lg border border-border/60 p-3 sm:grid-cols-3 sm:items-center">
      <div className="text-sm font-medium">{tr(title)}</div>
      <div className="space-y-1.5">
        <p className="text-xs text-muted-foreground">{tr('默认状态')}</p>
        <Segmented
          ariaLabel={tr('{name}默认状态', { name: tr(title) })}
          value={defaultOpen ? 'open' : 'closed'}
          onChange={(value) => onDefaultOpenChange(value === 'open')}
          options={FOLD_DEFAULT_OPTIONS}
        />
      </div>
      <div className="space-y-1.5">
        <p className="text-xs text-muted-foreground">{tr('自动折叠')}</p>
        <Segmented
          ariaLabel={tr('{name}自动折叠时机', { name: tr(title) })}
          value={autoCollapse}
          onChange={onAutoCollapseChange}
          options={autoCollapseOptions}
        />
      </div>
    </div>
  )
}

export function AiPreferencesTab({ app }: { app: AgentApp }) {
  const tr = useT()
  const messageDisplayPrefs = useMessageDisplayPrefs()
  const saveMessageDisplay = (next: MessageDisplayPrefs): void => saveMessageDisplayPrefs(next)

  return (
    <div className="space-y-6">
      <SettingsSectionGroup title={tr('执行与工具')}>
      <section className="space-y-2">
        <div className="flex items-center gap-1.5 text-sm font-medium">
          <Box className="size-3.5" />
          {tr('命令沙箱')}
        </div>
        <p className="text-xs leading-4 text-muted-foreground">
          {tr('只约束文件写入，不拦网络；缺后端时命令直接失败，请保持关闭')}
        </p>
        <Segmented<CommandSandboxMode>
          ariaLabel={tr('命令沙箱')}
          value={app.sandboxMode}
          onChange={app.setSandboxMode}
          options={[
            { value: 'off', label: tr('关闭') },
            { value: 'workspace-write', label: tr('仅工作区') }
          ]}
        />
      </section>

      <section className="space-y-2">
        <div className="flex items-center gap-1.5 text-sm font-medium">
          <Layers className="size-3.5" />
          {tr('工具调用并发')}
        </div>
        <p className="text-xs leading-4 text-muted-foreground">
          {tr('多出的排队；1 = 串行，默认')}{' '}
          {DEFAULT_TOOL_CALL_CONCURRENCY}{tr('，上限 10。')}
        </p>
        <div className="flex items-center gap-2">
          {/* 草稿态输入：删空不会回填，失焦才夹到 1–10（见 @fizz/ui/number-field） */}
          <NumberField
            variant="muted"
            value={app.toolCallConcurrency}
            min={1}
            max={10}
            onValueChange={(next) => app.setToolCallConcurrency(next ?? DEFAULT_TOOL_CALL_CONCURRENCY)}
            invalidHint={tr('需为 1–10 的整数，离开输入框会夹到最近的边界')}
            aria-label={tr('工具调用并发')}
            className="w-28 font-mono"
          />
          <span className="text-xs text-muted-foreground">{tr('个')}</span>
        </div>
      </section>

      <section className="space-y-2">
        <div className="flex items-center gap-1.5 text-sm font-medium">
          <Footprints className="size-3.5" />
          {tr('工具调用最大步数')}
        </div>
        <p className="text-xs leading-4 text-muted-foreground">
          {tr('达到上限即停下这一轮；调大后成本随步数累加。默认')}{' '}
          {DEFAULT_MAX_STEPS}{tr('，上限')} {MAX_MAX_STEPS}
          {tr('。')}
        </p>
        <div className="flex items-center gap-2">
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
            className="w-28 font-mono"
          />
          <span className="text-xs text-muted-foreground">{tr('步')}</span>
        </div>
      </section>

      </SettingsSectionGroup>

      <SettingsSectionGroup title={tr('上下文与显示')}>
      <section className="space-y-2">
        <div className="flex items-center gap-1.5 text-sm font-medium">
          <Shrink className="size-3.5" />
          {tr('上下文压缩')}
        </div>
        <p className="text-xs leading-4 text-muted-foreground">
          {tr('达到触发阈值时压缩较早历史；只有完整请求估算达到目标预算才会采用摘要，否则保留原上下文并报告原因。')}
        </p>
        <p className="text-xs leading-4 text-muted-foreground">
          {tr('压缩目标不会高于触发阈值；预算包含固定提示开销与估算安全余量。')}
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <p className="text-xs text-muted-foreground">{tr('触发阈值（窗口占比）')}</p>
            <div className="flex items-center gap-2">
              <NumberField
                variant="muted"
                value={app.compactionThreshold}
                min={MIN_COMPACTION_THRESHOLD}
                max={MAX_COMPACTION_THRESHOLD}
                onValueChange={(next) =>
                  app.setCompactionThreshold(next ?? DEFAULT_COMPACTION_THRESHOLD)
                }
                invalidHint={tr('需为 {min}–{max} 的整数，离开输入框会夹到最近的边界', {
                  min: MIN_COMPACTION_THRESHOLD,
                  max: MAX_COMPACTION_THRESHOLD
                })}
                aria-label={tr('压缩触发阈值')}
                className="w-28 font-mono"
              />
              <span className="text-xs text-muted-foreground">%</span>
            </div>
          </div>
          <div className="space-y-1.5">
            <p className="text-xs text-muted-foreground">{tr('压缩后目标（窗口占比）')}</p>
            <div className="flex items-center gap-2">
              <NumberField
                variant="muted"
                value={app.compactionTarget}
                min={MIN_COMPACTION_TARGET}
                max={MAX_COMPACTION_TARGET}
                onValueChange={(next) =>
                  app.setCompactionTarget(next ?? DEFAULT_COMPACTION_TARGET)
                }
                invalidHint={tr('需为 {min}–{max} 的整数，离开输入框会夹到最近的边界', {
                  min: MIN_COMPACTION_TARGET,
                  max: MAX_COMPACTION_TARGET
                })}
                aria-label={tr('压缩后目标（窗口占比）')}
                className="w-28 font-mono"
              />
              <span className="text-xs text-muted-foreground">%</span>
            </div>
          </div>
          <div className="space-y-1.5">
            <p className="text-xs text-muted-foreground">{tr('摘要最大输出 token')}</p>
            <div className="flex items-center gap-2">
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
                className="w-28 font-mono"
              />
              <span className="text-xs text-muted-foreground">token</span>
            </div>
          </div>
          <div className="space-y-1.5">
            <p className="text-xs text-muted-foreground">{tr('估算安全余量')}</p>
            <div className="flex items-center gap-2">
              <NumberField
                variant="muted"
                value={app.compactionSafetyMargin}
                min={MIN_COMPACTION_SAFETY_MARGIN}
                max={MAX_COMPACTION_SAFETY_MARGIN}
                onValueChange={(next) =>
                  app.setCompactionSafetyMargin(next ?? DEFAULT_COMPACTION_SAFETY_MARGIN)
                }
                invalidHint={tr('需为 {min}–{max} 的整数，离开输入框会夹到最近的边界', {
                  min: MIN_COMPACTION_SAFETY_MARGIN,
                  max: MAX_COMPACTION_SAFETY_MARGIN
                })}
                aria-label={tr('估算安全余量')}
                className="w-28 font-mono"
              />
              <span className="text-xs text-muted-foreground">token</span>
            </div>
          </div>
        </div>
      </section>

      <section className="space-y-3">
        <div className="flex items-center gap-1.5 text-sm font-medium">
          <MessageSquareText className="size-3.5" />
          {tr('消息展开与折叠')}
        </div>
        <div className="space-y-2">
          <MessageFoldPreferenceRow
            title="过程组"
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
            title="工具调用"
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
            title="思考内容"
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
        </div>
      </section>

      </SettingsSectionGroup>

      <SettingsSectionGroup title={tr('超时与重试')}>
      <section className="space-y-2">
        <div className="flex items-center gap-1.5 text-sm font-medium">
          <Timer className="size-3.5" />
          {tr('命令审批超时')}
        </div>
        <p className="text-xs leading-4 text-muted-foreground">
          {tr('超时按拒绝处理；0 = 一直等待')}
        </p>
        <div className="flex items-center gap-2">
          <NumberField
            variant="muted"
            value={app.confirmTimeoutMin}
            min={0}
            onValueChange={(next) => app.setConfirmTimeoutMin(next ?? 0)}
            invalidHint={tr('需为不小于 0 的整数（0 = 一直等待）')}
            aria-label={tr('命令审批超时')}
            className="w-28 font-mono"
          />
          <span className="text-xs text-muted-foreground">
            {tr('分钟')}{app.confirmTimeoutMin === 0 ? tr('（不超时）') : ''}
          </span>
        </div>
      </section>

      <section className="space-y-2">
        <div className="flex items-center gap-1.5 text-sm font-medium">
          <Timer className="size-3.5" />
          {tr('后台命令硬上限')}
        </div>
        <p className="text-xs leading-4 text-muted-foreground">
          {tr('命令超时转后台后仍可继续运行；到达硬上限才终止整棵进程树。默认')}{' '}
          {DEFAULT_BACKGROUND_HARD_TIMEOUT_MIN} {tr('分钟，最长')} {MAX_BACKGROUND_HARD_TIMEOUT_MIN}{tr('。')}
        </p>
        <div className="flex items-center gap-2">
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
            className="w-28 font-mono"
          />
          <span className="text-xs text-muted-foreground">{tr('分钟')}</span>
        </div>
      </section>

      <section className="space-y-2">
        <div className="flex items-center gap-1.5 text-sm font-medium">
          <RotateCcw className="size-3.5" />
          {tr('模型请求重试')}
        </div>
        <p className="text-xs leading-4 text-muted-foreground">
          {tr('0 = 不限；已跑完的工具步骤不会重跑')}
        </p>
        <div className="flex items-center gap-2">
          <NumberField
            variant="muted"
            value={app.maxRetries}
            min={0}
            onValueChange={(next) => app.setMaxRetries(next ?? 0)}
            invalidHint={tr('需为不小于 0 的整数（0 = 不限）')}
            aria-label={tr('模型请求重试')}
            className="w-28 font-mono"
          />
          <span className="text-xs text-muted-foreground">
            {tr('次')}{app.maxRetries === 0 ? tr('（不限制）') : ''}
          </span>
        </div>
      </section>
      </SettingsSectionGroup>
    </div>
  )
}
