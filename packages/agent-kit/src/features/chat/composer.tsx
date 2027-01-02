/**
 * 会话输入区（composer）：外壳 + 发送 / 停止钮 + 左右两个 pill 槽位。
 *
 * 主会话（`ChatPanel`）与容器工作台（`flow/node-workbench`）的输入区本来是两份手写的
 * JSX —— 外壳、圆钮、pill 的类名各写一遍，只靠注释「与主会话对齐」维持一致，改一处
 * 忘一处就漂。这里把**真正共用的那部分**收成一个组件：
 * - 外壳：圆角卡片 + 恒定描边 + 无边框 textarea（Enter 发送 / Shift+Enter 换行）；
 * - 发送 / 停止：**同一个位置只放一组**。没在跑 + 有内容 = 带下拉的发送钮（左半直接
 *   发送 / 右半选「直接发送 · 放入队列」）；没在跑 + 空草稿 = 发送（禁用占位）；
 *   跑着 + 空草稿 = 停止；**跑着 + 有内容 = 单颗发送钮（点下去就是入队）** —— 这一轮
 *   没结束，两种去向没有行为差异，不摆选择器。回车恒等于直接发送（跑着时即入队），
 *   停止快捷键仍是 Esc。没有 `onEnqueue` 的调用方（新对话初始页：还没有会话可挂队列）
 *   也退回单颗圆钮。
 * - 操作行布局：左 `leading`、右 `trailing`，发送 / 停止钮永远在最右。
 *
 * **刻意不共用**的是两侧 pill 里的东西：主会话那边是「工作区 / 后端模型（二级菜单）」，
 * 工作台那边是「权限 / 容器 Agent 的模型」—— 语义不同，所以做成槽位而不是写死。
 */
import { toast } from 'sonner'
import { BorderBeam } from 'border-beam'
import { WorkBars } from '@fizz/agent-kit/shared/ai-elements/work-bars'
import { IconTip } from '@fizz/agent-kit/shared/components/IconTip'
import { FileMentionList } from '@fizz/agent-kit/features/chat/file-mentions'
import { composerActionState } from '@fizz/agent-kit/features/chat/chat-surface-state'
import { clearComposerDraft } from './composer-clear'
import { VoiceStatus } from './VoiceStatus'
import { useVoiceCapture } from '@fizz/agent-kit/shared/hooks/useVoiceCapture'
import { useTheme } from '@fizz/agent-kit/shared/hooks/useTheme'
import { useIsMobile } from '@fizz/agent-kit/shared/hooks/useIsMobile'
import { usePrefersReducedMotion } from '@fizz/agent-kit/shared/hooks/usePrefersReducedMotion'
import { APP_EVENTS, type VoiceShortcutDetail } from '@fizz/agent-kit/shared/lib/app-events'
import { permissionOption, permissionOptions } from '@fizz/agent-kit/shared/lib/permission'
import { formatShortcut, useShortcuts } from '@fizz/agent-kit/shared/lib/shortcuts'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { mentionPanelResult, shouldShowMentionList } from '@fizz/agent-kit/shared/lib/mention-search'
import { mentionInputToken, mentionKinds, parseMentionQuery, type MentionItem, type MentionKind, type MentionSearchResult } from '@fizz/agent-kit/shared/lib/mention-types'
import { mentionNameOf } from '@fizz/agent-kit/shared/lib/file-mentions'
import { t } from '@fizz/i18n'
import type { SlashCommand, SlashCommandContext } from '@fizz/agent-kit/shared/lib/slash-commands'
import { filterCommands, parseSlashInput } from '@fizz/agent-kit/shared/lib/slash-commands'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { useVoiceSilenceTimeout } from '@fizz/agent-kit/shared/lib/voice-prefs'
import { parseComposerDoc, serializeComposerDoc } from '@fizz/agent-kit/shared/lib/composer-doc'
import type { QuoteMark } from '@fizz/agent/quote-pointer'
import {
  COMPOSER_EDITOR_CLASS,
  COMPOSER_EXTENSIONS,
  ComposerEditor,
  ComposerEditorProvider,
  composerDocOf,
  insertFileMention,
  insertMentionNode,
  insertPastedText,
  insertPlainTextAt,
  insertQuoteBlock,
  insertSnippetBlock,
  mentionRangeAtCaret,
  type ComposerHandle
} from '@fizz/agent-kit/features/chat/composer-editor'
import type { Editor } from '@tiptap/react'
import { Popover, PopoverAnchor, PopoverContent } from '@fizz/ui/popover'
import { useHeightTransition } from '@fizz/ui/height-transition'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@fizz/ui/dropdown-menu'
import {
  GLASS_SURFACE_PANEL_CLASS,
  LiquidGlassButton,
  LiquidGlassEdgeLight,
  LiquidGlassSurface,
  useLiquidGlassLens
} from '@fizz/ui/liquid-glass'
import { Select, SelectContent, SelectItem, SelectTrigger } from '@fizz/ui/select'
import type { AiPermissionMode } from '@fizz/workspace/model-settings'
import {
  ChevronDown,
  Clock,
  Eye,
  ImagePlus,
  Check,
  Loader2,
  Mic,
  Send,
  ShieldAlert,
  ShieldCheck,
  Square,
  Terminal
} from 'lucide-react'
import type { DragEvent as ReactDragEvent, ReactNode, RefObject } from 'react'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useEditor } from '@tiptap/react'
import { clipboardImages, stripImageAlts } from '@fizz/agent-kit/shared/lib/clipboard'
import { fetchImageBlob, serverMediaBase } from '@fizz/agent-kit/shared/lib/media-url'

/** 剪贴板里那串图片地址的文件名：优先用 URL 末段，拿不到就给个兜底名 */
function clipboardImageName(url: string, mime: string): string {
  try {
    const last = decodeURIComponent(new URL(url).pathname.split('/').pop() ?? '')
    if (last) return last
  } catch {
    // 解析不了就落到兜底名
  }
  const ext = mime.split('/')[1]?.replace('jpeg', 'jpg') || 'png'
  return `clipboard.${ext}`
}

/**
 * 把剪贴板 HTML 里挑出来的图片**下载成 File 再交给附件区**（复用同一条上传链路）。
 *
 * 复制消息时图片只存在于 HTML 的 `<img src>` 上，不会作为文件出现在剪贴板里；不补这一步，
 * 粘贴进输入框就只剩文字。单张拉取失败（网络 / 权限）保留其余与正文，并明确提醒重传。
 */
async function attachClipboardImages(
  urls: string[],
  attach: (files: File[]) => void,
): Promise<void> {
  const files: File[] = []
  for (const url of urls) {
    try {
      const blob = await fetchImageBlob(url)
      if (!blob.type.startsWith('image/')) continue
      files.push(new File([blob], clipboardImageName(url, blob.type), { type: blob.type }))
    } catch {
      // 拿不到字节：跳过这一张
    }
  }
  if (files.length > 0) attach(files)
  if (files.length < urls.length) toast.error(t('部分图片无法粘贴，请重新上传'))
}

/** `@` 只保留最后一次待发查询，不在请求层再次排队。 */
const MENTION_SEARCH_DEBOUNCE_MS = 90

/**
 * 输入行里的 pill 样式（工作区 / 权限 / 模型三个共用一份）。
 *
 * 它要同时喂给 shadcn 的 `SelectTrigger` 与手写 `button` 两套触发器，所以写了两种覆盖：
 * `h-8!` / `rounded-full!` / `shadow-none!` 是压掉 SelectTrigger 自带的
 * `rounded-md`、`border border-input`、`shadow-xs`、`dark:bg-input/30` —— 压掉才能跟手写的
 * 下拉触发器完全一致（手写那边这些类都没有，多写无害）。
 *
 * ⚠️ **hover 一律不加底色，只把文字 / 图标染成主题色**（用户明确要求：指向这些按钮时不许
 * 出现背景块）。两个 `bg-transparent!` 不是装饰，是必需的覆盖：
 * - `hover:bg-transparent!` / `dark:hover:bg-transparent!` 压掉 `SelectTrigger` 自带的
 *   `dark:hover:bg-input/50`（不加 `!` 时两者特异度相同、谁赢看产物 CSS 顺序，等于掷骰子）；
 * - `hover:[&_svg]:text-primary` 是必需的：pill 里的图标各自写着 `text-muted-foreground`，
 *   子元素自己的 class 永远压过父容器继承下来的颜色，只写 `hover:text-primary` 的话
 *   纯图标 pill（MCP / 附件 / 权限）hover 起来毫无变化。`[&_svg]:transition-colors`
 *   让这枚颜色变化跟着父容器的 `transition-all` 一起过渡。
 *
 * `text-foreground` 也**别删**：pill 的文字颜色必须自己带上，不能只靠 `body` 继承 ——
 * 这三个触发器一个是 Radix 的 `SelectTrigger`（角色是 combobox）、两个是手写 `button`，
 * 一旦某条链上没接到 `text-foreground`（UA 对表单控件的默认色 / 用户代理的暗色策略），
 * 暗色下就退回成黑字压暗底，整颗 pill 直接糊掉。显式声明后亮暗两色都由主题变量决定。
 *
 * 右侧箭头：**一律不显示**（各调用方自己不再渲染 `ChevronDown`，Select 走 `icon={false}`）。
 */
