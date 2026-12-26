/**
 * 模型选择器右侧的「选项」列：ACP agent 的**会话级配置**。
 *
 * 两块内容，顺序固定：
 * 1. **模式**（`category: 'mode'`）—— 以前是输入框上方那颗独立的 pill，
 *    现在并进这一列：改模型和改模式是同一件事的两面，放一起少一次来回；
 * 2. **其它 configOptions**（`permission mode` / `sandbox` / `multitask` 这类）—— 语义由
 *    agent 定义，客户端不猜、不翻译，agent 给什么名字就显示什么。
 *
 * **ACP 二级里这一列常驻**，宽度不随内容伸缩：有些模型本来就没有任何 configOptions，
 * 若按内容决定列在不在，切换模型时整块列表会先胀后缩、闪一下。所以列框始终立着，
 * 没有配置项时内容区留空。
 *
 * 展开选项列才请求能力。配置来源与提交时机由 sessionAcp 统一决定。
 */
import { ChevronDown, SlidersHorizontal, TriangleAlert } from 'lucide-react'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { toast } from 'sonner'
import type { AcpConfigOptionState } from '@fizz/contracts/types'
import type { AcpAgentView } from '@fizz/contracts/agent-api'
import { Switch } from '@fizz/ui/switch'
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from '@fizz/ui/empty'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { Loader } from '@fizz/agent-kit/shared/ai-elements/loader'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { resolveAcpOptionCurrent } from '@fizz/agent-kit/shared/lib/acp-options'

