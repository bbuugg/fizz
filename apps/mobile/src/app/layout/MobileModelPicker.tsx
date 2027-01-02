/**
 * 模型 / 后端选择器 —— **受控版**：只吃 props，完全不知道 `AgentApp` 的存在。
 *
 * 从 `ModelSelect`（会话详情那颗 pill）里抽出来的，动机与工作区 / MCP / 浏览器那几颗
 * 完全一样（它们原来都挤在一个 `pickers.tsx` 里，现在各占一个文件）：**同一个控件只留
 * 一份实现**。定时任务表单要的就是会话详情这一颗 —— 分组、行尾设置齿轮、ACP 白名单、
 * 「跟随 agent 默认」这些行为一个都不能少；此前那边用的是一层平铺的 `ModelPill`，
 * 两边看着就是两个功能。
 *
 * 分工：
 * - 本文件：渲染 + 交互，`value` / `onChange` / 清单全从 props 进；
 * - `ModelSelect`（会话详情）：把 `app` 里的数据灌进来，再补自己的副作用
 *   （写 `chatTarget`、按工作区限制后端）；
 * - `TriggerEditDialog`（定时任务）：把表单自己的局部状态灌进来。
 *
 * ## 会话桌面端并排展示 Agent、模型与选项，窄屏和其它入口按两级展示
 *
 * 一级把「跑什么」列清楚：**内置 Agent** + 每个外部 Agent（ACP）。
 * 点一项进二级，看它下面的模型；二级左上角「返回」回一级重选。
 *
 * 这比原来「一个面板里铺满所有配置的模型」少一层噪音：模型动辄几十个，
 * 一级只回答「用哪个 agent」，二级才回答「用它的哪个模型」。
 *
 * 锁定工作区时只列允许的 Agent 和对应收藏。运行中切换 Agent 在下一条消息生效。
 *
 * ## 搜索
 *
 * 一级**不设搜索框**：条目本来就少（内置 + 几个 ACP），先把「用哪个 agent」看全；
 * 二级的搜索框紧贴在 agent 名下面，按模型名 / 模型值（内置还带配置名）筛。
 * 进 / 出二级都会清空搜索词，免得上一次的过滤条件带到另一层去。
 *
 * ## 设置入口
 *
 * 二级标题行尾挂一枚齿轮，按当前组跳到对应的设置页（内置 → AI 模型，ACP → 外部 Agent）。
 * 一级不再放配置入口（用户要求去掉底部那两行）。
 */
import { Ban, Bot, ChevronLeft, RefreshCw, Settings, SlidersHorizontal, Star } from 'lucide-react'
import { favoriteKey, filterModelSections, toggleModelFavorite, useModelFavorites } from '@fizz/agent-kit/features/chat/model-favorites'
import type {
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
  ReactNode
} from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CommandList } from '@fizz/ui/command'
import { Popover, PopoverTrigger } from '@fizz/ui/popover'
import { Dialog, DialogTrigger } from '@fizz/ui/dialog'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@fizz/ui/tabs'
import { IconTip } from '@fizz/agent-kit/shared/components/IconTip'
import { closeActiveTooltip, Tooltip, TooltipContent, TooltipTrigger } from '@fizz/ui/tooltip'
import { TOUCH_MENU_TRIGGER_CLASS } from '@fizz/ui/touch-menu'
import {
  PickerFooter,
  PickerItem,
  PickerLabel,
  PickerList,
  VirtualPickerList,
  PickerNote,
  PickerPanel,
  PickerSearch
} from '@fizz/ui/picker-panel'
import type { AgentBackend } from '@fizz/workspace/model-settings'
import { DEFAULT_CONTEXT_WINDOW, findModelEntry, modelContextWindow } from '@fizz/workspace/model-settings'
import type { AcpAgentView } from '@fizz/acp'
import type { ModelView } from '@fizz/workspace'
import appLogo from '@fizz/agent-kit/shared/assets/logo.png'
import { AcpAgentIcon } from '@fizz/agent-kit/shared/components/AcpAgentIcon'
import { CHAT_PILL } from '@fizz/agent-kit/features/chat/composer'
import { needsAcpModelLoad, type AcpModelLoadError } from '@fizz/agent-kit/shared/lib/acp-models'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { cn, formatContextWindow } from '@fizz/agent-kit/shared/lib/utils'
import { t } from '@fizz/i18n'

/**
 * 「用哪个后端 / 哪份配置 / 哪个模型」。与 `AgentApp['chatTarget']` 同一形状（刻意）：
 * 会话详情那边直接透传，不做转换。
 */
export interface ModelTarget {
  backend: AgentBackend
  configId?: string
  modelId?: string
}

/** 二级面板代表的那个「agent」：内置 agent，或某个外部 ACP agent */
type PickerGroup = { kind: 'favorites' } | { kind: 'builtin' } | { kind: 'acp'; agentId: string }

/**
 * 把目标解析成给人看的标签；**目标已失效返回 `null`**（配置 / agent / 模型被删）。
 *
 * 失效时**不回退**到清单第一项：让用户自己重选，而不是替他挑一个从没选过的模型
 * （与 `chatTarget` 的「不自动预选」同一条规矩）。
 */
export function modelTargetLabel(
  models: ModelView[],
  acpAgents: AcpAgentView[],
  target: ModelTarget | null,
  withProvider = true
): string | null {
  if (!target?.configId) return null
  if (target.backend === 'acp') {
    const agent = acpAgents.find((a) => a.id === target.configId)
    if (!agent) return null
    const model = agent.models?.find((m) => m.value === target.modelId)
    if (withProvider) return model ? `${agent.name} · ${model.name}` : agent.name
    return model ? model.name : agent.name
  }
  const config = models.find((m) => m.id === target.configId)
  if (!config) return null
  const entry = findModelEntry(config.models, target.modelId)
  if (!entry) return null
  const name = entry.name || entry.id
  return withProvider ? `${config.name} · ${name}` : name
}