export const CHAT_PILL =
  'flex h-8! max-w-48 min-w-0 items-center gap-1.5 rounded-full! border-none bg-transparent px-3 text-sm text-foreground shadow-none! outline-none transition-all hover:bg-transparent! hover:text-primary focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-transparent! dark:hover:bg-transparent! [&_svg]:transition-colors hover:[&_svg]:text-primary'

/**
 * 纯图标 pill：与 `CHAT_PILL` 同一 hover / 焦点 / 配色，但收成一颗方形小图标位 ——
 * 触发器上不放文字（信息挪进下拉与 tooltip）。`size-8` 与右侧语音 / 发送圆钮同高，
 * 一行排开高度一致；`shrink-0` 防止被挤没（图标没了就什么都不剩了）。
 *
 * 与 `CHAT_PILL` 同理，这里必须用 `!`：`SelectTrigger` 自带 `w-fit`（宽度撑到内容 + `px-3`）、
 * `data-[size=default]:h-9`（属性选择器特异度高于单个类）与 `px-3 py-2`，不加 `!` 就会被它压过去
 * —— 表现为**权限那颗（Select）比 MCP（手写 button）宽一截、扁一排**。
 * `p-0!` 一并压掉内边距：`size-8!` 锁死 32px 后，`px-3` 会把内容盒挤到只剩 8px，图标跟着缩水。
 *
 * hover 与 `CHAT_PILL` 完全同款（无底色、只染主题色），原因见上面那段。
 *
 * ⚠️ 唯一的例外是**权限 pill 的图标**：它的颜色是档位语义（琥珀 = 完全访问的警示），
 * 不许被 hover 染成主题色 —— 那边用 `!` 压掉了这条规则，见 `PermissionIcon`。
 */
export const CHAT_ICON_PILL =
  'flex size-8! shrink-0 items-center justify-center rounded-full! border-none bg-transparent p-0! text-foreground shadow-none! outline-none transition-all hover:bg-transparent! enabled:hover:text-primary focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-transparent! dark:hover:bg-transparent! [&_svg]:transition-colors enabled:hover:[&_svg]:text-primary disabled:cursor-not-allowed disabled:opacity-50'

/**
 * 「发送 + 下拉」里右半（分隔线 + 箭头）的宽度。
 *
 * 收起时这半截要能到 0，所以宽度必须是个**已知长度**（`auto` 不参与 `width` 过渡）。
 * 拆开算：分隔线 `w-px`（1px）+ 箭头按钮 `pl-0.5` + `pr-1.5` + 图标 `size-3.5`
 * = `0.125rem + 0.375rem + 0.875rem` + 1px。全用 rem 是为了跟手机版 18px 的根字号一起长。
 * 改那几处 padding / 图标尺寸时这里要跟着改。
 */
const SPLIT_HALF_WIDTH = 'calc(1.375rem + 1px)'

interface ComposerProps {
  value: string
  onChange: (value: string) => void
  /** 发送（Enter 或点发送钮）；本轮在跑时进待发送队列 */
  onSubmit: () => void
  /**
   * 只入队、不立刻发（发送方式里的「放入队列」）。不传 = 不显示这颗带下拉的发送钮，
   * 退回单颗发送圆钮（新对话初始页没有会话，队列无处可挂）。
   *
   * 与 `onSubmit` 的区别只在**空闲**时：`onSubmit` 会立刻开一轮，这个只往队列里排一条，
   * 等用户排好顺序 / 按启动再发；本轮在跑时两者都只是入队。
   */
  onEnqueue?: () => void
  /**
   * 「放入队列」不可用（编辑态：这条要重发 / 重插，不能再另存一份）。
   * 菜单项照常显示但灰掉 —— 直接消失会让人以为功能没了。
   */
  enqueueDisabled?: boolean
  /** 停止（点停止钮，或输入框里按 Esc） */
  onCancel: () => void
  onClearAttachments?: () => void
  /** 双 Esc 清空草稿时同步退出编辑；普通删空正文不触发。 */
  onCancelEdit?: () => void
  streaming: boolean
  /** 输入框与发送钮一并不可用（会话未就绪 / 没选工作区…） */
  disabled?: boolean
  /** 只禁**发送**、不禁输入：发送钮灰掉、Enter 不出手，字照常打。 */
  sendDisabled?: boolean
  /** 禁发时发送钮 tooltip 的具体原因（如「附件上传中，等上传完成后再发」）。 */
  sendDisabledHint?: string
  /**
   * 有附件没文字也允许发送（附件本身就是有效内容）：发送钮不再因「草稿为空」禁用。
   * 由调用方按附件区状态计算；Enter 的拦截仍走 `sendDisabled`（上传中不能发）。
   */
  allowEmptySend?: boolean
  /**
   * 已提交、但这一轮还没真正开跑（正在建会话 / 起外部 agent）：发送钮换成转圈、不可点。
   *
   * 与 `streaming` 的区别：`streaming` 是「这一轮在跑」（停止钮 / 入队选择器那一套），
   * 这里还什么都没开始 —— 只是提交之后那一段空窗。不转圈的话用户会以为没点上而反复点。
   */
  sending?: boolean
  /** 发送准备说明；不传时保留通用创建提示，不在组件内猜业务后端。 */
  sendingHint?: string
  placeholder?: string
  /** 操作行左侧（附件） */
  leading?: ReactNode
  /** 操作行右侧、**发送钮左边**（模型） */
  trailing?: ReactNode
  /**
   * 输入框上方的内容（如待发送队列）：渲染在**同一张卡片内**，与 textarea 浑然一体。
   * 自带底部分隔线，不需要调用方再包边框。
   */
  header?: ReactNode
  /** 暴露输入框手柄（划选引用 / 语音插入 / 聚焦；替代原来的 textarea 引用） */
  composerRef?: RefObject<ComposerHandle | null>
  /**
   * 粘贴 / 拖拽进来的文件（截图、复制的图片、从资源管理器拖来的文件）。
   *
   * 附件能力在调用方（`ChatPanel` 的 `onPickFiles`）：这里只负责「把文件捞出来」，
   * 校验 / 上传 / 预览一概不管。不传 = 这个输入框没有附件区（容器工作台、ACP 会话）
   * —— 那时既不拦粘贴，也不接管拖拽。
   */
  onAttachFiles?: (files: File[]) => void
  /**
   * 斜线命令（不传 = 无此功能，工作台不受影响）。输入以 `/` 开头时在输入框
   * **上方**浮出命令列表（绝对定位浮层，不挤压输入框高度），交互：
   * ↑↓ 选择、Tab/点击补全、Enter 执行（只有命令名没参数时先补全）、Esc 只关浮层。
   */
  slashCommands?: SlashCommand[]
  /** 命令执行上下文（与 slashCommands 一同传） */
  slashContext?: SlashCommandContext
  /**
   * `@` 点名的混合搜索（文件 / 技能 / …；不传 = 没有这个功能）。
   *
   * 输入框里出现「正在输入的 `@` 词」时浮出混合列表，每敲一个字就问一次 —— 所以调用方
   * 必须给一个**引用稳定**的函数（用 ref 现读 app / 工作区，别把 app 放进 useCallback
   * 依赖，流式期间那等于每帧重搜一次）。
   *
   * 选中之后由 Composer 自己把 `@词` **原地换成对应类型的点名节点**，所以这里不需要
   * 任何写回回调 —— 落盘的内容与用户看到的一致。
   */
  onSearchMentions?: (query: string) => Promise<MentionSearchResult>
  /** 点输入框里已经选好的点名（按 kind 做不同处理；不传 = 只上色，不可点） */
  onOpenMention?: (item: MentionItem) => void
  /**
   * 点输入框里的引用：跳回被引用的那段消息并高亮它。
   *
   * 不传（工作台 / 片段渲染这类没有消息区的宿主）= 引用不可点，只是正文里的一枚 chip。
   */
  onOpenQuote?: (mark: QuoteMark) => void
  /**
   * 紧凑输入框：初始高度收成两行的量级（而不是默认的三行）。
   *
   * 给**窄面板**里的助手用 —— 面板只有 ~384px 宽（可拖到 320），默认 `min-h-[72px]`
   * 的三行框在那种宽度下显得又高又空。`field-sizing-content` 仍然会在内容变长时自己
   * 长高，所以收的只是**初始**高度，不牺牲长文本编辑。
   *
   * 两行 + `py-2.5` ≈ 65px：一行（43px）在窄面板里贴着边、显得局促，也让多行指令的
   * 起始视野太窄。高度用 `2lh + 内边距` 表达，与正文行高天然一致 —— 空态和刚敲一个字
   * 不会差几像素。
   */
  compact?: boolean
  /**
   * 语音快捷键的作用域：本输入框所属的**标签 key**（对话标签是不透明的 `chat:<n>`，
   * 「新对话」页就是那颗草稿标签；终端等工具标签是各自的前缀 key）。
   *
   * app-shell 广播 `voiceStart / voiceStop` 时会带上焦点组正在显示的那个 key
   * （见 `app-events` 的 `VoiceShortcutDetail`），只有对得上的 Composer 才开麦 ——
   * 分屏时两栏都挂着 window 监听，不判就会两边一起收音、两栏草稿一起进字。
   *
   * 不传（没有标签归属的宿主）：改判「焦点是否落在本输入卡片里」。
   */
  voiceScope?: string | null
}

/**
 * 聊天输入区。
 *
 * 受控组件：草稿由调用方持有 —— 主会话的草稿在 `PromptInputProvider` 里（侧栏「编辑并
 * 重发」要往里灌文本），工作台的草稿是它自己的 `useState`。这里不替它们做决定。
 */