/** 一行：名字在上、当前值在下；select 行内展开候选，boolean 就地切换 */
function OptionRow({
  option,
  current,
  disabled,
  expanded,
  onExpand,
  onClose,
  onPick,
}: {
  option: AcpConfigOptionState
  current: string | boolean | null
  disabled: boolean
  expanded: boolean
  onExpand: () => void
  onClose: () => void
  onPick: (value: string | boolean) => void
}) {
  const t = useT()
  const choicesId = `acp-option-choices-${useId()}`
  const rowRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const row = rowRef.current
    if (!expanded || !row) return
    row.scrollIntoView({ block: 'nearest' })
    // 等到 click 再收起，避免按下时列表回缩，把原本要点的下一行移走。
    const closeOutside = (event: MouseEvent) => {
      if (!event.composedPath().includes(row)) onClose()
    }
    row.ownerDocument.addEventListener('click', closeOutside, true)
    return () => row.ownerDocument.removeEventListener('click', closeOutside, true)
  }, [expanded, onClose])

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
    <div
      ref={rowRef}
      className="min-w-0 shrink-0"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !expanded) return
        event.stopPropagation()
        triggerRef.current?.focus()
        onClose()
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        title={option.description ?? option.name}
        aria-expanded={expanded}
        aria-controls={expanded ? choicesId : undefined}
        onClick={expanded ? onClose : onExpand}
        className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm hover:bg-accent focus-visible:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
      >
        <span className="flex min-w-0 flex-1 flex-col">
          <span id={`${choicesId}-label`} className="truncate text-xs text-muted-foreground">{option.name}</span>
          <span className="truncate">{selected?.name ?? value ?? t('未设置')}</span>
        </span>
        <ChevronDown
          aria-hidden
          className={cn('size-3.5 shrink-0 text-muted-foreground motion-safe:transition-transform', expanded && 'rotate-180')}
        />
      </button>
      {expanded && (
        <ul id={choicesId} role="list" aria-labelledby={`${choicesId}-label`} className="mt-0.5 space-y-0.5 pl-2.5">
          {choices.map((choice) => (
            <li key={choice.value}>
              <button
                type="button"
                disabled={disabled}
                title={choice.description ?? choice.name}
                aria-current={choice.value === value}
                className={cn(
                  'block min-h-8 w-full cursor-pointer truncate rounded-md px-2.5 text-left text-sm disabled:cursor-not-allowed disabled:opacity-50 pointer-coarse:min-h-10',
                  choice.value === value ? 'bg-foreground/10' : 'hover:bg-foreground/5',
                )}
                onClick={() => {
                  triggerRef.current?.focus()
                  onPick(choice.value)
                }}
              >
                {choice.name}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export function AcpOptionsPanel({ app, agent }: { app: AgentApp; agent: AcpAgentView }) {
  const t = useT()
  const [expandedOption, setExpandedOption] = useState<string | null>(null)
  const closeOptions = useCallback(() => setExpandedOption(null), [])
  const state = app.acpFor(agent.id)
  const { modes, thought, modeValue, thoughtValue, options, values, loading, error, disabled, needsProbe, probe } = state
  const busy = loading || needsProbe

  useEffect(() => { void probe?.() }, [probe])

  const modeChoices = (modes?.available ?? []).map((mode) => ({
    value: mode.id,
    name: mode.name ?? mode.id,
    ...(mode.description ? { description: mode.description } : {}),
  }))

  const thoughtChoices = (thought?.options ?? []).map((option) => ({
    value: option.value,
    name: option.name,
    ...(option.description ? { description: option.description } : {}),
  }))

  // 同一帧内的连点也要拦住；切换会话或模型后不锁住新配置。
  const pendingThought = useRef(new Set<string>())
  const [savingThoughts, setSavingThoughts] = useState<ReadonlySet<string>>(new Set())
  const pickThought = async (value: string | boolean): Promise<void> => {
    const key = state.key
    if (disabled || typeof value !== 'string' || pendingThought.current.has(key) ||
        !thoughtChoices.some(choice => choice.value === value)) return
    pendingThought.current.add(key)
    setSavingThoughts(new Set(pendingThought.current))
    try {
      const res = await state.setThought(value)
      if (!res.ok) toast.error(t('切换思考档失败：{error}', { error: res.error ?? t('未知错误') }))
    } catch (err) {
      toast.error(t('切换思考档失败：{error}', { error: err instanceof Error ? err.message : t('未知错误') }))
    } finally {
      pendingThought.current.delete(key)
      setSavingThoughts(new Set(pendingThought.current))
    }
  }

  const pickMode = (value: string | boolean): void => {
    if (typeof value !== 'string') return
    void state.setMode(value)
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
    void state.setOption(option.configId, value)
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

  const rowProps = (key: string, current: string | boolean | null, pick: (value: string | boolean) => void) => ({
    current,
    disabled,
    expanded: expandedOption === key,
    onExpand: () => setExpandedOption(key),
    onClose: closeOptions,
    onPick: (value: string | boolean) => {
      closeOptions()
      if (value !== current) pick(value)
    },
  })

  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      onKeyDown={(event) => {
        // Tab 到其它行后，Escape 仍先收起候选。保留按钮原生激活，避免 Enter 误选左列模型。
        if (event.key === 'Escape' && expandedOption) {
          event.stopPropagation()
          closeOptions()
          return
        }
        if (event.key !== 'Escape' && event.key !== 'Tab') event.stopPropagation()
      }}
    >
      {/* 与左列搜索框外壳同一档内边距（`px-2 py-1` + `h-8`），两边标题才会齐平 */}
      <div className="shrink-0 px-2 py-1">
        <div className="flex h-8 items-center px-2.5 text-xs font-medium text-muted-foreground">
          {t('选项')}
        </div>
      </div>
      <div className="no-scrollbar flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto overscroll-contain px-2 pt-1 pb-1.5">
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
            {modes && modeChoices.length > 0 ? (
              <OptionRow
                option={{
                  configId: modes.configId,
                  name: modes.name ?? t('模式'),
                  kind: 'select',
                  current: modeValue,
                  options: modeChoices,
                }}
                {...rowProps(`mode-${agent.id}-${modes.configId}`, modeValue, pickMode)}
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
                {...rowProps(`thought-${agent.id}`, thoughtValue, pickThought)}
                disabled={disabled || savingThoughts.has(state.key)}
              />
            ) : null}
            {(modeChoices.length > 0 || thoughtChoices.length > 0) && options.length > 0 ? (
              <div className="mx-2 my-1 border-t border-border/60" />
            ) : null}
            {options.map((option) => (
              <OptionRow
                key={option.configId}
                option={option}
                {...rowProps(
                  `option-${agent.id}-${option.configId}`,
                  resolveAcpOptionCurrent(option, values),
                  (value) => pickOption(option, value),
                )}
              />
            ))}
          </>
        )}
      </div>
    </div>
  )
}
