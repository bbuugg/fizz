/**
 * 会话行首的图标槽：**类型图标 + 运行态**。
 *
 * 类型：普通对话 / 外部 ACP agent（机器人）；普通对话落在
 * **远端（SSH）工作区**时换成云 —— 临时会话同样适用（它们没有项目行可以挂云图标，
 * 位置信息只能落在会话行自己身上）。
 * 运行态**盖在类型之上**（优先级从高到低）：后台忙（转圈：重载 / 分叉）
 * → 在等确认（盾牌问号）→ 在等回答（问号气泡）→ 正在跑（打字气泡）→ 停下来才回到类型图标。
 * 「在等用户」优先于「在跑」：这时正卡住不动，画成在跑会让人以为还在干活。
 * 「后台忙」的转圈带 `IconTip`，提示必须说清**正在做什么**（不能是通用的「Loader」）。
 *
 * 为什么抽成组件：标签页（`features/panel-contributions/tab-meta.tsx`）与侧栏各要画一遍同一套映射，
 * 各写一套就一定会漂 —— 一边是机器人图标、在跑还有气泡，另一边却恒画
 * `MessageSquare`，用户就分不清点下去会开什么、也不知道它在干嘛。
 *
 * 类型判定口径与契约一致：`backend === 'acp'` 才是 ACP（旧值 / 缺省落进普通对话）。
 */
import { Bot, Cloud, MessageCircleQuestion, MessageSquare, ShieldQuestion } from 'lucide-react'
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
  remote = false,
  acpCommand,
  acpPreset,
  waiting = null,
  running = false,
  loading = false,
  loadingLabel,
  className
}: {
  backend?: 'builtin' | 'acp'
  /**
   * 会话所在工作区是远端（SSH）：普通对话的类型图标换成**云**。
   *
   * 临时会话（scratch 工作区）同样适用 —— 它们没有项目行可以挂那颗云图标，
    * 位置信息只能落在会话行自己身上。ACP 仍保留自己的类型图标（那是「会话形态」，
    * 比位置更该抢眼）。
   */
  remote?: boolean
  /** ACP 会话绑定的 agent 启动命令（`preset` 缺失时的老数据兜底） */
  acpCommand?: string
  /** ACP 会话绑定 agent 的预设身份：改过命令也仍用同一张图标 */
  acpPreset?: string
  /** 运行态：正在等用户回应（有它就不看 `running`） */
  waiting?: ConversationWaiting | null
  /** 运行态：有一轮正在跑（已由调用方与 `waiting` 做过去重） */
  running?: boolean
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
        {/* 触发器用原生 span：`Loader` 是自绘 div，别指望它把 ref / tooltip 事件接得稳。
            `title=""` 顺手关掉行级原生提示（行上 `title` 也是同一句），免得悬停时两个提示叠着 */}
        <span
          role="img"
          aria-label={label}
          title=""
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
  if (running) {
    // 打字气泡而不是转圈：一屏十几行转圈太晃，也读不出「在输出」
    return <TypingBubble className={className} />
  }
  if (backend === 'acp') {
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
  // 普通对话落在远端工作区（含临时会话）：云标位置，与项目行上的云图标同一含义
  if (remote) {
    return (
      <Cloud
        className={cn(ICON, 'text-muted-foreground', className)}
        aria-label={t('远端工作区会话')}
      />
    )
  }
  return (
    <MessageSquare
      className={cn(ICON, 'text-muted-foreground', className)}
      aria-label={t('对话会话')}
    />
  )
}