export function Composer({
  value,
  onChange,
  onSubmit,
  onEnqueue,
  enqueueDisabled,
  onCancel,
  onClearAttachments,
  onCancelEdit,
  streaming,
  disabled,
  sendDisabled,
  sendDisabledHint,
  allowEmptySend,
  sending,
  sendingHint,
  placeholder,
  leading,
  trailing,
  header,
  composerRef,
  onAttachFiles,
  slashCommands,
  slashContext,
  onSearchMentions,
  onOpenMention,
  onOpenQuote,
  compact = false,
  voiceScope
}: ComposerProps) {
  // 订阅语言：下面这些文案都在渲染期求值（`t()`）
  const tr = useT()
  const isMobile = useIsMobile()
  /** 当前「按住说话」快捷键的展示文本（用户可在设置里改，不写死 Alt+M） */
  const shortcuts = useShortcuts()
  const voiceShortcutLabel = formatShortcut(
    shortcuts.find((s) => s.action === 'voice-input')?.accelerator ?? ''
  )
  /** 流光按当前实际亮暗调色（库自带 dark / light 两套透明度，不能用系统偏好猜） */
  const { theme } = useTheme()
  const reducedMotion = usePrefersReducedMotion()
  // ---------- 斜线命令 ----------
  /**
   * 浮层只在「前缀输入阶段」打开（`/` 或 `/st`）：一旦带了参数（空格后还有正文）
   * 就收起 —— 那时命令已经选定，列表只会挡住正在写的正文。提交时由调用方用
   * `parseSlashInput` 做最终分发（这里只管选与补全）。
   */
  // Esc 只关浮层不清草稿：dismissed 在草稿不再匹配命令形状时自动复位
  const [dismissed, setDismissed] = useState(false)
  const paletteOpen = useMemo(() => {
    if (!slashCommands || dismissed) return false
    const text = value.trimStart()
    return /^\/[a-z0-9-]*$/.test(text)
  }, [slashCommands, dismissed, value])
  useEffect(() => {
    if (!paletteOpen) setDismissed(false)
  }, [paletteOpen])
  const candidates = useMemo(
    () =>
      paletteOpen && slashCommands
        ? filterCommands(slashCommands, value.trimStart()).filter(
          (c) => !c.available || (slashContext ? c.available(slashContext) : true)
        )
        : [],
    [paletteOpen, slashCommands, slashContext, value]
  )
  const [highlight, setHighlight] = useState(0)
  useEffect(() => {
    // 候选变化时把高亮拉回第一项（打字过滤后原下标可能越界）
    setHighlight(0)
  }, [candidates.length, value])
  const completeCommand = (command: SlashCommand): void => {
    onChange(`/${command.name} `)
    requestAnimationFrame(() => editorApiRef.current?.commands.focus())
  }
  const runHighlighted = (): void => {
    const command = candidates[highlight]
    if (!command || !slashContext) return
    const parsed = parseSlashInput(value)
    const args = parsed?.command === command.name ? parsed.args : ''
    // 无参命令直接跑：它的「参数」就是命令名本身，补全成 `/agents ` 只会让用户
    // 面对一个光标不知道该打什么（与 resolveSlashDispatch 的 noArgs 分支同一条判据）。
    if (!args && !command.noArgs) {
      // 只有命令名没参数：先补全（argsHint 提示用户接着写）
      completeCommand(command)
      return
    }
    // 与发送按钮走同一分发器：异步授权失败不能先吞掉正文，也不能绕过附件和重复提交守卫。
    if (slashContext.execute) slashContext.execute(command, args)
    else { onChange(''); void command.run(slashContext, args) }
  }

  // ---------- `@` 点名文件 ----------
  /**
   * 光标处正在敲的 `@` 词（`null` = 没有）。判定走 `mentionTokenAt`（有单测）：
   * 行首 / 空白 / 中文之后的 `@` 才算，邮箱那种不算。
   *
   * 位置是**文档位置**（`from` / `to`）而不是字符串下标：正文里的点名是节点，
   * 字符下标与 ProseMirror 的文档位置对不上（一个节点占 1）。选中文件时按它替换。
   *
   * 与斜线命令互斥：命令要求整段以 `/` 开头，点名要求 `@` 在某个词的中间，碰不到一起。
   */
  const [mentionRange, setMentionRange] = useState<{ query: string; from: number; to: number } | null>(
    null
  )
  const [mentionIndex, setMentionIndex] = useState(0)
  const [mentionRetry, setMentionRetry] = useState(0)
  const [mentionReply, setMentionReply] = useState<{
    from: number
    query: string
    search: NonNullable<ComposerProps['onSearchMentions']>
    result: MentionSearchResult | null
  }>()
  /** 调用方没给 `onSearchMentions` 时不启用点名。 */
  const mentionEnabled = !!onSearchMentions
  const mentionQuery = mentionEnabled ? mentionRange?.query ?? null : null

  // 只在同一工作区、同一个 @ 上保留列表，旧命中不参与选择。
  const mentionFrom = mentionRange?.from
  const reply = mentionReply && mentionReply.from === mentionFrom && mentionReply.search === onSearchMentions
    ? mentionReply : undefined
  const typesOnly = mentionQuery === ''
  const mentionResult = typesOnly ? { entries: [] } : reply?.query === mentionQuery ? reply?.result : undefined
  const mentionPending = mentionQuery !== null && mentionResult === undefined
  const searchingAt = mentionPending ? mentionRange?.from : undefined
  const searchingAtRef = useRef<number | undefined>(undefined)
  const mentionFilter = parseMentionQuery(mentionQuery ?? '').kind
  const previous = reply && parseMentionQuery(reply.query).kind === mentionFilter ? reply.result : undefined
  const panelResult = mentionPanelResult(mentionResult, previous)
  const mentionVisible = shouldShowMentionList(mentionQuery, mentionResult, previous) &&
    (typesOnly || !!mentionFilter || panelResult !== undefined)
  const mentionHits = mentionResult?.entries ?? []
  const retryMention = () => {
    setMentionReply(undefined)
    setMentionRetry((count) => count + 1)
  }
  useEffect(() => {
    if (!mentionQuery || mentionFrom === undefined || !onSearchMentions) {
      setMentionIndex(0)
      setMentionReply(undefined)
      return
    }
    let active = true
    const finish = (result: MentionSearchResult | null) => {
      if (!active) return
      setMentionIndex(result?.entries.length ? 0 : -1)
      setMentionReply({ from: mentionFrom, query: mentionQuery, search: onSearchMentions, result })
    }
    const timer = setTimeout(() => {
      void onSearchMentions(mentionQuery).then(finish, () => finish(null))
    }, MENTION_SEARCH_DEBOUNCE_MS)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [mentionFrom, mentionQuery, onSearchMentions, mentionRetry])

  /**
   * 每次光标 / 正文变化后重判一次「还在不在 `@` 词里」。
   *
   * 从编辑器现读当前位置之前的文本，所以**点了名节点之后**（光标落在节点右边，
   * 前面是 U+FFFC 而不是 `@...`）自然收起来，不需要额外记账。
   */
  const syncMentionFromEditor = (instance: Editor): void => {
    if (!onSearchMentionsRef.current) return
    const range = mentionRangeAtCaret(instance)
    setMentionRange((prev) =>
      prev?.query === range?.query && prev?.from === range?.from && prev?.to === range?.to
        ? prev
        : range
    )
  }

  const closeMention = (): void => {
    setMentionRange(null)
  }

  /**
   * 选中一个文件：把正在敲的 `@词` **原地换成**一枚点名节点（atom），光标落到它后面。
   *
   * 替换范围用的是 `mentionRange`（敲 `@` 那一刻算出来的），不是现读光标：用户可能用
   * 方向键把光标挪走了，按光标替换会吃掉别的正文。
   */
  const pickMention = (item: MentionItem | MentionKind, tab = false): void => {
    const instance = editorApiRef.current
    if (!instance || !mentionRange) return
    // 文档已经被换掉（清空 / 换会话灌了别的内容）：位置对不上，什么都不动，只收浮层
    const text = instance.state.doc.textBetween(
      mentionRange.from,
      mentionRange.to,
      undefined,
      '\ufffc'
    )
    if (text !== `@${mentionRange.query}`) {
      closeMention()
      return
    }
    const token = mentionInputToken(mentionRange.query, item, tab)
    if (token !== null) {
      instance.chain().focus().insertContentAt(mentionRange, { type: 'text', text: token }).run()
      return
    }
    if (typeof item === 'string') return
    // 先收搜索浮层再插节点：浮层以 `finalFocus={false}` 关闭、绝不回焦，焦点全程留在编辑器里
    closeMention()
    if (item.kind === 'skill') {
      insertMentionNode(instance, mentionRange, { kind: 'skill', id: item.id, label: item.label })
    } else {
      insertMentionNode(instance, mentionRange, { path: item.id, kind: item.kind })
    }
  }

  // ---------- 编辑器 ----------
  /**
   * 编辑器实例与几个「事件里现读」的 ref。
   *
   * `useEditor` 的选项只在挂载时求值一次，闭包里的 state / props 会永远停在首帧 ——
   * 所以键盘 / 粘贴这类每帧都可能变的行为一律写成 ref，由渲染期重新赋值，
   * 编辑器事件里现读（与 `app` 不进 effect 依赖是同一条纪律）。
   */
  const editorApiRef = useRef<Editor | null>(null)
  const valueRef = useRef(value)
  valueRef.current = value
  const onSearchMentionsRef = useRef(onSearchMentions)
  onSearchMentionsRef.current = onSearchMentions
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange
  const attachFilesRef = useRef(onAttachFiles)
  attachFilesRef.current = onAttachFiles
  /** 最近一次由编辑器自己吐出去的正文：与 `value` 相同就说明是「自己改的」，不必回灌 */
  const lastEmitted = useRef(value)

  const keyDownRef = useRef<(event: KeyboardEvent) => boolean>(() => false)
  const lastEscape = useRef<number | null>(null)
  const pasteRef = useRef<(event: ClipboardEvent) => boolean>(() => false)
  // useEditor 每次渲染都会求值 options，但只有初始化才需要读存档；输入回传不能反复解析整篇。
  const [initialContent] = useState(() => parseComposerDoc(value))

  const editor = useEditor(
    {
      extensions: COMPOSER_EXTENSIONS,
      content: initialContent,
      editable: !disabled,
      editorProps: {
        // 类名与 textarea 那版逐项对齐（见 `COMPOSER_EDITOR_CLASS`）
        attributes: {
          class: COMPOSER_EDITOR_CLASS,
          'data-composer-editor': '',
          // 语义仍是一个多行输入框（读屏 / 自动化定位都按它来）
          role: 'textbox',
          'aria-multiline': 'true'
        },
        decorations: ({ doc }) => {
          const from = searchingAtRef.current
          if (from === undefined || from >= doc.content.size || doc.textBetween(from, from + 1) !== '@') return null
          // 只装饰 @，不改变字宽、光标位置和复制出来的正文。
          return DecorationSet.create(doc, [Decoration.inline(from, from + 1, {
            class: 'relative text-transparent caret-foreground after:pointer-events-none after:absolute after:inset-0 after:m-auto after:size-[0.85em] after:rounded-full after:border-2 after:border-primary after:border-t-transparent after:animate-spin motion-reduce:after:[animation-duration:6s]'
          })])
        },
        handleKeyDown: (_view, event) => keyDownRef.current(event),
        handlePaste: (_view, event) => pasteRef.current(event)
      },
      onUpdate: ({ editor: instance }) => {
        lastEscape.current = null
        const text = serializeComposerDoc(composerDocOf(instance))
        lastEmitted.current = text
        valueRef.current = text
        onChangeRef.current(text)
        syncMentionFromEditor(instance)
      },
      onSelectionUpdate: ({ editor: instance }) => syncMentionFromEditor(instance),
      // 失焦收起 `@` 浮层（点浮层里的行不会触发它 —— 那些行自己 preventDefault 了
      // mousedown，焦点始终留在输入框里）
      onBlur: () => {
        lastEscape.current = null
        closeMention()
      }
    },
    []
  )
  editorApiRef.current = editor

  useLayoutEffect(() => {
    if (!editor || editor.isDestroyed || searchingAtRef.current === searchingAt) return
    searchingAtRef.current = searchingAt
    // 搜索状态变化只刷新装饰，不产生编辑记录。
    editor.view.updateState(editor.state)
  }, [editor, searchingAt])

  /**
   * 外部改草稿（编辑重发 / 队列编辑 / 草稿恢复 / 斜杠补全）：整篇灌回编辑器。
   *
   * 判据是「与编辑器自己最后吐出去的那份不同」—— 用户打字时 `onChange` 会让 `value`
   * 跟着变，那一份不能回灌（会上演「每次敲字都重建文档」：光标跳、撤销栈炸）。
   */
  // 队列与编辑器在同一张卡片里。绘制前同步草稿，避免新队列和旧多行正文同时占高。
  useLayoutEffect(() => {
    if (!editor) return
    if (value === lastEmitted.current) return
    lastEscape.current = null
    editor.commands.setContent(parseComposerDoc(value), { emitUpdate: false })
    lastEmitted.current = value
    // 光标放到末尾：编辑重发时用户接着改的就是最后一句
    const end = editor.state.doc.content.size
    editor.commands.setTextSelection(Math.max(1, end - 1))
  }, [editor, value])

  useEffect(() => {
    editor?.setEditable(!disabled)
  }, [editor, disabled])

  /**
   * 交给调用方的手柄（`textareaRef` 的替代品）：只有编辑器自己知道光标在哪儿，
   * 所以「划选引用 / 语音插入 / 聚焦」必须由它来做。
   */
  const handle = useMemo<ComposerHandle>(
    () => ({
      focus: () => editorApiRef.current?.commands.focus(),
      getText: () =>
        editorApiRef.current
          ? serializeComposerDoc(composerDocOf(editorApiRef.current))
          : valueRef.current,
      insertQuote: (quote) => {
        const instance = editorApiRef.current
        if (instance) insertQuoteBlock(instance, quote)
      },
      attachFiles: (files) => {
        if (!attachFilesRef.current) return false
        attachFilesRef.current(files)
        return true
      },
      insertText: (text: string) => {
        const instance = editorApiRef.current
        if (instance) insertPlainTextAt(instance, text)
      },
      insertMention: (path, kind) => {
        const instance = editorApiRef.current
        if (instance) insertFileMention(instance, path, kind)
      },
      insertSnippet: (snippet) => {
        const instance = editorApiRef.current
        if (instance) insertSnippetBlock(instance, snippet)
      }
    }),
    []
  )
  useEffect(() => {
    if (!composerRef) return
    composerRef.current = handle
    return () => {
      if (composerRef.current === handle) composerRef.current = null
    }
  }, [composerRef, handle])

  /**
   * 键盘：单按 Esc 收浮层或停止，连续两次清空草稿；Enter 发送 / Shift+Enter 换行。
   *
   * 退格 / Delete 不再需要接管：点名是 atom 节点，ProseMirror 天然整段删、方向键一次跨过
   * —— 这正是换编辑器要的那份手感。
   */
  keyDownRef.current = (event: KeyboardEvent): boolean => {
    const instance = editorApiRef.current
    if (!instance) return false
    const previous = lastEscape.current
    lastEscape.current = null
    if (event.key === 'Escape') {
      if (event.isComposing || event.keyCode === 229 || event.repeat) return false
      if (mentionVisible || mentionPending || mentionFilter) {
        event.preventDefault()
        if (mentionFilter) pickMention(mentionFilter)
        else closeMention()
        return true
      }
      if (!disabled && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
        if (previous !== null && event.timeStamp - previous <= 500) {
          event.preventDefault()
          clearComposerDraft({
            clearContent: () => { instance.commands.clearContent() },
            clearAttachments: onClearAttachments,
            cancelEdit: onCancelEdit
          })
          return true
        }
        lastEscape.current = event.timeStamp
      }
    }
    // `@` 点名浮层打开时优先接管导航键：↑↓ 选、Enter 确认、Tab 补全目录、Esc 收起。
    // 必须排在「Enter = 发送」之前 —— 否则回车会把半截 `@ev` 当正文发出去。
    if (mentionVisible || mentionPending) {
      if (event.isComposing || event.keyCode === 229) return false
      const confirm = !event.shiftKey && (event.key === 'Tab' || event.key === 'Enter')
      if ((mentionResult === undefined || (mentionResult === null && mentionIndex < 0)) && confirm) {
        event.preventDefault()
        if (mentionResult === null) retryMention()
        return true
      }
      if (mentionResult !== undefined && (typesOnly || mentionHits.length > 0)) {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault()
          const step = event.key === 'ArrowDown' ? 1 : -1
          const count = typesOnly ? mentionKinds.length : mentionHits.length
          setMentionIndex(index => index < 0 ? (step > 0 ? 0 : count - 1) : (index + step + count) % count)
          return true
        }
        if (confirm) {
          event.preventDefault()
          const hit = typesOnly ? mentionKinds[mentionIndex] : mentionHits[mentionIndex]
          if (hit) pickMention(hit, event.key === 'Tab')
          return true
        }
      }
    }
    // 斜线命令浮层：↑↓ 选择、Tab 补全、Enter 执行 / 补全、Esc 只关浮层
    if (paletteOpen && candidates.length > 0 && slashContext) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        setHighlight((current) =>
          event.key === 'ArrowDown'
            ? (current + 1) % candidates.length
            : (current - 1 + candidates.length) % candidates.length
        )
        return true
      }
      if (event.key === 'Tab') {
        event.preventDefault()
        const command = candidates[highlight]
        if (command) completeCommand(command)
        return true
      }
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
        event.preventDefault()
        runHighlighted()
        return true
      }
      if (event.key === 'Escape') {
        // 只关浮层，草稿保留（换行 / 改一个字符都会重新浮出来）
        event.preventDefault()
        setDismissed(true)
        return true
      }
    }
    // Enter 发送、Shift+Enter 换行（输入法组合中的 Enter 不抢）
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      if (!sendDisabled && !sending) {
        event.preventDefault()
        submit()
        return true
      }
      return false
    }
    if (event.key === 'Enter' && event.shiftKey && !event.isComposing) {
      // 正文里没有 hardBreak：换行就是切一个段落，序列化出去正好是一个换行
      event.preventDefault()
      instance.commands.splitBlock()
      return true
    }
    // Esc = 停止本轮（键盘党的快捷方式）。弹窗开着时焦点被 Radix 锁在弹窗里、走不到这里。
    if (event.key === 'Escape' && streaming) {
      event.preventDefault()
      onCancel()
      return true
    }
    return false
  }

  /**
   * 粘贴：剪贴板里有**文件**（截图 / 复制的图片）就交给附件区；否则从 HTML 里捞我们自己
   * 服务端的图片地址，**同时**把纯文本插进来；两样都没有才算不处理。
   *
   * 纯文本是主路：粘进来的 HTML 一旦带标题 / 列表 / 粗体，正文形态就悄悄变了（模型看到的
   * 输入也跟着变）。图片是例外 —— 复制带图的消息时，剪贴板里没有文件，图只存在于 HTML 的
   * `<img src>`（`/api/uploads/...` 或工作区媒体地址），只插纯文本就会把图丢掉，所以这里
   * 把地址捞出来单独下载成附件（见 `attachClipboardImages`）。
   */
  pasteRef.current = (event: ClipboardEvent): boolean => {
    const data = event.clipboardData
    if (!data) return false
    const files: File[] = []
    for (const item of Array.from(data.items)) {
      if (item.kind !== 'file') continue
      const file = item.getAsFile()
      if (file) files.push(file)
    }
    // 少数平台 items 里拿不到 file（只有 files），兜一层
    if (files.length === 0) files.push(...Array.from(data.files))
    if (files.length > 0) {
      if (!attachFilesRef.current) return false
      event.preventDefault()
      attachFilesRef.current(files)
      return true
    }
    const attach = attachFilesRef.current
    const images = attach ? clipboardImages(data.getData('text/html'), serverMediaBase(), location.href) : []
    if (images.length > 0) {
      /*
       * 浏览器把选中的 `<img>` 序列化成纯文本时只留 alt（我们渲染附件的 alt 就是文件名），
       * 不剔掉的话正文前面会多一行 `app-icon.png`（见 `stripImageAlts`）。
       */
      const text = stripImageAlts(
        data.getData('text/plain'),
        images.map((image) => image.alt),
      )
      event.preventDefault()
      if (text) {
        const instance = editorApiRef.current
        if (instance) insertPlainTextAt(instance, text)
      }
      if (attach) void attachClipboardImages(images.map((image) => image.url), attach)
      return true
    }
    const text = data.getData('text/plain')
    if (!text) return false
    event.preventDefault()
    const instance = editorApiRef.current
    // 大段文本折成卡片块（判据见 `shared/lib/paste-block.ts`），短粘贴照旧进正文
    if (instance) insertPastedText(instance, text)
    return true
  }

  /**
   * 语音输入：适配器由 `useVoiceCapture` 按偏好与运行时状态挑 ——
   * 服务端 provider（插件注册的云端识别：渲染端采 PCM → WS → 插件）或浏览器 Web Speech API。
   * 两条路的对外形状一样，这里只关心结果文本。
   *
   * 静音超时（秒）→ 毫秒；0 = 不自动停。
   */
  const silenceSec = useVoiceSilenceTimeout()
  const voice = useVoiceCapture({
    onTranscript: (text) => {
      /*
       * 插在**编辑器当前光标处**：用户可能先打一段、把光标移到中间再按麦，识别内容不能
       * 拼到末尾。点麦克风按钮不会清掉编辑器的选区，`insertPlainTextAt` 现读即可。
       */
      const instance = editorApiRef.current
      if (!instance || instance.isDestroyed) return
      // 等待期间可能新选中了文字，不让迟到的结果覆盖选区。
      const { empty, to } = instance.state.selection
      if (!empty) instance.commands.setTextSelection(to)
      insertPlainTextAt(instance, text)
    },
    silenceTimeoutMs: silenceSec > 0 ? silenceSec * 1000 : 0,
    /*
     * 构造器和 start() 都在、引擎却一直没接管麦克风（国产 Chromium 壳 / 识别服务
     * 不可达）：看门狗到点后会走这里。必须告诉用户，否则按钮一直亮着、什么都收不到。
     */
    onUnavailable: () => {
      toast.error(
        tr('语音识别服务没有接管麦克风（按钮会显示录音中，但实际收不到声音）。可换用 Chrome 或检查网络后再试。')
      )
    },
    /*
     * 识别失败的具体原因：服务没配置、麦克风没授权、服务端 / 厂商报错。
     * 这类错误必须把原话带给用户 —— 「录音没反应」是最难自查的一类问题。
     */
    onError: (message) => {
      toast.error(message)
    }
  })

  /**
   * 接住「按住说话」快捷键：app-shell 在 keydown / keyup 时广播开启 / 取消。
   * - 开启：直接 start（不支持 / 未就绪时由 disabled 守卫挡掉；已经在听 —— 比如点了按钮
   *   开着的 —— 不接管，避免松手时误关掉别人的麦）。
   * - 松手只停止采集，保留临时文字，等最终结果写回草稿。
   * 会话进行中（streaming）也能用：麦克风按钮不再禁用，按住说的字并进草稿、本轮结束自动发。
   */
  const voiceStartedByShortcutRef = useRef(false)
  const starting = voice.phase === 'starting'
  const waiting = voice.phase === 'processing'
  const micAction = starting ? tr('取消启动麦克风') : voice.listening ? tr('停止录音')
    : waiting ? (voice.pendingCount > 1 ? tr('取消全部识别') : tr('取消识别')) : tr('语音输入')
  // 关麦不代表草稿已完整；等用户确认最终文字后再发送，不自动补发。
  const canSendDraft = (): boolean => {
    if (!voice.busy()) return true
    voiceStartedByShortcutRef.current = false
    voice.stop()
    toast.info(tr('请等待语音识别完成或取消识别后再发送。'))
    return false
  }
  const submit = (): void => {
    if (canSendDraft()) onSubmit()
  }
  const enqueue = (): void => {
    if (canSendDraft()) onEnqueue?.()
  }
  /** 输入卡片本体：没有 `voiceScope` 的宿主靠「焦点在不在卡片里」判断语音广播归谁 */
  const rootRef = useRef<HTMLDivElement>(null)
  const heightRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const attachHeight = useHeightTransition(heightRef, 160, contentRef)
  /**
   * 这条语音快捷键广播是不是发给本输入框的。
   *
   * 有作用域：比对焦点组的活动标签 key；没作用域（容器片段）：
   * 只认焦点落在自己这张卡片里 —— 按住说话时焦点本来就在输入框里。
   */
  const wantsVoiceShortcut = (event: Event): boolean => {
    const detail = (event as CustomEvent<VoiceShortcutDetail | undefined>).detail
    if (voiceScope !== undefined) return (detail?.tabKey ?? null) === voiceScope
    return !!rootRef.current?.contains(document.activeElement)
  }
  useEffect(() => {
    const onStart = (event: Event): void => {
      if (disabled || !wantsVoiceShortcut(event)) return
      // start() 返回 false = 本来就在听（比如已用按钮开着的麦），此时不接管，
      // 松手时也就不会去关掉别人的麦。start() 内部用同步镜像判断，不依赖这里
      // 可能过期的 voice.listening（事件 effect 只在 disabled/textareaRef 变化时重建）。
      if (voice.start()) voiceStartedByShortcutRef.current = true
    }
    const onStop = (event: Event): void => {
      if (!wantsVoiceShortcut(event)) return
      if (!voiceStartedByShortcutRef.current) return
      voiceStartedByShortcutRef.current = false
      voice.stop()
      requestAnimationFrame(() => editorApiRef.current?.commands.focus())
    }
    window.addEventListener(APP_EVENTS.voiceStart, onStart)
    window.addEventListener(APP_EVENTS.voiceStop, onStop)
    return () => {
      window.removeEventListener(APP_EVENTS.voiceStart, onStart)
      window.removeEventListener(APP_EVENTS.voiceStop, onStop)
    }
    // voice 每次渲染重建函数但只读内部 ref，旧闭包照样可用；editorApiRef / rootRef 是稳定 ref
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [disabled, voiceScope])

  /**
   * 右下角这颗（或这两颗）圆钮显示什么。
   *
   * 按钮只表达**点了会发生什么**，所以按「此刻能做的事」挑：
   * - 没在跑 → 发送（空草稿时禁用占位）；
   * - 跑着 + 空草稿 → 停止；
   * - 跑着 + 有草稿 → 发送（入队，本轮结束后由泵按序自动发）。
   *
   * 同一位置只保留一颗钮（用户明确要求）。有草稿时若想中止本轮，清空草稿或按 Esc。
   */
  const hasDraft = value.trim() !== ''
  /**
   * 「有内容」= 有字**或**有可发送的附件（附件由调用方经 `allowEmptySend` 告知：
   * 附件本身就是有效内容，只发附件不打字是允许的）。
   *
   * 这两颗钮只表达「此刻能做什么」，所以判据必须是**内容**而不是「文字」：
   * 只认文字的话，「流式中 + 只有附件」会掉到停止钮那支上 —— 内容备好了却发不出去。
   */
  const hasContent = hasDraft || !!allowEmptySend
  const showSending = !!sending
  /**
   * 发送方式选择器：有草稿且支持入队时显示，准备发送 / 切换 ACP 时保留原宽并禁用。
   *
   * 跑着时不给选：那一轮还没结束，此时点发送 / 回车**都只是往队列里放**（`send` 的
   * 入队分支），「直接发送」和「放入队列」根本没有行为差异 —— 摆两个选项只会让人
   * 以为能插队开第二轮。所以跑着时退回单颗发送钮（点下去 = 入队，标题也照实说
   * 「本轮结束后自动执行」）。
   *
   * 空闲时两种去向：直接发送 = `onSubmit`（立刻开跑）；放入队列 = `onEnqueue`
   * （照入，攒着等用户排顺序 / 按启动）。回车始终走 `onSubmit`。
   */
  const { showStop, showChooser, primaryDisabled } = composerActionState({
    hasContent, canEnqueue: !!onEnqueue, streaming, sending, disabled, sendDisabled
  })
  /** 「放入队列」为什么不能点（编辑态）；真正点不点得动还要看 sendDisabled */
  const enqueueHint = enqueueDisabled
    ? tr('当前输入不能排队（编辑态 / 斜杠命令）')
    : tr('存进待发送队列，可调整顺序、可暂停')
  const sendTitle = streaming ? tr('发送（本轮结束后自动执行）') : tr('发送')

  /**
   * 最右那颗动作钮（整颗药丸）此刻代表什么：**四种状态共用同一颗钮**，只换图标 / 底色 /
   * 动作。宽度从 32 长到 ~54 的那一下由 grid 列宽补间（纯 CSS，见下面那颗
   * `LiquidGlassSurface` 的注释）。
   *
   * 文案 / 禁用分开算：停止、创建中、发送三种语义各一套，别在下标里塞三元。
   */
  const primaryTip = showStop
    ? tr('停止本轮')
    : showSending
      ? (sendingHint ?? tr('正在创建会话…'))
      : sendDisabled
        ? (sendDisabledHint ?? tr('暂时无法发送'))
        : sendTitle
  const primaryLabel = showStop
    ? tr('停止')
    : showSending
      ? (sendingHint ?? tr('正在创建会话'))
      : tr('发送')

  // ---------- 粘贴 / 拖拽上传附件 ----------
  /**
   * 只在调用方给了 `onAttachFiles`（= 这个输入框有附件区）时才接管拖放：
   *
   * - 粘贴在编辑器里接管（见上面 `pasteRef`），这里只留拖放；
   * - 拖放：监听**整张卡片**（不只正文），让「拖到输入框上」这个意图成立。
   *   `dragDepth` 计数抵消子元素之间 enter/leave 的抖动，否则光标一滑过内部元素高亮就闪。
   */
  const [dragActive, setDragActive] = useState(false)
  const dragDepth = useRef(0)
  const dragHasFiles = (e: ReactDragEvent): boolean =>
    Array.from(e.dataTransfer?.types ?? []).includes('Files')

  const handleDragEnter = (e: ReactDragEvent<HTMLDivElement>): void => {
    if (!onAttachFiles || !dragHasFiles(e)) return
    e.preventDefault()
    dragDepth.current += 1
    setDragActive(true)
  }
  const handleDragOver = (e: ReactDragEvent<HTMLDivElement>): void => {
    if (!onAttachFiles || !dragHasFiles(e)) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
  }
  const handleDragLeave = (): void => {
    if (!onAttachFiles) return
    dragDepth.current = Math.max(0, dragDepth.current - 1)
    if (dragDepth.current === 0) setDragActive(false)
  }
  const handleDrop = (e: ReactDragEvent<HTMLDivElement>): void => {
    if (!onAttachFiles) return
    dragDepth.current = 0
    setDragActive(false)
    e.preventDefault()
    const files = Array.from(e.dataTransfer?.files ?? [])
    if (files.length > 0) onAttachFiles(files)
  }

  /**
   * 窗口级护栏：往输入框**外面**（消息列表 / 侧栏）拖文件松手时，Chromium 会直接
   * **导航到那个文件**，整个应用被替换成一个 file:// 页面 —— 拖歪了就得重启。
   * 带文件的拖拽一律吞掉默认行为；输入框自己那份 drop 在冒泡到达 window 之前已处理完。
   * 只认 `Files` 类型，应用内部的 HTML5 拖拽（文本 / 元素）不受影响。
   */
  const canAttach = !!onAttachFiles
  useEffect(() => {
    if (!canAttach) return
    const reset = (): void => {
      dragDepth.current = 0
      setDragActive(false)
    }
    const swallow = (e: DragEvent): void => {
      if (!e.dataTransfer || !Array.from(e.dataTransfer.types).includes('Files')) return
      e.preventDefault()
      // 在卡片外面松手：文件不会被接住，高亮也得收掉
      if (e.type === 'drop') reset()
    }
    // Esc 取消拖拽时浏览器不会再发 card 的 dragleave —— 唯一信号是鼠标已离开窗口
    // （clientX/Y 归零），靠它收掉高亮，否则浮层会一直挂着
    const onWindowLeave = (e: DragEvent): void => {
      if (e.clientX <= 0 && e.clientY <= 0) reset()
    }
    window.addEventListener('dragover', swallow)
    window.addEventListener('drop', swallow)
    window.addEventListener('dragleave', onWindowLeave)
    return () => {
      window.removeEventListener('dragover', swallow)
      window.removeEventListener('drop', swallow)
      window.removeEventListener('dragleave', onWindowLeave)
    }
  }, [canAttach])

  // 斜线命令浮层走 Radix Popover（Portal 到 body）：输入框外层的壳有
  // `overflow-y-auto`（滚动态护栏），absolute 定位的浮层上探一截就被它裁掉
  // ——「被消息列表挡住」就是这条裁剪。Portal + side="top" 与别处「向上弹」的
  // 下拉同一套模式；焦点必须留在 textarea（onOpenAutoFocus 阻止），打字才不中断。
  const paletteVisible = paletteOpen && candidates.length > 0

  /**
   * 边框流光：**正在收音**或**文件悬停在输入框上还没松手**时点亮。
   *
   * 两种状态都是「现在这个输入框正在接收东西」，用一条沿边框跑的流光比改边框色更醒目。
   * 文件拖进 / 离开由 `dragActive` 表达（`dragDepth` 已抵消子元素抖动），收音看
   * `voice.listening`。减少动态效果时不开流光，退回一圈静态内描边（见卡片 class）。
   */
  const beamRequested = voice.listening || voice.processing || dragActive
  const beamActive = beamRequested && !reducedMotion
  /** 输入卡片的边缘流光：指针在卡片上移动时只亮边框那一圈 */
  const lens = useLiquidGlassLens()
  return (
    <Popover open={paletteVisible || mentionVisible}>
      {/*
        流光包在卡片外面（库自带 `position:relative; overflow:hidden`，并按第一个子元素的
        圆角自动定半径）。⚠️ 因此卡片上的外扩 ring 会被裁掉 —— 高亮一律用内描边 / 底色表达。
      */}
      <BorderBeam
        size="md"
        colorVariant="colorful"
        theme={theme}
        active={beamActive}
        strength={waiting && !dragActive ? 0.45 : 0.9}
      >
        <PopoverAnchor asChild>
          <div
            ref={rootRef}
            // 整张卡片是拖放区（不只 textarea）：拖到卡片任何位置都算「要加进这个输入框」；
            // `relative isolate` 供拖拽高亮浮层与边缘流光定位 / 分层
            {...lens}
            className={cn(
              // 描边 / 镜面高光 / 景深投影与「模型选择」那颗 Popover 同一套，但底色走
              // `--surface-2`（`GLASS_SURFACE_PANEL_CLASS`）：输入卡片是常驻主界面面板，
              // 必须跟随主题透明度 —— 透明主题 / 背景图下透出背景，不能钉死实色 `--popover`
              // （否则再透的主题里它也是一整块白板）；不透明主题下与主题底色一致。
              // ⚠️ 外面的 `BorderBeam` 自带 `overflow-hidden`，这里的投影会被裁掉一截
              //    —— 勾边仍靠那条淡描边，够用。
              'relative rounded-xl transition-colors',
              GLASS_SURFACE_PANEL_CLASS,
              // 拖拽 / 收音的提示交给流光，不再额外改边框色
              // 减少动态效果时的静态替代：`inset` 描边不会被流光容器的 overflow 裁掉
              reducedMotion &&
                beamRequested &&
                'shadow-[inset_0_0_0_2px_var(--primary)]'
            )}
            onDragEnter={handleDragEnter}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
          >
            {/* 拖拽高亮：`pointer-events-none` 必须——浮层不能挡住 drop 的命中目标 */}
            {dragActive && (
              <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-xl bg-primary/5">
                <span className="flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1 text-xs text-foreground shadow-sm">
                  <ImagePlus className="size-3.5 text-muted-foreground" />
                  {tr('松开以添加附件')}
                </span>
              </div>
            )}
            {/* 只过渡内容区：正文 / 语音自然撑高，操作行始终贴在卡片底部，不随展开裁切。 */}
            <div ref={attachHeight} className="overflow-clip">
              <div ref={contentRef} className="flow-root">
                {header}
                {/*
                  正文：Tiptap 编辑器（见 `composer-editor.tsx` 的文件头）。
                  点名是内联 atom 节点、引用是块级节点 —— 光标进不去、方向键一次跨过、退格整段删，
                  这些都不再靠「镜像层 + 正则」假装。
                */}
                <div className="relative">
                  <ComposerEditorProvider
                    onOpenMention={onOpenMention
                      ? (path) => onOpenMention({
                          key: `file:${path}`,
                          kind: 'file',
                          id: path,
                          label: mentionNameOf(path),
                          providerId: 'file'
                        })
                      : undefined}
                    onOpenQuote={onOpenQuote}
                  >
                    <ComposerEditor editor={editor} compact={compact} />
                  </ComposerEditorProvider>
                  {mentionPending && <progress className="sr-only" aria-label={tr('搜索中…')} />}
                  {/* 占位符由我们自己画（不用 Placeholder 扩展）：空态才出现，且不吃指针 */}
                  {value.length === 0 && placeholder && (
                    <span className="pointer-events-none absolute inset-x-0 top-0 px-3 py-2.5 text-sm leading-relaxed text-muted-foreground">
                      {placeholder}
                    </span>
                  )}
                </div>

                <VoiceStatus voice={voice} disabled={!!disabled} />
              </div>
            </div>

            {/*
              操作行：左 `leading`（附件）、右 `trailing`（模型 / ACP 模式）+ 语音 + 发送 / 停止。

              ⚠️ 两组之间的 `gap-8`（2rem = **一颗图标的宽度**）是「窄屏时的最小间距」：
              `justify-between` 只会在它之上补剩余空间，宽屏照旧被两侧撑开；窄到要挤压时，
              这 32px 是硬底 —— 宁可让中间那颗模型 pill 多截几个字，也不让左右两组贴在一起。
              权限档与上下文圆环已移到卡片下方的 `ComposerStatusBar`，不占这一行。
            */}
            <div className="flex items-center justify-between gap-8 px-2 pb-2">
              <div className="flex min-w-0 items-center gap-1">{leading}</div>
              {/* ⚠️ 右侧这组也必须 `min-w-0`：Flex 项默认 `min-width:auto`，不给就会按内容
              撑开、拒绝收缩 —— 窄面板下模型 pill（`CHAT_PILL` 的 `max-w-56`）把整组顶宽，
              连语音 / 发送钮一起挤出卡片（`justify-between` 撑不住溢出的内容）。
              给了之后 pill 才能随行宽收缩、内部文字按 `truncate` 截断，圆钮因为 `shrink-0` 原地不动。 */}
              <div className="flex min-w-0 items-center gap-2">
                {trailing}
                {voice.supported && (
                  <IconTip
                    label={
                      voice.listening || starting || waiting
                        ? micAction
                        : isMobile
                          ? tr('语音输入')
                          : voiceShortcutLabel
                            ? tr('语音输入（也可按住 {key} 说话）', { key: voiceShortcutLabel })
                            : tr('语音输入')
                    }
                  >
                    {/*
                      与停止 / 发送同一套材质（`LiquidGlassButton`），开没开都是玻璃：
                      - 没开：`contrast` 档 —— 这颗压在 `bg-surface-2` 的卡片里，纯白玻璃在浅色主题
                        下等于隐形（和白色 popover / 顶栏一个道理，见 liquid-glass.tsx）。
                      - 录音中：`accent` 档（主色底 + 玻璃高光）继续当「状态」用；里面换成
                        `WorkBars` 那三根竖条，和消息流里「正在工作」同一个记号 —— 比一颗
                        `Mic` 加整颗按钮 `animate-pulse` 更能说明「正在收声音」。
                        竖条自己就在跳，按钮就不再叠一层呼吸动画。
                    */}
                    <LiquidGlassButton
                      tone={voice.listening || starting || waiting ? 'accent' : 'contrast'}
                      aria-label={micAction}
                      disabled={disabled && !voice.busy()}
                      onClick={voice.listening ? voice.stop : waiting || starting ? voice.cancel : voice.start}
                      className="inline-flex size-8 shrink-0 items-center justify-center rounded-full p-0"
                    >
                      {voice.listening ? <WorkBars className="size-4" />
                        : starting || waiting ? <Loader2 className={cn('size-4', !reducedMotion && (starting || voice.showSpinner) && 'animate-spin')} />
                        : voice.phase === 'success' ? <Check className="size-4 text-emerald-600" />
                        : <Mic className="size-4" />}
                    </LiquidGlassButton>
                  </IconTip>
                )}
                {/*
                  最右那颗动作钮：**一颗常驻的玻璃药丸**，宽度由右半的 `width` 过渡带出来
                  —— 纯 CSS，不量宽、不换容器。

                  为什么这样才纯 CSS：原先「单颗圆钮」与「发送 + 下拉」换的是两个不同节点，
                  没有同一个可补间的 `width`。现在药丸恒在，主按钮恒占左侧 2rem，右半
                  （分隔线 + chevron）收起时 `width: 0`、展开时是它自己的固定宽度，药丸是
                  flex、宽度随子项走，于是整颗自己长出来 / 收回去。

                  ⚠️ `overflow-hidden` 只能加在右半，不能加在药丸上 —— 加在药丸上会连景深投影
                  和光圈描边一起裁掉（玻璃会变成一块硬边）。

                  四种状态共用这颗钮，只换主按钮的图标 / 底色 / 动作：
                  停止（危险色，方块）/ 创建中（转圈）/ 发送（箭头）/ 发送 + 下拉（箭头 + chevron）。
                */}
                <LiquidGlassSurface
                  // 停止是破坏性动作，跟危险钮同一档；其余都是主操作
                  tone={showStop ? 'danger' : 'accent'}
                  className={cn(
                    'flex h-8 shrink-0 items-stretch rounded-full',
                    // 按下时整颗轻微内缩，替代原来 `LiquidGlassButton` 的按下反馈
                    'transition-[scale,opacity] duration-150 ease-out motion-reduce:transition-none',
                    'active:scale-95',
                    // 不可用时整颗压暗（与单颗玻璃钮同一档）；「创建中」那颗必须亮着，
                    // 「发送 + 下拉」则是两半各管各的（见下面按钮上的 disabled:opacity-40）
                    !showChooser && !showSending && primaryDisabled && 'opacity-50'
                  )}
                >
                  <IconTip label={primaryTip}>
                    <button
                      type="button"
                      aria-label={primaryLabel}
                      aria-busy={showSending || undefined}
                      disabled={primaryDisabled}
                      onClick={showStop ? onCancel : submit}
                      className={cn(
                        'flex h-8 w-8 items-center justify-center transition-colors hover:bg-white/15 disabled:cursor-not-allowed',
                        // 展开时右半那截会把圆角切成「左半」，收起时是整圆
                        showChooser ? 'rounded-l-full' : 'rounded-full',
                        // 单颗状态整颗由外层压暗（见上面），这里只在两半并排时各自压暗自己
                        showChooser && !showSending && 'disabled:opacity-40'
                      )}
                    >
                      {showStop ? (
                        <Square className="size-4 fill-current" />
                      ) : showSending ? (
                        <Loader2 className="size-4 animate-spin" />
                      ) : (
                        <Send className="size-4" />
                      )}
                    </button>
                  </IconTip>
                  {/*
                    右半：只在「发送 + 下拉」时展开。**宽度从 0 过渡到自身宽度**（纯 CSS），
                    整颗药丸是 flex、宽度随子项走，于是药丸自己就补间长出来了。

                    宽度写成一个常量而不是靠内容撑：这一半在收起时必须能到 0，而「按内容自适应」
                    的宽度没法参与过渡（`auto` 不做补间）。尺寸 = 分隔线 1px + 箭头按钮的
                    `pl-0.5 + pr-1.5` + 图标 `size-3.5`（都是 rem，跟着根字号走，所以用 calc）。

                    收起时按钮仍在 DOM 里，`inert` + `aria-hidden` 一起退场 ——
                    否则 Tab 还会停在那颗看不见的箭头上。

                    **收起（点发送）不走补间、直接落定 0ms**：那一拍同时发生「输入框清空 →
                    整卡高度重排」和「流式首帧开始 → 每帧重渲对话区」，宽度补间是主线程
                    layout + 整套玻璃材质重绘，被挤在一起就掉帧（用户报过「动画卡顿」）。
                    展开是空闲态、没有竞争，保留 200ms 补间。
                  */}
                  <span
                    aria-hidden={!showChooser || undefined}
                    inert={!showChooser || undefined}
                    className="flex min-w-0 overflow-hidden transition-[width] ease-out motion-reduce:transition-none"
                    style={{
                      width: showChooser ? SPLIT_HALF_WIDTH : 0,
                      transitionDuration: showChooser ? '200ms' : '0ms'
                    }}
                  >
                    <span className="flex shrink-0 items-stretch" style={{ width: SPLIT_HALF_WIDTH }}>
                      {/* 分隔线用前景半透明而不是 border 变量：药丸底是主色，描边色在暗色下几乎看不见 */}
                      <span className="my-1.5 w-px shrink-0 bg-primary-foreground/25" aria-hidden />
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild disabled={primaryDisabled}>
                          <button
                            type="button"
                            aria-label={tr('选择发送方式：直接发送 / 放入队列')}
                            className="flex items-center rounded-r-full pl-0.5 pr-1.5 transition-colors hover:bg-white/15 disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            <ChevronDown className="size-3.5 opacity-80" />
                          </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent side="top" align="end" sideOffset={6} className="min-w-64">
                          <DropdownMenuItem onSelect={submit} disabled={primaryDisabled}>
                            <Send className="size-3.5" />
                            <span className="flex min-w-0 flex-col gap-0.5">
                              <span>{tr('直接发送')}</span>
                              {/* 选择器只在空闲时出现（跑着时不摆选项），所以这里是确定的「立刻」 */}
                              <span className="text-xs text-muted-foreground">{tr('立刻发出')}</span>
                            </span>
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onSelect={enqueue}
                            disabled={primaryDisabled || enqueueDisabled}
                          >
                            <Clock className="size-3.5" />
                            <span className="flex min-w-0 flex-col gap-0.5">
                              <span>{tr('放入队列')}</span>
                              <span className="text-xs text-muted-foreground">{enqueueHint}</span>
                            </span>
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </span>
                  </span>
                </LiquidGlassSurface>
              </div>
            </div>
            {/* 边缘流光：指针在卡片上移动时只亮边框那一圈（与弹窗 / 选择面板同一套） */}
            <LiquidGlassEdgeLight />
          </div>
        </PopoverAnchor>
      </BorderBeam>
      {(paletteVisible || mentionVisible) && (
        <PopoverContent
          side="top"
          align="start"
          sideOffset={8}
          // 焦点始终留在输入框里：打开不动焦点，关闭也绝不回焦到触发器 / 锚点
          // （否则选中 @ 项或 Esc 收起浮层时，Base UI 会把焦点从编辑器拽走）。
          initialFocus={false}
          finalFocus={false}
          role={paletteVisible ? 'listbox' : 'group'}
          aria-busy={!paletteVisible && mentionPending}
          aria-label={paletteVisible ? tr('斜线命令') : tr('选择要引用的内容')}
          className={cn(
            // 液态玻璃外壳与边缘流光由通用 `PopoverContent` 统一给。
            !paletteVisible && mentionFilter && 'min-h-[min(8rem,max(0px,calc(var(--available-height,calc(100dvh_-_1rem))_-_var(--app-titlebar-height,0px))))]',
            // 16rem 只是舒适上限；必须再按锚点侧的可用高度收缩，并让出外壳标题栏。
            // 系统安全区已由 Popover 的 collisionPadding 扣除，不能只拿整窗高度封顶；
            // desktop 标题栏是系统拖拽区，抬 z-index 也救不了伸进去的列表顶部。
            'flex max-h-[min(16rem,max(0px,calc(var(--available-height,calc(100dvh_-_1rem))_-_var(--app-titlebar-height,0px))))] w-[var(--anchor-width)] min-w-64 flex-col gap-0 overflow-hidden rounded-xl p-0'
          )}
        >
          {/* 滚动下放到内层：边缘流光那两层是 `absolute inset-0`，放在滚动容器里会跟着名单滚走 */}
          {paletteVisible ? (
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1">
            {candidates.map((command, i) => (
                  <button
                    key={command.name}
                    type="button"
                    role="option"
                    aria-selected={i === highlight}
                    className={cn(
                      'flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left transition-colors',
                      i === highlight ? 'bg-foreground/10' : 'hover:bg-foreground/5'
                    )}
                    onMouseEnter={() => setHighlight(i)}
                    onClick={() => {
                      const parsed = parseSlashInput(value)
                      const args = parsed?.command === command.name ? parsed.args : ''
                      if (!args && !command.noArgs) completeCommand(command)
                      else {
                        if (slashContext?.execute) slashContext.execute(command, args)
                        else { onChange(''); void command.run(slashContext!, args) }
                      }
                    }}
                  >
                    <Terminal className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline gap-1.5">
                        <span className="font-mono text-xs text-foreground">/{command.name}</span>
                        <span className="text-xs font-medium text-foreground">
                          {command.displayName}
                        </span>
                        {command.argsHint && (
                          <span className="truncate text-xs text-muted-foreground">
                            {command.argsHint}
                          </span>
                        )}
                      </span>
                      <span className="block text-xs text-muted-foreground">
                        {command.description}
                      </span>
                    </span>
                  </button>
                ))}
          </div>
          ) : mentionVisible && (
            <FileMentionList
              typesOnly={typesOnly}
              result={panelResult}
              filter={mentionFilter}
              onFilter={pickMention}
              pending={mentionPending}
              onRetry={retryMention}
              activeIndex={mentionIndex}
              onPick={pickMention}
              onHover={setMentionIndex}
            />
          )}
        </PopoverContent>
      )}
    </Popover>
  )
}