/** 二级里的一行（小标题不进这里：它们不是可选项） */
interface PickerRow {
  /** cmdk 的 value，全局唯一：配置 id 与 agent id 不同域，带前缀防撞 */
  key: string
  label: string
  /** 行尾次要信息（内置模型显示上下文窗口：圆环的分母就是它） */
  hint?: string
  title?: string
  /** 悬停气泡：只在需要看完整 id / 描述的行上给（触屏由 Tooltip 的 allowTouch 放行） */
  tip?: ReactNode
  active: boolean
  /** 搜索文本：把小标题也拼进来，敲配置名 / Agent 名也能搜到它下面的模型 */
  search: string
  target: ModelTarget
}

/** 内置模型的一个分段：配置名 + 它下面的模型 */
interface PickerSection {
  key: string
  name: string
  rows: PickerRow[]
}

/** 模型配置拍平为标题 / 模型行，测量与窗口计算复用 UI 虚拟列表。 */
function DesktopModels({ sections, showLabels, renderRow }: {
  sections: PickerSection[]
  showLabels: boolean
  renderRow: (row: PickerRow, source: string) => ReactNode
}) {
  const selectedKey = sections.flatMap(section => section.rows).find(row => row.active)?.key ?? null
  const entries = useMemo(() => {
    const entries: { key: string; section: PickerSection; row?: PickerRow }[] = []
    for (const section of sections) {
      if (showLabels) {
        entries.push({ key: `section:${section.key}`, section })
      }
      for (const row of section.rows) {
        entries.push({ key: row.key, section, row })
      }
    }
    return entries
  }, [sections, showLabels])
  return (
    <CommandList
      data-model-scroll=""
      className="min-h-0 max-h-none flex-1 overscroll-contain px-2 pt-1 pb-2"
      onScroll={() => {
        closeActiveTooltip()
      }}
    >
      <VirtualPickerList items={entries} getItemKey={entry => entry.key} scrollToKey={selectedKey}
        estimateSize={entry => entry.row ? 32 : 24} initialHeight={400} overscan={4}
        scrollSelector="[data-model-scroll]" renderItem={({ section, row }) => row
          ? renderRow(row, section.name)
          : <PickerLabel key={section.key} className="h-6 pt-1.5 pb-0.5 font-normal">{section.name}</PickerLabel>
        } />
    </CommandList>
  )
}

/**
 * 二级标题：返回箭头 + 组图标 + 组名（+ 行尾的设置齿轮）。
 *
 * 没有直接复用 `PickerLabel`：返回箭头要放在**最左**、且在 truncate 文本之外，
 * 它和品牌图标不是同一层语义。
 */
function PickerGroupHeader({
  icon,
  label,
  action,
  onBack,
  centered = false
}: {
  icon?: ReactNode
  label: string
  action?: ReactNode
  onBack?: () => void
  centered?: boolean
}) {
  return (
    <div className={cn(
      'relative flex min-h-14 items-center gap-1 px-4 pt-3 pb-2 text-base font-medium text-foreground',
      centered && 'justify-end'
    )}>
      {onBack ? (
        <button
          type="button"
          aria-label={t('返回')}
          title={t('返回')}
          onClick={onBack}
          className="-ml-2 flex size-10 shrink-0 items-center justify-center rounded-xl transition-colors hover:bg-foreground/10 hover:text-foreground"
        >
          <ChevronLeft className="size-5" />
        </button>
      ) : null}
      {icon ? <span className="-ml-1 flex size-4 shrink-0 items-center justify-center [&_svg]:size-4">{icon}</span> : null}
      <span className={cn('min-w-0 flex-1 truncate leading-6', centered && 'absolute inset-x-14 text-center')}>{label}</span>
      {action ? <span className="flex shrink-0 items-center gap-0 [&_button]:relative [&_button]:flex [&_button]:size-9 [&_button]:items-center [&_button]:justify-center [&_button]:rounded-xl [&_button_svg]:size-4">{action}</span> : null}
    </div>
  )
}

/** 手机端行高与模型行一致（含右侧收藏星标的高度），避免 Agent 列表比模型列表更紧。 */
const PICKER_ROW_CLASS = 'min-h-9'

export interface ModelPickerProps {
  /** 宽屏会话输入框并排展示 Agent、模型和选项。 */
  desktopColumns?: boolean
  /** 设置 →「AI 模型」里的配置清单 */
  models: ModelView[]
  /** 设置 →「外部 Agent」里配好的 ACP agent 清单 */
  acpAgents: AcpAgentView[]
  /** 当前选中的目标；`null` = 还没选 */
  value: ModelTarget | null
  onChange: (next: ModelTarget) => void
  /**
   * acp 会话绑定的那个 agent：二级只显示它的模型，**其它 agent 一律不出现**。
   * 不传 = 没锁到某个具体 agent（内置会话 / 还没建会话）。
   */
  lockedAgent?: AcpAgentView
  /** 直接进入 lockedAgent 的二级（未指定时为内置模型），不允许返回一级。 */
  agentLocked?: boolean
  /** 一级是否显示外部 Agent（ACP）。 */
  showAcp?: boolean
  /** 触发器上是否带「配置名 · 」前缀（默认不带，只有模型名 —— 位置窄） */
  showProvider?: boolean
  /** 还没选 / 目标失效时触发器上的文案 */
  emptyLabel?: string
  /** 还没选时触发器的 tooltip（选了就显示完整目标） */
  emptyTitle?: string
  /**
   * 提供后一级列表顶部显示「不启用」项；选中时回调（用于「这一项就是开关」的设置）。
   * 只在两级面板的一级显示，锁定 agent 后不可用。
   */
  onClear?: () => void
  /** 「不启用」项文案；缺省用内置文案 */
  clearLabel?: string
  /**
   * 模型没单独配上下文窗口时的兜底值（`app.defaultContextWindow`）。
   * 不传就按 `DEFAULT_CONTEXT_WINDOW` 显示 —— 只是给人看的参考数字。
   */
  defaultContextWindow?: number
  /** 打开设置里某个分组的入口；不传则整颗齿轮不渲染 */
  onOpenSettings?: (tab: 'models' | 'acp') => void
  /**
   * 拉取某个 ACP agent 的模型清单（模型选择器首次进入该 agent 时自动调，刷新按钮传
   * `force`）。实现方负责探测并**落盘**，失败返回一行结论 + 可选排查细节（成功 `null`）。
   *
   * 不传 = 不加载（只显示已经存下来的清单）—— 终端助手面板不接 ACP，就不传。
   */
  onLoadAcpModels?: (
    agentId: string,
    force?: boolean
  ) => Promise<AcpModelLoadError | null>
  /**
   * 内置模型的附加区块：宽屏会话放在右列，其余入口固定在底部。
   *
   * 目前只有会话输入框的 `ModelSelect` 用它放「思考强度 / 上下文窗口」，
   * 定时任务表单 / 终端助手面板不传 —— 那些地方没有这个设置。
   *
   * ⚠️ 只在**内置模型二级**渲染：一级在选 agent、ACP 二级是外部 agent 的清单，
   * 把内置模型的设置挂在那些地方会被理解成「对当前 agent 也生效」。
   */
  footer?: ReactNode
  /**
   * 选中一项后是否自动关闭面板。默认 `true`。
   *
   * 输入框里的选择器传 `false`：底部挂着思考强度，选完模型还要接着调档位，
   * 一选就关会让用户每次都重新打开。
   */
  closeOnSelect?: boolean
  /**
   * 二级（某个 ACP agent 的模型列表）右侧的附加列。
   *
   * 用来放这个 agent 广告的其它 configOptions（permission mode / sandbox / multitask
   * 这类）；返回 `null` 时右列不占位置。内置二级不调用 —— 那些配置只属于外部 agent。
   */
  asideForAcpAgent?: (agent: AcpAgentView) => ReactNode
}

