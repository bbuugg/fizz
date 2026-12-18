/**
 * 会话行的图标槽（侧栏右下角）：**ACP 身份 + 等待 / 后台状态**。
 *
 * 类型：内置 Agent **不画身份图标**（右下角那格空着）；外部 ACP agent 用品牌图标。
 * 运行态**盖在类型之上**（优先级从高到低）：后台忙（转圈：重载 / 分叉）
 * → 在等确认（盾牌问号）→ 在等回答（问号气泡）→ 正在跑（可选的打字气泡）→ 停下来就什么都不画。
 * 侧栏把「正在跑」单独放进时间位（脑电波），所以关闭这一档，右下角保留身份 / 等待 / 后台忙。
 * 「在等用户」优先于「在跑」：这时正卡住不动，画成在跑会让人以为还在干活。
 * 「后台忙」的转圈带 `IconTip`，提示必须说清**正在做什么**（不能是通用的「Loader」）。
 *
 * 为什么抽成组件：标签页（`features/panel-contributions/tab-meta.tsx`）与侧栏各要画一遍同一套映射，
 * 各写一套就一定会漂 —— 一边是机器人图标、在跑还有气泡，另一边却恒画
 * `MessageSquare`，用户就分不清点下去会开什么、也不知道它在干嘛。
 *
 * 类型判定口径与契约一致：`backend === 'acp'` 才是 ACP（旧值 / 缺省落进普通对话）。
 */
import { Bot, MessageCircleQuestion, ShieldQuestion } from 'lucide-react'
import { Loader } from '@fizz/agent-kit/shared/ai-elements/loader'
import { AcpAgentIcon } from '@fizz/agent-kit/shared/components/AcpAgentIcon'
import { IconTip } from '@fizz/agent-kit/shared/components/IconTip'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { TypingBubble } from '@fizz/agent-kit/features/chat/TypingBubble'
import type { ConversationWaiting } from '@fizz/agent-kit/shared/lib/conversation-activity'

/** 与侧栏其它行首图标同尺寸（`TypingBubble` 自带 `size-4 shrink-0`） */
const ICON = 'size-4 shrink-0'

export function ConversationRowIcon({
  backend,
  acpCommand,
  acpPreset,
  waiting = null,
  running = false,
  showRunningIndicator = true,
  showAcpIdentity = true,
  loading = false,
  loadingLabel,
  className
}: {
  backend?: 'builtin' | 'acp'
  /** ACP 会话绑定的 agent 启动命令（`preset` 缺失时的老数据兜底） */
  acpCommand?: string
  /** ACP 会话绑定 agent 的预设身份：改过命令也仍用同一张图标 */
  acpPreset?: string
  /** 运行态：正在等用户回应（有它就不看 `running`） */
  waiting?: ConversationWaiting | null
  /** 运行态：有一轮正在跑（已由调用方与 `waiting` 做过去重） */
  running?: boolean
  /** 是否在图标位显示运行态；侧栏把它放在时间位时设为 false。 */
  showRunningIndicator?: boolean
  /**
   * 是否画 ACP agent 的身份图标（默认 true）。侧栏已用层叠图标（`ConversationAcpAgentStack`）
   * 展示「用过的外部 agent」时传 false，免得身份图标与那一摞重复；等待 / 运行 / 后台状态照常显示。
   */
  showAcpIdentity?: boolean
  /** 后台正在忙（重载 / 分叉）：优先盖掉所有状态，否则看起来像没反应 */
  loading?: boolean
  /** loading 的提示与读屏标签：重载 / 分叉 / 生成标题语义不同，由调用方给 */
  loadingLabel?: string
  /** **追加**的布局类（如重命名态要多一份左外边距）；不要用它改尺寸 / 颜色，会把状态色顶掉 */
  className?: string
}) {
  const t = useT()
  if (loading) {
    /**
     * 转圈要说明「正在做什么」（重载 / 分叉），不能是个裸的「Loader」：
     * 无障碍名与悬停提示都用调用方给的 `loadingLabel`，走设计系统的 Tooltip 而不是
     * 原生 `title`（原生提示既慢又和行上的提示叠成两个）。
     */
    const label = loadingLabel ?? t('正在处理会话')
    return (
      <IconTip label={label}>
        {/* 触发器用原生 span：`Loader` 是自绘 div，别指望它把 ref / tooltip 事件接得稳 */}
        <span
          role="img"
          aria-label={label}
          className={cn('inline-flex shrink-0 items-center justify-center', className)}
        >
          <Loader size={16} className={cn(ICON, 'text-muted-foreground')} />
        </span>
      </IconTip>
    )
  }
  if (waiting) {
    // 区分两种「等你」：权限申请用盾牌、AI 提问用问号气泡
    const label = waiting.kind === 'confirm' ? t('等待确认') : t('等待回答')
    const Icon = waiting.kind === 'confirm' ? ShieldQuestion : MessageCircleQuestion
    return <Icon className={cn(ICON, 'text-amber-500', className)} aria-label={label} />
  }
  if (running && showRunningIndicator) {
    // 打字气泡而不是转圈：一屏十几行转圈太晃，也读不出「在输出」
    return <TypingBubble className={className} />
  }
  if (backend === 'acp') {
    if (!showAcpIdentity) return null
    // 知道是哪个 agent 就画它的品牌图标（认不出 / 已被删 → 通用 Bot）
    if (acpCommand || acpPreset) {
      return (
        <span
          role="img"
          aria-label={t('ACP 会话')}
          className={cn('inline-flex shrink-0 items-center justify-center', className)}
        >
          <AcpAgentIcon presetId={acpPreset} command={acpCommand} className="size-4" />
        </span>
      )
    }
    return (
      <Bot className={cn(ICON, 'text-muted-foreground', className)} aria-label={t('ACP 会话')} />
    )
  }
  // 内置 Agent **不画任何身份图标**（用户要求：会话列表右下角不要再出现应用 logo）。
  // 运行提示被移到时间位时，这里同样留空。
  return null
}