/** ACP 与内置权限共用面板：小标题 + 单行选项；右缘贴住 pill，默认向左展开。 */
export function PermissionPillContent({
  options
}: {
  options: ReadonlyArray<{ value: string; label: string; icon: ReactNode }>
}) {
  const tr = useT()
  return (
    <SelectContent
      alignItemWithTrigger={false}
      side="top"
      align="end"
      sideOffset={6}
      className="w-56"
      header={<div className="text-xs font-medium text-muted-foreground">{tr('工具权限')}</div>}
    >
      {options.map((option) => (
        <SelectItem key={option.value} value={option.value}>
          <span className="flex items-center gap-2">
            {option.icon}
            {option.label}
          </span>
        </SelectItem>
      ))}
    </SelectContent>
  )
}

/**
 * 工具权限 pill：三档（确认 / 只读 / 完全访问）。
 *
 * 主会话与容器工作台共用 —— 两边的**文案与图标必须一致**，否则同一个概念在两个地方
 * 叫法不同，用户会以为是两回事。真正的语义两边各不相同：
 * - 主会话：服务端 `guardWrite` 拦工具调用；
 * - 容器工作台：容器 bridge 按档位答复 ACP 的 `session/request_permission`。
 */
export function PermissionPill({
  value,
  onChange,
  disabled
}: {
  value: AiPermissionMode
  onChange: (mode: AiPermissionMode) => void
  disabled?: boolean
}) {
  const tr = useT()
  return (
    <Select value={value} onValueChange={(v) => onChange(v as AiPermissionMode)} disabled={disabled}>
      {/* 触发器只放图标：图标本身编码档位（只读 = 眼睛、确认 = 盾、完全访问 = 琥珀警示盾），
          档名进 tooltip 与下拉（选中项打勾）。SelectValue 换成手绘图标 —— 值是受控的，
          图标跟 `value` prop 走，不吃 Select 的自动展示。 */}
      <SelectTrigger
        className={CHAT_ICON_PILL}
        // 一排 pill 都不露右侧箭头（见 CHAT_PILL 的说明）：这颗是 Select，箭头由
        // SelectTrigger 自己渲染，所以关掉它的
        icon={false}
        aria-label={tr('工具权限：{label}', { label: permissionOption(value).label })}
      >
        {/*
          悬停只报**档位名字**（图标本身编码了档位，没有文字，光看图标认不全）。

          ⚠️ 提示必须挂在触发器**内部**（包住图标那颗 span），不能把 SelectTrigger 整个包起来：
          1. 触发器自带 `data-state`，`TooltipTrigger asChild` 注进去的状态会把它盖掉
             （见 IconTip 文件头）；
          2. 更要紧的是**回焦**：Radix 的 Select 关闭时会把焦点还给它自己的触发器，而
             `focusin` 会**冒泡**到外层 span —— 外面的 Tooltip 于是又按焦点弹一次，表现就是
             「再点一下菜单关掉了、马上又冒出来一条」（上游 radix-ui/primitives#2248）。
             span 放进按钮里、自己不可聚焦，就没有这条路径了（焦点落在按钮上，不经过它）。
        */}
        <IconTip label={permissionOption(value).label}>
          {/* `size-8`：与按钮等大（按钮 `p-0`），悬停整个可点区域都能出提示 */}
          <span className="flex size-8 items-center justify-center">
            <PermissionIcon mode={value} />
          </span>
        </IconTip>
      </SelectTrigger>
      <PermissionPillContent
        options={permissionOptions().map((option) => ({
          value: option.value,
          label: option.label,
          icon: <PermissionIcon mode={option.value} />
        }))}
      />
    </Select>
  )
}