export function ModelPicker({
  desktopColumns = false,
  models,
  acpAgents,
  value,
  onChange,
  lockedAgent,
  agentLocked = false,
  showAcp = true,
  showProvider = false,
  emptyLabel,
  emptyTitle,
  onClear,
  clearLabel,
  defaultContextWindow = DEFAULT_CONTEXT_WINDOW,
  onOpenSettings,
  onLoadAcpModels,
  footer,
  closeOnSelect = true,
  asideForAcpAgent
}: ModelPickerProps) {
  // 订阅语言：下面所有 t() 都是渲染期求值的
  useT()
  const isMobile = true
  const columns = desktopColumns && !isMobile
  const favorites = useModelFavorites()
  const [open, setOpen] = useState(false)
  /** 搜索词：只活在一次打开 / 这一层里（进二级、关面板都清空） */
  const [query, setQuery] = useState('')
  const keyword = query.trim().toLowerCase()
  /** 当前进到哪个二级组；`null` = 停在一级。锁定时由 `lockedGroup` 接管 */
  const [group, setGroup] = useState<PickerGroup | null>(() => columns ? groupOfTarget() : null)
  /**
   * 手机上「选项」是否占满列表区。
   *
   * 窄屏放不下左右两列，右列会挤掉模型列表，所以手机改成**一个入口切换两个视图**：
   * header 右侧的「选项」按钮把列表换成配置项，返回箭头切回列表。桌面仍是右列常驻。
   */
  const [mobileAsideOpen, setMobileAsideOpen] = useState(false)

  const lockedGroup: PickerGroup | null = agentLocked
    ? lockedAgent
      ? { kind: 'acp', agentId: lockedAgent.id }
      : { kind: 'builtin' }
    : null
  // 宽屏没有单独的一级。没有选择或正在浏览的 Agent 被删除时，只展示内置清单，不写回目标。
  const inFavorites = desktopColumns && group?.kind === 'favorites'
  const requestedGroup = inFavorites ? group : lockedGroup ?? group
  const activeAcpAgent =
    showAcp && requestedGroup?.kind === 'acp'
      ? acpAgents.find((a) => a.id === requestedGroup.agentId) ?? null
      : null
  const activeGroup: PickerGroup | null = columns && !activeAcpAgent && !inFavorites
    ? { kind: 'builtin' } : requestedGroup
  const atLevel2 = inFavorites || activeGroup?.kind === 'builtin' || activeAcpAgent != null

  /** 正在拉模型清单的 agent id（同一时刻最多一个在转） */
  const [loadingAcp, setLoadingAcp] = useState<string | null>(null)
  /** 拉取失败的原因（按 agent id；重开面板或再次刷新时清掉） */
  const [acpLoadErrors, setAcpLoadErrors] = useState<Record<string, AcpModelLoadError>>({})
  const activeAcpLoadError = activeAcpAgent ? acpLoadErrors[activeAcpAgent.id] : undefined

  /**
   * 拉一次某个 agent 的模型清单。`force` = 刷新按钮；非强制时已有 `models` 字段
   * 就直接跳过 —— 打开面板不该每次都起一个外部 agent 进程。
   *
   * 失败只记在本地：这里不弹全局 toast（选择器正开着，就地显示更近）。
   */
  const loadAcp = useCallback(
    (agent: AcpAgentView, force: boolean): void => {
      if (!onLoadAcpModels) return
      if (!force && !needsAcpModelLoad(agent)) return
      setLoadingAcp(agent.id)
      setAcpLoadErrors((prev) => {
        if (prev[agent.id] === undefined) return prev
        const next = { ...prev }
        delete next[agent.id]
        return next
      })
      void onLoadAcpModels(agent.id, force).then((error) => {
        setLoadingAcp((current) => (current === agent.id ? null : current))
        if (error) setAcpLoadErrors((prev) => ({ ...prev, [agent.id]: error }))
      })
    },
    [onLoadAcpModels]
  )

  /**
   * 进入某个 ACP agent 的二级时自动拉一次（`models` 缺失 = 新加的 / 老数据）。
   *
   * 失败**不自动重试**：依赖里只有 agent 对象与回调，失败后它们不变，不会打转；
   * 关掉重开面板会再试，或者点标题行尾的刷新。
   */
  useEffect(() => {
    if (!open || !activeAcpAgent) return
    if (!needsAcpModelLoad(activeAcpAgent)) return
    loadAcp(activeAcpAgent, false)
  }, [open, activeAcpAgent, loadAcp])

  /** 触发器上显示的短标签（`null` = 没选或目标失效 → 用 `emptyLabel`） */
  const shortLabel = modelTargetLabel(models, acpAgents, value, showProvider)
  const fullLabel = modelTargetLabel(models, acpAgents, value, true)
  const triggerLabel = shortLabel ?? emptyLabel ?? t('选择 Agent')

  /** 选中目标是 ACP 时对应的 agent（触发器上要显示它在列表里那颗品牌图标） */
  const selectedAcpAgent =
    value?.backend === 'acp' && value.configId
      ? acpAgents.find((agent) => agent.id === value.configId) ?? null
      : null

  /** 选中即写回；`closeOnSelect === false` 时留着面板（底部思考强度要能接着调） */
  const pick = (next: ModelTarget): void => {
    onChange(next)
    if (closeOnSelect) setOpen(false)
  }

  /**
   * 打开面板时该落在哪一层：**跟着当前选中的目标走**。
   *
   * 选完模型关掉面板、再打开时要回到刚才那份清单（接着换模型），而不是每次都退回
   * 「选哪个 Agent」重来一遍。目标已失效（配置 / agent 被删）或还没选过 → 一级。
   * 锁定时 `lockedGroup` 会接管，这里算出来的值不起作用。
   */
  function groupOfTarget(): PickerGroup | null {
    if (!value?.configId) return null
    if (value.backend === 'builtin') return { kind: 'builtin' }
    if (value.backend !== 'acp') return null
    return acpAgents.some((agent) => agent.id === value.configId)
      ? { kind: 'acp', agentId: value.configId }
      : null
  }

  /** 进二级 / 退回一级：都清掉搜索词，别把上一层的过滤条件带过去 */
  const beforeFavorites = useRef<PickerGroup | null>(null)
  const enterGroup = (next: PickerGroup): void => {
    if (next.kind === 'favorites') beforeFavorites.current = activeGroup
    setGroup(next)
    setQuery('')
    setMobileAsideOpen(false)
  }
  const leaveGroup = (): void => {
    setGroup(inFavorites ? beforeFavorites.current : null)
    setQuery('')
    setMobileAsideOpen(false)
  }

  /** 打开设置里对应的分组：面板先关（设置是弹窗，留着它只会压在新弹窗下面） */
  const openSettings = (tab: 'models' | 'acp'): void => {
    if (!onOpenSettings) return
    setOpen(false)
    onOpenSettings(tab)
  }

  /** 二级标题行尾的设置齿轮（配置入口永远可达） */
  const gear = (tab: 'models' | 'acp'): ReactNode => {
    if (!onOpenSettings) return null
    const label = t('打开设置 → {tab}', {
      tab: tab === 'models' ? t('AI 模型') : t('外部 Agent（ACP）')
    })
    return (
      <button
        type="button"
        title={label}
        aria-label={label}
        onClick={(event) => {
          event.stopPropagation()
          openSettings(tab)
        }}
        className="rounded p-0.5 transition-colors hover:bg-foreground/10 hover:text-foreground"
      >
        <Settings className="size-3.5" />
      </button>
    )
  }

  /**
   * 一级标题行尾的设置入口。
   *
   * 一级同时含内置 Agent 与各外部 Agent，没有「当前组」可对应，所以落在设置首页
   * （AI 模型）—— 设置弹窗自带导航，要配外部 Agent 在那里切一下即可。
   */
  const settingsEntry = (): ReactNode => {
    if (!onOpenSettings) return null
    return (
      <button
        type="button"
        title={t('打开设置')}
        aria-label={t('打开设置')}
        onClick={(event) => {
          event.stopPropagation()
          openSettings('models')
        }}
        className="rounded p-0.5 transition-colors hover:bg-foreground/10 hover:text-foreground"
      >
        <Settings className="size-3.5" />
      </button>
    )
  }

  /** 二级标题行尾的刷新（ACP）：强制重新探测模型清单 */
  const refreshAcp = (agent: AcpAgentView): ReactNode => {
    if (!onLoadAcpModels) return null
    const loading = loadingAcp === agent.id
    const label = loading ? t('正在重新加载模型清单…') : t('重新加载模型清单')
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-label={label}
            aria-disabled={loading}
            onClick={(event) => {
              event.stopPropagation()
              if (loading) return
              loadAcp(agent, true)
            }}
            className="rounded p-0.5 transition-colors hover:bg-foreground/10 hover:text-foreground aria-disabled:opacity-50"
          >
            <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} />
          </button>
        </TooltipTrigger>
        <TooltipContent side="top">{label}</TooltipContent>
      </Tooltip>
    )
  }

  /** 内置模型：按配置分段（二级里给模型列表用） */
  const allowBuiltin = !agentLocked || !lockedAgent
  const showBuiltin = atLevel2 && !activeAcpAgent && allowBuiltin
  const builtinSections = useMemo(() => {
    const result: PickerSection[] = []
    if (!showBuiltin) return result
    for (const config of models) {
      if (!config.models?.length) continue
      const rows: PickerRow[] = config.models.map(({ id: modelId, name, contextWindow }) => ({
        key: favoriteKey('builtin', config.id, modelId),
        label: name || modelId,
        hint: formatContextWindow(modelContextWindow(contextWindow, defaultContextWindow)),
        title: modelId,
        active: value?.backend === 'builtin' && value.configId === config.id && value.modelId === modelId,
        search: `${config.name} ${name || ''} ${modelId}`.toLowerCase(),
        target: { backend: 'builtin', configId: config.id, modelId }
      }))
      result.push({ key: `builtin:${config.id}`, name: config.name, rows })
    }
    return result
  }, [showBuiltin, models, defaultContextWindow, value?.backend, value?.configId, value?.modelId])

  /**
   * 某个 agent 下面能选什么（二级）：
   * - 没锁（`locked` 为 false）= 先「跟随 agent 默认」，再接它的白名单模型；
   * - 锁了且**挑过白名单** = 只有那些模型（必须具体选一个，「跟随默认」不出现）；
   * - 锁了但没挑白名单 = 只有一个状态：「跟随 agent 默认」。
   */
  const acpRowsOf = (agent: AcpAgentView, locked: boolean): PickerRow[] => {
    const agentModels = agent.models ?? []
    const rows: PickerRow[] = []
    if (!locked || !agentModels.length) {
      const label = t('跟随 agent 默认')
      rows.push({
        key: favoriteKey('acp', agent.id),
        label,
        active:
          value?.backend === 'acp' && value.configId === agent.id && !value.modelId,
        search: `${agent.name} ${label} 默认`.toLowerCase(),
        target: { backend: 'acp', configId: agent.id }
      })
    }
    for (const model of agentModels) {
      // 空串 / 纯空白的描述不占一行：agent 有时会广告一个只有空白的 description
      const tipValue = model.value.trim()
      const tipDescription = model.description?.trim()
      rows.push({
        key: favoriteKey('acp', agent.id, model.value),
        label: model.name,
        ...(tipValue || tipDescription
          ? {
              tip: (
                <>
                  {tipValue ? <div className="break-all font-mono">{tipValue}</div> : null}
                  {tipDescription ? (
                    // tooltip 是反色底（bg-foreground / text-background）：这里不能再用
                    // text-muted-foreground（那是给普通底色用的灰），会糊得看不清；
                    // 用透明度压一档即可（与其它 tooltip 的次要行同一做法）
                    <div className="mt-0.5 text-pretty opacity-80">{tipDescription}</div>
                  ) : null}
                </>
              )
            }
          : {}),
        active:
          value?.backend === 'acp' &&
          value.configId === agent.id &&
          value.modelId === model.value,
        search: `${agent.name} ${model.name} ${model.value}`.toLowerCase(),
        target: { backend: 'acp', configId: agent.id, modelId: model.value }
      })
    }
    return rows
  }

  /**
   * agent 的图标：预设 agent 用品牌图标，认不出的（自定义 agent）由 `AcpAgentIcon`
   * 回落到通用 Bot —— 与设置页、会话列表保持一致。
   */
  const presetIcon = (agent: AcpAgentView, className = 'size-4'): ReactNode => (
    <AcpAgentIcon presetId={agent.preset} command={agent.command} className={className} />
  )

  /** 内置 Agent 的图标：用应用自己的 logo（与顶栏品牌同一份资产） */
  const builtinIcon = (size = 'size-4'): ReactNode => (
    <img
      src={appLogo}
      alt=""
      aria-hidden
      className={`${size} shrink-0 rounded-[3px] object-contain`}
    />
  )

  /** 触发器左侧：选中的 ACP agent 用它在那份清单里的品牌图标，否则走 Bot / logo */
  const triggerIcon = selectedAcpAgent
    ? presetIcon(selectedAcpAgent, 'size-3.5')
    : null

  /** 一级：内置 Agent 的文案（触发器、标题、一级条目共用） */
  const builtinLabel = t('内置 Agent')
  const builtinOnly = agentLocked && !showAcp
  const searchLabel = builtinOnly || columns ? t('搜索模型') : t('搜索模型 / Agent')

  // 只从可用清单取收藏，不主动探测其它 Agent，也不让收藏绕过工作区或锁定限制。
  const allowedAgents = !showAcp ? [] : agentLocked ? (lockedAgent ? [lockedAgent] : []) : acpAgents
  const sections = inFavorites ? [
    ...builtinSections,
    ...allowedAgents.map((agent) => ({
      key: `acp:${agent.id}`, name: `${agent.name}（ACP）`,
      rows: acpRowsOf(agent, agentLocked),
    })),
  ] : builtinSections
  const visibleSections = filterModelSections(sections, keyword, inFavorites ? favorites : undefined)

  /** 二级：当前 ACP agent 的模型行 */
  const level2AcpRows =
    activeAcpAgent != null
      ? acpRowsOf(activeAcpAgent, Boolean(agentLocked && lockedAgent)).filter(
          (row) => !keyword || row.search.includes(keyword)
        )
      : []

  /**
   * 行的可读名：需要看完整 id / 描述的行（ACP 模型）用气泡包住。
   *
   * 触屏用**长按**打开（不是点按——点按是选中模型）：
   * - `allowTouch` 只让组件在触屏上渲染出来，Radix 的触发器本身还会忽略 touch 指针
   *   （`pointerType === 'touch'` 直接 return），所以必须自己控制 `open`；
   * - 按住约 450ms 打开气泡，并在随后的一小段窗口里忽略 Radix 的自动关闭 ——
   *   抬手会依次触发 pointerleave / click，不拦的话气泡立刻被关掉，只能看到一闪；
   * - 长按之后的这一次 click 要**吃掉**（只查看，不选中）；手指移动超过阈值（列表滚动）
   *   就取消长按。
   */
  const [tipKey, setTipKey] = useState<string | null>(null)
  const tipHoldUntil = useRef(0)
  const pressTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pressStart = useRef<{ x: number; y: number } | null>(null)
  const longPressedKey = useRef<string | null>(null)
  const clearPress = (): void => {
    if (pressTimer.current !== null) {
      clearTimeout(pressTimer.current)
      pressTimer.current = null
    }
  }
  useEffect(() => clearPress, [])

  const touchTipHandlers = (
    row: PickerRow
  ): {
    onPointerDown: (event: ReactPointerEvent<HTMLSpanElement>) => void
    onPointerMove: (event: ReactPointerEvent<HTMLSpanElement>) => void
    onPointerUp: () => void
    onPointerCancel: () => void
    onPointerLeave: () => void
    onClickCapture: (event: ReactMouseEvent<HTMLSpanElement>) => void
    onContextMenu: (event: ReactMouseEvent<HTMLSpanElement>) => void
  } => ({
    onPointerDown: (event) => {
      if (event.pointerType !== 'touch') return
      clearPress()
      longPressedKey.current = null
      // 换一行重新按：上一行还挂着的气泡先收掉，别等到新气泡出来才换
      setTipKey(null)
      pressStart.current = { x: event.clientX, y: event.clientY }
      pressTimer.current = setTimeout(() => {
        pressTimer.current = null
        longPressedKey.current = row.key
        // 抬手前后 Radix 会连续要求关闭，留一个窗口让用户看清
        tipHoldUntil.current = Date.now() + 1500
        setTipKey(row.key)
      }, 450)
    },
    onPointerMove: (event) => {
      if (event.pointerType !== 'touch' || !pressStart.current) return
      const dx = event.clientX - pressStart.current.x
      const dy = event.clientY - pressStart.current.y
      // 手指在列表上滑动 = 滚动，不该算长按
      if (Math.hypot(dx, dy) > 10) clearPress()
    },
    onPointerUp: clearPress,
    onPointerCancel: clearPress,
    onPointerLeave: clearPress,
    onClickCapture: (event) => {
      if (longPressedKey.current !== row.key) return
      longPressedKey.current = null
      // 长按只为看 id：这一下不要顺带选中模型
      event.preventDefault()
      event.stopPropagation()
    },
    onContextMenu: (event) => {
      // 长按在移动端会招来系统菜单 / 文本选择，这里一并压掉
      if (longPressedKey.current === row.key) event.preventDefault()
    }
  })

  const rowLabel = (row: PickerRow): ReactNode =>
    row.tip ? (
      <Tooltip
        allowTouch
        /*
         * **只在触屏长按那张「按住看完整 id」时受控**（`tipKey` 命中），其余时候传 `undefined`
         * 让它回到非受控 —— 鼠标悬停完全交给 `Tooltip` 自己管。
         *
         * 之前是全程 `open={tipKey === row.key}`：受控后每次划过一行都要走一遍
         * setState → 上一行 `open=false` 进退场动画、新一行再开，快速扫动时就会看到
         * 一片气泡叠着。设置里「拉取模型」那个弹窗的行提示是非受控的，所以一直没问题。
         */
        open={tipKey === row.key ? true : undefined}
        onOpenChange={(next) => {
          // 打开一律交给非受控路径（鼠标悬停 / 长按定时器各自负责），这里只处理「关闭」
          if (next) return
          if (Date.now() < tipHoldUntil.current) return
          setTipKey(null)
        }}
      >
        <TooltipTrigger asChild>
          <span className={cn(TOUCH_MENU_TRIGGER_CLASS, 'block truncate')} {...touchTipHandlers(row)}>
            {row.label}
          </span>
        </TooltipTrigger>
        <TooltipContent side="top" align="start" className="max-w-80 text-left text-pretty">
          {row.tip}
        </TooltipContent>
      </Tooltip>
    ) : (
      row.label
    )

  const renderRow = (row: PickerRow, source: string): ReactNode => {
    const starred = favorites.has(row.key)
    return (
      <PickerItem
        key={row.key}
        className={columns ? 'h-8' : PICKER_ROW_CLASS}
        value={row.key}
        title={row.title}
        hint={row.hint}
        active={row.active}
        reserveCheck={!columns}
        hoverAction={desktopColumns ? (
          <button
            type="button"
            aria-pressed={starred}
            aria-label={t('收藏模型「{name}」', { name: `${source} · ${row.label}` })}
            title={starred ? t('取消收藏') : t('收藏模型')}
            className={cn(
              'pointer-events-auto flex size-6 items-center justify-center rounded-md focus-visible:opacity-100',
              starred ? 'text-primary' : 'text-muted-foreground',
            )}
            onKeyDown={(event) => {
              if (event.key !== 'Escape' && event.key !== 'Tab') event.stopPropagation()
            }}
            onClick={(event) => {
              event.stopPropagation()
              toggleModelFavorite(row.key)
            }}
          >
            <Star aria-hidden className={cn('size-4', starred && 'fill-current')} />
          </button>
        ) : undefined}
        onSelect={() => pick(row.target)}
      >
        {rowLabel(row)}
      </PickerItem>
    )
  }

  const renderSection = (section: PickerSection): ReactNode => (
    <div key={section.key}>
      <PickerLabel className="pt-1.5 pb-0.5 font-normal">{section.name}</PickerLabel>
      {section.rows.map((row) => renderRow(row, section.name))}
    </div>
  )

  /** 一级没有搜索框：焦点落在列表容器上，方向键 / 回车才继续由 cmdk 接管 */
  const levelOneRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (open && !atLevel2) levelOneRef.current?.focus()
  }, [open, atLevel2])

  const level2Acp = activeGroup?.kind === 'acp'
  const level2Label = inFavorites ? t('收藏') : activeAcpAgent ? `${activeAcpAgent.name}（ACP）` : builtinLabel
  const optionsAgent = inFavorites ? selectedAcpAgent : activeAcpAgent
  const aside = optionsAgent && asideForAcpAgent ? asideForAcpAgent(optionsAgent) : null

  /**
   * `PickerPanel` 的 key（切换组时整块重挂载，见下面那段注释）。
   *
   * **只在打开期间更新，关场里冻住**：Base UI 关闭浮层时会把节点留到退场动画结束，
   * 此时工作区或选中分组仍可能变化。key 一变，正在退场的 Popup 就被整个换成新节点，新节点从全不透明
   * 重新播退场动画：用户看到的是「面板又弹了一下才消失」（点发送时最明显 —— 外点关闭
   * 与开跑是同一拍）。下一次打开本来就是重新挂载，key 在那一帧更新不会多出第二次动画。
   */
  const groupKey = activeGroup?.kind === 'acp' ? `acp:${activeGroup.agentId}` : activeGroup?.kind ?? 'level1'
  const railRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (open && columns) railRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [open, columns, groupKey])
  // 宽屏切换时保留浮层、Agent 栏的滚动位置和焦点，只重置模型清单。
  const panelKey = columns ? 'columns' : groupKey
  const panelKeyRef = useRef(panelKey)
  if (open) panelKeyRef.current = panelKey

  const wrapColumns = (command: ReactNode): ReactNode => {
    const selected = inFavorites
      ? sections.some((section) => section.rows.some((row) => row.active && favorites.has(row.key)))
      : activeAcpAgent ? selectedAcpAgent?.id === activeAcpAgent.id : value?.backend === 'builtin' && !!value.modelId
    const hint = t('选择模型后可调整选项')
    const options = selected ? (optionsAgent ? aside : footer) : null
    const content = (
      <>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {command}
          {!optionsAgent && (
            <div className="shrink-0 px-3 py-2">
              {options || <div className="text-center text-xs text-muted-foreground">{hint}</div>}
            </div>
          )}
          <div className="flex h-10 shrink-0 items-center gap-2 px-3 text-xs text-muted-foreground">
            <span className="min-w-0 flex-1 truncate">{level2Label}</span>
            {activeAcpAgent && refreshAcp(activeAcpAgent)}
            {gear(optionsAgent ? 'acp' : 'models')}
          </div>
        </div>
        {optionsAgent && (
          <div className="flex min-h-0 w-56 shrink-0 flex-col border-l border-border">
            {options || (
              <div className="flex flex-1 flex-col items-center justify-center gap-2 px-4 text-center text-xs text-muted-foreground">
                <SlidersHorizontal aria-hidden className="size-5" />
                {hint}
              </div>
            )}
          </div>
        )}
      </>
    )
    const agents = [
      { key: 'favorites', label: t('收藏'), icon: <Star aria-hidden className="size-5" />, group: { kind: 'favorites' } as const },
       ...(allowBuiltin ? [{ key: 'builtin', label: builtinLabel, icon: builtinIcon('size-5'), group: { kind: 'builtin' } as const }] : []),
       ...allowedAgents.map((agent) => ({
         key: `acp:${agent.id}`, label: agent.name, icon: presetIcon(agent, 'size-5.5 [&_svg]:size-full!'),
        group: { kind: 'acp', agentId: agent.id } as const,
      })),
    ]
    return (
      <Tabs
        orientation="vertical"
        className="min-h-0 flex-1 gap-0"
        value={groupKey}
        onValueChange={(key) => {
          const next = agents.find((agent) => agent.key === key)
          if (next) enterGroup(next.group)
        }}
      >
        <div ref={railRef} className="no-scrollbar w-14 shrink-0 overflow-x-hidden overflow-y-auto overscroll-contain border-r border-border bg-muted/30">
          <TabsList variant="line" aria-label={t('选择 Agent')} activateOnFocus={false} className="flex w-full gap-1 p-2">
            {agents.map((agent) => (
              <IconTip key={agent.key} label={agent.label} side="right">
                <TabsTrigger
                  value={agent.key}
                  aria-label={agent.label}
                  className={cn(
                    'h-10 flex-none rounded-lg p-0 text-muted-foreground transition-colors group-data-vertical/tabs:justify-center',
                    'after:rounded-full after:bg-transparent aria-selected:after:border-r-2 aria-selected:after:border-primary',
                    'group-data-vertical/tabs:after:inset-y-2 group-data-vertical/tabs:after:-right-1.5',
                  )}
                >
                  <span className="flex size-8 items-center justify-center">{agent.icon}</span>
                </TabsTrigger>
              </IconTip>
            ))}
          </TabsList>
        </div>
        <TabsContent value={groupKey} aria-label={level2Label} tabIndex={-1} className="flex min-h-0 min-w-0">{content}</TabsContent>
      </Tabs>
    )
  }

  const handleOpenChange = (next: boolean): void => {
    setOpen(next)
    // 打开时落在当前目标所在的那一层；关闭时保留动画中的内容。
    if (next) setGroup(groupOfTarget())
    setQuery('')
    setMobileAsideOpen(false)
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        {/* 手写 button（不是 Select）：样式与结构都走 CHAT_PILL —— 前置图标、箭头大小 / 颜色
            必须和另外两个 pill 对齐 */}
        <button
          type="button"
          aria-label={builtinOnly ? t('选择模型') : t('选择后端')}
          title={fullLabel ?? emptyTitle ?? t('这一轮用哪个模型 / 哪个外部 Agent（下一轮生效）')}
          className={CHAT_PILL}
        >
          {/* 选中 ACP agent 时用它在那份清单里的品牌图标；内置模型用应用 logo；未选时用 Bot */}
          {triggerIcon ??
            (value?.backend === 'builtin' && shortLabel ? (
              builtinIcon('size-3.5')
            ) : (
              <Bot className="size-3.5 shrink-0 text-muted-foreground" />
            ))}
          {/* 选中目标可能是「配置 · 模型」这种长名：截断时靠 title 看全 */}
          <span className="truncate" title={fullLabel ?? triggerLabel}>
            {triggerLabel}
          </span>
        </button>
      </DialogTrigger>
      <PickerPanel
        drawer={isMobile}
        drawerTitle={builtinOnly ? t('选择模型') : t('选择后端')}
        commandDefaultValue={(level2Acp ? level2AcpRows : visibleSections.flatMap((section) => section.rows)).find((row) => row.active)?.key}
        // 切换组时整块重挂载：`useHeightTransition` 首帧不动画，高度直接落到新内容，
        // 不会出现「一级高度 → 空列表 → 加载完的列表」两段动画叠在一起（看着就是闪）。
        // ⚠️ 用冻结的 key（见 `panelKeyRef`）：关场里不能再换，否则退场动画会重播一遍
        key={panelKeyRef.current}
        side="top"
        align="end"
        sideOffset={6}
        collisionPadding={8}
        // 内置模型只占两栏，外部 Agent 另加 14rem 的选项栏。
        className={columns
          ? cn('h-[25rem]', optionsAgent ? 'w-[37rem]' : 'w-[23rem]')
          : cn('transition-[width] duration-150 ease-out', aside && 'md:w-[32rem]')}
        wrapCommand={columns ? wrapColumns : undefined}
        header={
          columns ? null : atLevel2 ? (
            // 二级：agent 名（+ 返回 / 设置）固定在面板最上方，搜索框紧贴在它下面
            <PickerGroupHeader
              icon={
                inFavorites ? <Star aria-hidden className="size-3.5" />
                  : activeAcpAgent ? presetIcon(activeAcpAgent) : builtinIcon('size-3.5')
              }
              label={level2Label}
              action={
                <span className="flex items-center gap-0">
                  {isMobile && desktopColumns && !inFavorites && !mobileAsideOpen && (
                    <button
                      type="button"
                      aria-label={t('收藏')}
                      className="flex size-8 items-center justify-center rounded-md hover:bg-foreground/10"
                      onClick={() => enterGroup({ kind: 'favorites' })}
                    >
                      <Star aria-hidden className="size-4" />
                    </button>
                  )}
                  {/* 手机：右列放不下，改成一个入口切到「选项」视图（返回箭头切回列表） */}
                  {isMobile && aside && !mobileAsideOpen ? (
                    <button
                      type="button"
                      aria-label={t('选项')}
                      title={t('选项')}
                      onClick={() => setMobileAsideOpen(true)}
                      className="rounded p-0.5 transition-colors hover:bg-foreground/10 hover:text-foreground"
                    >
                      <SlidersHorizontal className="size-3.5" />
                    </button>
                  ) : null}
                  {level2Acp ? (
                    <>
                      {activeAcpAgent ? refreshAcp(activeAcpAgent) : null}
                      {gear('acp')}
                    </>
                  ) : (
                    gear('models')
                  )}
                </span>
              }
              onBack={
                isMobile && mobileAsideOpen && aside
                  ? () => setMobileAsideOpen(false)
                  : agentLocked && !inFavorites
                    ? undefined
                    : leaveGroup
              }
            />
          ) : (
            <PickerGroupHeader label={t('选择 Agent')} action={settingsEntry()} centered />
          )
        }
        footer={
          // 底部区块只属于**内置模型**的二级（思考强度 / 上下文窗口）：一级在选 agent、
          // ACP 二级看的是外部 agent 的清单，把内置模型的设置挂在那里会误导成「它对这个
          // agent 也生效」。ACP 的配置走右侧列（`asideForAcpAgent`）。
          !columns && footer && (activeGroup?.kind === 'builtin' || (inFavorites && value?.backend === 'builtin')) ? (
            <PickerFooter className="px-3">{footer}</PickerFooter>
          ) : undefined
        }
      >
        {atLevel2 ? (
          isMobile && mobileAsideOpen && aside ? (
            // 手机：选项视图占满列表区（返回箭头切回模型列表）
            <div className="flex min-h-0 flex-1 flex-col">{aside}</div>
          ) : (
          <div className="flex min-h-0 flex-1 flex-col md:flex-row">
            <div className={cn('flex min-h-0 min-w-0 flex-1 flex-col', columns ? 'pt-1' : 'md:w-72 md:flex-none')}>
              <PickerSearch
                // 桌面端进二级即可打字；手机上不聚焦（软键盘会把面板顶到键盘底下）
                autoFocus={!isMobile}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={searchLabel}
                aria-label={searchLabel}
              />
              {/* 保持模型结果区的基础高度；筛选只剩一两项时面板不应突然塌得过矮。 */}
              {columns && !activeAcpLoadError && (level2Acp ? level2AcpRows.length : visibleSections.length) ? (
                <DesktopModels
                  key={JSON.stringify([groupKey, keyword])}
                  sections={level2Acp ? [{ key: groupKey, name: level2Label, rows: level2AcpRows }] : visibleSections}
                  showLabels={!level2Acp}
                  renderRow={renderRow}
                />
              ) : (
              <PickerList key={groupKey} scrollToCurrent className={columns ? 'pt-1' : 'min-h-32'}>
                {level2Acp ? (
                  <>
                    {activeAcpLoadError && (
                      <PickerNote title={activeAcpLoadError.detail}>
                        {activeAcpLoadError.detail
                          ? activeAcpLoadError.message
                          : t('模型清单加载失败：{error}', { error: activeAcpLoadError.message })}
                      </PickerNote>
                    )}
                    {level2AcpRows.length ? (
                      level2AcpRows.map((row) => renderRow(row, level2Label))
                    ) : activeAcpAgent &&
                      loadingAcp !== activeAcpAgent.id &&
                      !acpLoadErrors[activeAcpAgent.id] ? (
                      <PickerNote>
                        {keyword ? t('没有匹配的模型') : t('它没有可选的模型')}
                      </PickerNote>
                    ) : null}
                  </>
                ) : visibleSections.length ? (
                  visibleSections.map(renderSection)
                ) : (
                  <PickerNote>
                    {keyword ? t('没有匹配的模型') : inFavorites ? t('点击模型右侧的星标即可收藏') : t('还没有模型配置')}
                  </PickerNote>
                )}
              </PickerList>
              )}
            </div>
            {aside && !isMobile && !columns ? (
              // 右列自己滚：高度跟左列列表走
              <div className="flex min-h-0 w-56 shrink-0 flex-col border-l border-border/70 bg-muted/40">
                {aside}
              </div>
            ) : null}
          </div>
          )
        ) : (
          /*
            一级不设搜索框：只回答「用哪个 agent」，条目本来就少（内置 + 几个 ACP）。
            容器可聚焦，打开面板时把焦点落进来，方向键 / 回车仍按 cmdk 那一套走。
          */
          <div
            ref={levelOneRef}
            tabIndex={-1}
            className="flex min-h-0 flex-1 flex-col outline-none"
          >
            {/* 顶部标题由 PickerPanel 的 header 槽提供，列表本身不再补上边距 */}
            <PickerList className="pb-2">
              {isMobile && desktopColumns && (
                <PickerItem
                  icon={<Star aria-hidden />}
                  value="group:favorites"
                  className={PICKER_ROW_CLASS}
                  onSelect={() => enterGroup({ kind: 'favorites' })}
                >
                  {t('收藏')}
                </PickerItem>
              )}
              {onClear && (
                <PickerItem
                  icon={<Ban aria-hidden />}
                  value="group:none"
                  active={value === null}
                  onSelect={() => {
                    onClear()
                    if (closeOnSelect) setOpen(false)
                  }}
                  className={PICKER_ROW_CLASS}
                >
                  {clearLabel ?? t('不启用')}
                </PickerItem>
              )}
              {/* ---- 一级：一条平铺清单（内置 Agent + 各 ACP agent，不再分两组） ---- */}
              <PickerItem
                icon={builtinIcon()}
                value="group:builtin"
                className={PICKER_ROW_CLASS}
                active={value?.backend === 'builtin'}
                hint={
                  value?.backend === 'builtin'
                    ? modelTargetLabel(models, acpAgents, value, false) ?? undefined
                    : undefined
                }
                onSelect={() => enterGroup({ kind: 'builtin' })}
              >
                {builtinLabel}
              </PickerItem>

              {showAcp ? (
                acpAgents.map((agent) => {
                  const active = value?.backend === 'acp' && value.configId === agent.id
                  return (
                    <PickerItem
                      key={agent.id}
                      icon={presetIcon(agent)}
                      value={`group:acp:${agent.id}`}
                      className={PICKER_ROW_CLASS}
                      active={active}
                      hint={
                        active
                          ? modelTargetLabel(models, acpAgents, value, false) ?? undefined
                          : undefined
                      }
                      onSelect={() => enterGroup({ kind: 'acp', agentId: agent.id })}
                    >
                      {agent.name}
                    </PickerItem>
                  )
                })
              ) : null}
            </PickerList>
          </div>
        )}
      </PickerPanel>
    </Dialog>
  )
}