/**
 * 权限模式的图标：完全访问给个警示色，别让它悄无声息地开着。
 * 触发器和下拉项共用（Radix 的 SelectValue 渲染的正是选中项的内容）。
 */
function PermissionIcon({ mode }: { mode: AiPermissionMode }) {
  const Icon = mode === 'readonly' ? Eye : mode === 'full' ? ShieldAlert : ShieldCheck
  return (
    <span className="flex items-center">
      {/* 颜色挂在 svg 自己身上，别挂在外层 span 上：SelectTrigger 有一条
          `[&_svg:not([class*='text-'])]:text-muted-foreground`，会盖掉 span 继承下来的琥珀色
          ——「完全访问」的警示色在触发器里就是这么被吃掉的（下拉项里没事，那边没有这条规则） */}
      <Icon
        className={cn(
          'size-3.5',
          /*
           * 两个 `!` 压掉 pill 的 `hover:[&_svg]:text-primary`（父选择器 `[&_svg]` 的特异度
           * 高于图标自己这个 class，不加 `!` 必输）：这枚图标的颜色是**档位语义**
           * —— 琥珀 = 完全访问的警示，hover 时被染成主题色等于把警示抹掉，用户明确要求
           * 权限图标 hover 不许变主色调。其余 pill 的 hover 染色不受影响（那条规则还在）。
           */
          mode === 'full' ? 'text-amber-600! dark:text-amber-500!' : 'text-muted-foreground!'
        )}
      />
    </span>
  )
}

/**
 * 模型选择那颗 pill 已经整块搬到 `ModelPicker.tsx`（受控版）：
 * 定时任务表单要的是**会话详情同一颗**（分组 + 设置齿轮 + ACP 白名单），而不是这里原先
 * 那层平铺清单；留两份就是两个功能。本文件只保留 `PermissionPill` 与 `CHAT_PILL` 这层皮。
 */
