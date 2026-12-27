'use client'

/**
 * 侧栏里的**内容组**（可折叠标题 + 内容）与**顶部动作区**。
 *
 * ## 为什么不放在 `StackedSections` 里
 *
 * `StackedSections` 管的是**分区**（`SectionShell`）：按 `grow` 权重瓜分高度、边界可拖、
 * 折叠态曾经落盘 —— 那是「布局」。这里管的是**同一个滚动区里的内容组**：折叠只切内容、
 * 不动布局高度、状态在内存里。两者语义不同，混在一个文件里必然又有人给分区挂 `onToggle`。
 *
 * ## 谁在用
 *
 * - AI Agent 侧栏（`features/chat/AgentSidebar`）：会话 / 已归档两组 + 顶部「新对话 /
 *   定时任务」；
 * - 主机侧栏（`features/hosts/HostsSidebar`）：主机与终端一组 + 顶部「新建主机 / 隧道 /
 *   脚本」（脚本清单在主区域那一页，这里只是入口）。
 *
 * 三条侧栏（AI Agent / 主机 / 插件）的**组标签**本来就是同一档视觉（`SectionHeader` 的 12px 灰字），
 * 所以抽出来之后不会出现「AI Agent 的组标签比主机的高一档」这种漂移。
 *
 * ## 高度策略只有三档（别再加第四档）
 *
 * - `size="max"`：恒封顶（`max-height: 160px`），超出在组内滚。给**上面**的组用 —— 它下面还有
 *   别的组，不封顶的话条数一多就把下面的挤出视野；
 * - `size="half"`：**按内容高度、最多占一半**（`max-height: 50%`）。同样给上面的组用，
 *   但它的条数波动很大（AI Agent 侧栏的「任务」）：固定 160px 在宽屏上只能看到几行，
 *   而内容少时又不该留一块空白 —— 内容多高就多高，到一半为止，超出在组内滚；
 * - `size="fill"`：吃剩余高度（`flex-1`），超出才在组内滚。给**最后一块**用。
 *
 * ⚠️ 别让 `max` / `half` 组在自己成为最后一块时改吃剩余高度：标签行还在它下面，
 * `flex-1` 会把下面那行推到侧栏底部（用户看到的就是「一折叠，标题自己跑到底下去了」）。
 * AI Agent 侧栏的「已归档」是最后一个 `half` 组：它保持 `half`、默认收起，展开后最多
 * 吃到一半，剩下的由上面的 `fill` 会话组吸收 —— 与这条警告说的不是一回事，别顺手改 `fill`。
 *
 * ⚠️ `half` 的 50% 是**相对外层滚动容器**的高度（不是相对侧栏）：百分比 `max-height`
 * 要一个确定高度的包含块，那个容器正是被 flex 分配好高度的那个。所以它上面还有动作区
 * （「新对话 / 定时任务」）时，一半是按**动作区之下**的剩余高度算的，符合直觉。
 * 另外它**没有** `shrink-0`：窗口太矮时它允许被压扁（组内滚），不会把下面的组挤出去。
 *
 * ## 多组侧栏：固定顺序 + 独立展开 + 可拖高度
 *
 * AI Agent 的「会话 / 已归档」就是**多组共存**的
 * 同一列：顺序**永远固定**（展开 / 收起不会像手风琴那样把点开的那组挪到最前，
 * 与 VSCode 侧栏一致），每组独立展开，可以同时展开多组。展开组都用 `size="fill"`
 * 吃剩余高度，于是：
 *
 * - 只展开上面那组：下面那组的标题被挤到底部；
 * - 只展开下面那组：上面那组只剩一行标题留在原位（顺序不变），下面那组吃满；
 * - 两组都展开：**按上次的位置分** —— 没拖过就按 `grow` 权重（调用方都传 1，即
 *   1:1；刻意不做「刚展开的组拿 3/4」，那会让收起再展开时高度变一档）；拖动**下面那组
 *   的标题行**改比例（它传 `resizeAbove`），拖过之后按记住的像素走。
 *
 * ## AI Agent 侧栏现在的接法（与上面那段「两组都 fill」不是同一个形态）
 *
 * 会话组是 `size="fill"`（吃剩余高度，高度由 `flex-grow` 决定，**没有像素值**），已归档组
 * 是 `size="half"`（内容高度、最多一半）。所以拖的是**已归档组自己的标题行**（传
 * `resizeSelf`）：拖过之后它变成 `flex: 0 0 Hpx` 的定高块（组内自己滚），上面会话组
 * 自然缩回去。别改成 `resizeAbove` —— 那要求给会话组写一个像素高度，等于把「吃满剩余
 * 高度」换成定高，窗口一变矮就露出空白。
 *
 * ⚠️ 拖过的组记住的高度**必须一直传**（另一组收起时也传，另加 `solo` 让它吃满）：
 * 只在「两组都展开」时才传、只剩一组时清成 `undefined` 的写法会让 basis 在 0 ↔ H
 * 之间过渡，与 grow 的 1 ↔ 0 一起插值，展开动画会**先冲高再缩回**（2026-11 用户
 * 反馈）。basis 恒为记住的高度、只让 grow 变化，曲线才是单调的（见 `height` / `solo`）。
 *
 * 折叠态只存内存（刷新回默认展开）；拖出来的高度是否落盘**由调用方决定** ——
 * AI Agent 侧栏的「已归档」高度目前只存内存（与展开态同一口径，刷新回默认）。
 * 折叠态不落盘：一旦持久化，改默认值或挪走内容之后老数据会把东西永久藏起来。
 *
 * ## 展开 / 收起是**高度过渡**，内容不卸载
 *
 * 内容区在收起后仍然留在 DOM 里（`flex-basis`（`half` / 定高组）、`flex-basis` /
 * `min-height`（`fill`）或 `max-height`（`max`）过渡到 0、`opacity` 到 0、`overflow-hidden`），所以动画能真的
 * 「收起来」而不是整块消失。收起时挂 `inert`，内容里的输入框 / 按钮不会被 Tab 到。
 *
 * ⚠️ 过渡里**包含 `flex-basis`**（拖动改的是它），而拖动时每帧都在改它 —— 所以拖动
 * 期间要关掉过渡（`dragging` 由本组上报、`resizing` 由父组件从另一组的回调接过来），
 * 否则高度会追着指针慢慢滑，手感发黏。
 *
 * ## 拖**下面那组**的标题行改高度（交界处不再画线）
 *
 * 多组同时展开时，交界处的抓手就是下面那组的标题行本身：在它上面上下拖，改的是
 * **上面那组**内容的高度，差额由下面那组吸收。不再单独画一条 1px 的分隔线 ——
 * 悬停光标保持折叠按钮原来的 pointer（不换成 row-resize），能拖靠 `title` 提示；
 * 真正拖起来之后才把光标切成 `grab`。
 *
 * - 方向**跟手**：往下拖，标题跟着指针走 = 上面那组长高、本组变矮（与原先拖那条线
 *   完全一致 —— 线本来就是上组的底边）；
 * - 标题行同时是折叠按钮，所以有 `DRAG_THRESHOLD` 死区：没超过几像素就只当点击；
 *   拖动结束后紧跟的那次 `click` 要吞掉，否则松手会顺带折叠/展开一次；
 * - `extra` 里的按钮不参与拖动（指针事件在那一层就 `stopPropagation`）。
 */
import {
  useLayoutEffect,
  useRef,
  useState,
  type ComponentType,
  type CSSProperties,
  type HTMLAttributes,
  type ReactNode
} from 'react'
import { Skeleton } from '@fizz/ui/skeleton'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { useDragResize } from '@fizz/agent-kit/shared/components/ResizeHandle'
import { SectionHeader } from '@fizz/agent-kit/shared/components/StackedSections'
import { observeSidebarGroupHeight } from '@fizz/agent-kit/shared/lib/sidebar-group-height'

/** `size="fill"` 的内容区最小高度（px）；拖动标题行改高度时也按它给本组留位置 */
const FILL_MIN_HEIGHT = 96

/** 拖动标题行的位移死区（px）：没超过它就算点击，标题行同时是折叠按钮 */
const DRAG_THRESHOLD = 4

/**
 * 拖动结束后吞掉紧跟的那次 `click` 的时间窗（ms）。
 *
 * 指针在标题行上松手时浏览器还会补一个 `click`，不吞掉就会「拖完顺带折叠」。
 * 用时间戳而不是布尔量：松手位置在标题行外时那个 `click` 根本不会来，布尔量会一直
 * 留着把下一次正常点击也吞掉；时间戳只覆盖松手后的这一小段。
 */
const CLICK_SUPPRESS_MS = 300

/**
 * 顶部动作区：贴在清单最上方、与下面各内容组分开的一排**整行动作**。
 *
 * 与组标签的区别是刻意的：动作是 `h-8` 圆角 + hover 底色 + 行首图标（一眼看出能点），
 * 组标签是一行 12px 灰字（只是标签）。别把动作做成 `SectionHeader`。
 *
 * `pb-2` 比顶部 `pt-1` 厚：这排动作与第一块内容组之间要留一段肉眼可见的间隔，
 * 否则几颗按钮和「任务 (n)」挤成一坨，读起来像同一个列表。
 */
export function SidebarActions({ children }: { children: ReactNode }) {
  return <div className="flex shrink-0 flex-col gap-0.5 px-2 pt-1 pb-2">{children}</div>
}

/** 动作区里的一行：图标 + 文字（+ 可选的行尾数字） */
export function SidebarAction({
  icon: Icon,
  label,
  trailing,
  title,
  disabled,
  onClick
}: {
  icon: ComponentType<{ className?: string }>
  label: string
  /** 行尾的附加内容（定时任务那种「有几条」的计数） */
  trailing?: ReactNode
  /** 悬停提示；不传就用 `label` */
  title?: string
  /** 不可用（例如正在跑同一个动作）：置灰且不吃点击 */
  disabled?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title ?? label}
      disabled={disabled}
      className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-sm text-foreground transition-colors hover:bg-primary-soft disabled:pointer-events-none disabled:opacity-50"
    >
      <Icon className="size-4 shrink-0 text-muted-foreground" />
      <span className="truncate">{label}</span>
      {trailing}
    </button>
  )
}

export interface SidebarGroupProps {
  /** 组标题（传了 `header` 时可省） */
  title?: string
  /**
   * 自定义标题行：传了就**整体替换** `SectionHeader`（标题 / 数量 / 折叠箭头 / `extra`
   * 全归调用方），同时本组**不再折叠** —— 内容恒展开、不挂拖动把手。
   *
   * 给「头部本身不是一行标签」的组用：AI Agent 侧栏的「会话」组标题栏就是一颗搜索框
   * + 筛选 / 新对话按钮（见 `AgentSidebar`）。折叠对高频列表没有意义，藏起来只会让用户
   * 以为会话没了；「已归档」那种存量清单仍然走默认 `SectionHeader`、照旧可折叠。
   */
  header?: ReactNode
  /** 标题后的数量（0 不显示括号，见 `SectionHeader`） */
  count?: number
  /** 组收起时也要提示「里面有一条没看过」 */
  dot?: boolean
  /** 缩进到 40px，与顶部动作区的文字左对齐 */
  alignIndent?: boolean
  /** 受控展开态；不传则组件自己管（默认展开） */
  open?: boolean
  onToggle?: () => void
  /** 高度策略，见文件头 */
  size?: 'max' | 'half' | 'fill'
  /** `size="fill"` 时参与瓜分剩余空间的权重（同一容器内相对值），默认 1 */
  grow?: number
  /** 标题栏右侧的操作按钮 */
  extra?: ReactNode
  /** 内容容器自己滚（默认）。传 `false` 时容器不滚，children 自己负责（例如「搜索框 + 列表」） */
  scroll?: boolean
  /** `count` 为 0 时渲染的空态内容；不给就什么都不画（侧栏各组已经不再摆「还没有…」） */
  empty?: ReactNode
  /**
   * 记住的像素高度（px）。**传了就一直是它**，另一组收起 / 展开都不清 —— 模式切换
   * 只改 `flex-grow`，`flex-basis` 恒等于它，过渡曲线才是单调的（见 `solo`）。
   *
   * - 另一组也展开：`flex: 0 0 Hpx`，固定高度，差额由下面那组吸收；
   * - 只有本组展开（`solo`）：`flex: 1 1 Hpx`，以 H 为基准长满剩余高度。
   *
   * ⚠️ 别在另一组收起时把 `height` 改成 `undefined`（曾经就是这么写的）：那样 basis
   * 会在 0 ↔ H 之间过渡，同时 grow 在 1 ↔ 0 之间过渡，两者一起插值会让另一组分到的
   * 高度在中间帧**先超过终值再回落**（2026-11 用户反馈的「展开先冲高再缩回」）。
   */
  height?: number
  /**
   * 只有本组展开（另一组已收起）时传 `true`：`height` 从「固定高度」变成「弹性基准」，
   * 本组吃满剩余高度。父组件按「两组是否都展开」取反传（`solo={!xxxResizable}`）。
   */
  solo?: boolean
  /**
   * 传了本组**标题行**就是高度拖拽把手：上下拖动改的是**上方相邻组**的展开内容高度，
   * 差额由本组自动吸收（方向跟手：往下拖 = 上组长高、本组变矮）。
   *
   * 只在「上面那组也展开」时传 —— 否则上面那组本来就吃满剩余高度，拖了也没意义。
   */
  resizeAbove?: (height: number) => void
  /**
   * 传了本组**标题行**就是「改**本组**高度」的把手（与 `resizeAbove` 相反的一端）。
   *
   * 方向跟手：往上拖本组变高、往下拖变矮，差额由**上方吃剩余高度的组**吸收（它 `flex-1`
   * 自己缩回去，不需要再写一个像素值）。
   *
   * 给**最后一块**用（AI Agent 侧栏的「已归档」）：交界处就是它的标题行，而上面那组是
   * `size="fill"`、高度由 `flex-grow` 决定 —— 没有可写的像素值，所以只能改本组的
   * `height`（`flex: 0 0 Hpx`）。与 `resizeAbove` 互斥，同时传时本模式优先。
   *
   * 收起状态下拖动无效（本组高度是 0，那次按下仍然是折叠 / 展开）。
   */
  resizeSelf?: (height: number) => void
  /** `resizeAbove` 的拖动起止：**上方那组**据此关掉自己的高度过渡（被改高度的是它） */
  onResizeDraggingChange?: (dragging: boolean) => void
  /**
   * 本组内容高度正被别处的拖动改变（父组件把另一组的 `onResizeDraggingChange` 接过来）：
   * 期间同样要关掉高度过渡，否则 `flex-basis` 的动画会追着指针慢慢滑。
   */
  resizing?: boolean
  className?: string
  /**
   * 透传到**内容容器**（`data-sidebar-group-content` 那个 div）的属性。
   *
   * 给「往组里拖东西」这类落点用：AI Agent 侧栏把目录拖进「工作区」组就登记成项目
   * （见 `AgentSidebar` 的 `handleDrop`）。`className` 会与内部那套合并；
   * `inert` / 高度内联样式 / `data-sidebar-group-content` 由本组件持有，传进来不生效。
   */
  contentProps?: HTMLAttributes<HTMLDivElement>
  children?: ReactNode
}

/**
 * 一个可折叠内容组：标题行 + （展开时）内容容器。
 *
 * 高度策略落在**内容容器**上（不是标题行）：`max` 组封顶后组内自己滚，`fill` 组吃掉
 * 外层剩下的高度 —— 这样两条侧栏的空间分配规则是同一份，不会各写一遍 flex 类名。
 */
export function SidebarGroup({
  title,
  count,
  dot,
  alignIndent,
  open,
  onToggle,
  size = 'max',
  grow = 1,
  extra,
  scroll = true,
  empty,
  height,
  solo,
  resizeAbove,
  resizeSelf,
  onResizeDraggingChange,
  resizing,
  className,
  contentProps,
  header,
  children
}: SidebarGroupProps) {
  /** `className` 与内部那套合并（见 `contentProps` 的注释），其余属性直接铺到容器上 */
  const { className: contentClassName, ...contentRest } = contentProps ?? {}
  /** 不受控时的展开态：刷新即回默认展开（不落盘 —— 落盘的折叠态会把内容永久藏起来） */
  const [internalOpen, setInternalOpen] = useState(true)
  /** 自定义标题行 = 不折叠（见 `header` 的注释）：内容恒展开，`open` / `onToggle` 都不再生效 */
  const expanded = header ? true : (open ?? internalOpen)
  const toggle = onToggle ?? (() => setInternalOpen((v) => !v))
  /** 正在拖高度：期间关掉过渡，否则 `flex-basis` 的动画会追着指针慢慢滑 */
  const [dragging, setDragging] = useState(false)
  /** 被别处（另一组的标题行）拖着：同样要关过渡 */
  const busy = dragging || resizing
  const contentRef = useRef<HTMLDivElement>(null)
  const naturalRef = useRef<HTMLDivElement>(null)
  const [naturalHeight, setNaturalHeight] = useState(0)
  const measureNaturalHeight = size === 'half' && height === undefined
  useLayoutEffect(() => {
    if (!measureNaturalHeight || !contentRef.current || !naturalRef.current) return
    return observeSidebarGroupHeight(contentRef.current, naturalRef.current, setNaturalHeight)
  }, [measureNaturalHeight])
  /** 拖动结束的时刻：紧跟的那次 `click` 要吞掉（见 `CLICK_SUPPRESS_MS`） */
  const suppressClickUntil = useRef(0)

  /**
   * 标题行拖动：两组的**交界处就是下面那组的标题行**（见文件头）。
   *
   * - `resizeAbove`：改**上方那组**的高度（交界处 = 本组顶边，往下拖上组长高）；
   * - `resizeSelf`：改**本组**的高度（给最后一块用 —— 它上面那组是 `fill`，没有可写的
   *   像素值），方向相反：往上拖本组变高。
   *
   * 起点高度与上限都从 DOM 量：按模式取标题**上面**或**下面**那块内容容器
   * （收起时它也在 DOM 里，只是高度为 0）。
   */
  const moved = useRef(false)
  const onHeaderPointerDown = useDragResize<{ startHeight: number; maxHeight: number }>({
    axis: 'y',
    // 悬停仍是折叠按钮的 pointer；只有真的拖起来才把光标换成 grab
    cursor: 'grab',
    onStart: (e) => {
      if (!resizeAbove && !resizeSelf) return null
      const content = (resizeSelf
        ? e.currentTarget.nextElementSibling
        : e.currentTarget.previousElementSibling) as HTMLElement | null
      const container = e.currentTarget.parentElement
      if (!content || !container || !content.hasAttribute('data-sidebar-group-content')) {
        return null
      }
      // 收起状态下本组高度是 0：拖它没有意义（那次按下仍然是折叠 / 展开）
      if (resizeSelf && !expanded) return null
      /**
       * 上限 = 容器高度 - 各组标题行 - 另一组的最小高度。
       * 标题行（含顶部动作区）高度由「容器高度 - 所有内容高度」反推，不必知道有几组。
       */
      const contents = Array.from(
        container.querySelectorAll<HTMLElement>('[data-sidebar-group-content]')
      )
      const contentHeight = contents.reduce(
        (sum, el) => sum + el.getBoundingClientRect().height,
        0
      )
      const headersHeight = Math.max(0, container.clientHeight - contentHeight)
      moved.current = false
      // 新的一次按下：上一次拖动残留的「吞点击」窗口不该再算数
      suppressClickUntil.current = 0
      return {
        startHeight: content.getBoundingClientRect().height,
        maxHeight: Math.max(
          FILL_MIN_HEIGHT,
          container.clientHeight - headersHeight - FILL_MIN_HEIGHT
        )
      }
    },
    onMove: (delta, drag) => {
      // 没超死区就摆动几像素不算拖：标题行同时是折叠按钮
      if (!moved.current) {
        if (Math.abs(delta) < DRAG_THRESHOLD) return
        moved.current = true
        setDragging(true)
        onResizeDraggingChange?.(true)
      }
      if (resizeSelf) {
        // 往上拖（delta < 0）= 本组变高；差额由上面吃剩余高度的组自己缩回去。
        // 下限取「起点高度」与 96 的较小值：本组本来就只有一两行时，不该一拖就先跳高
        const minHeight = Math.min(drag.startHeight, FILL_MIN_HEIGHT)
        resizeSelf?.(Math.max(minHeight, Math.min(drag.maxHeight, drag.startHeight - delta)))
        return
      }
      // 往下拖 = 本组标题跟着指针走 = 上组变高、本组变矮
      resizeAbove?.(
        Math.max(FILL_MIN_HEIGHT, Math.min(drag.maxHeight, drag.startHeight + delta))
      )
    },
    onEnd: () => {
      if (!moved.current) return
      suppressClickUntil.current = Date.now() + CLICK_SUPPRESS_MS
      setDragging(false)
      onResizeDraggingChange?.(false)
    }
  })

  /** 点标题折叠：拖动刚结束时那次 `click` 不能顺带折叠一下 */
  const handleToggle = (): void => {
    if (Date.now() < suppressClickUntil.current) return
    toggle()
  }

  /**
   * 高度样式（展开 / 收起两套，靠 `transition` 过渡出动画）。
   *
   * 收起态不是 `display:none`：内容留在 DOM 里，`fill` 组把 `flex-basis` / `min-height`
   * 收到 0，`max` 组把 `max-height` 收到 0。`half` 组无论是否拖过，都用数值 basis：
   * 未拖过时取内层自然高度与容器一半的较小值，不能只过渡百分比 max-height，
   * 否则刷新后 flex 的 auto 内容基准会让实际高度直接跳到终值；拖过后却又正常。
   *
   * ⚠️ 记住的高度在两种模式下都当 `flex-basis` 用（`solo` 时另加 `grow: 1`）：
   * 收起 / 展开另一组只改 `flex-grow`，basis 不变，过渡才是单调的。basis 跟着模式
   * 在 0 ↔ H 之间来回变、grow 同时在 1 ↔ 0 之间变，就会出现「先冲高再缩回」
   * （见 `height` 属性的注释）。
   */
  const sizeStyle: CSSProperties = expanded
    ? height !== undefined
      ? solo
        ? // 只有本组展开：以记住的高度为基准长满剩余高度
          {
            flex: `1 1 ${height}px`,
            // 下限取「记住的高度」与 96 的较小值：内容本来就矮于 96 时，刚开始拖不该先跳高
            minHeight: Math.min(height, FILL_MIN_HEIGHT),
            opacity: 1
          }
        : // 另一组也展开：固定高度，差额由另一组吸收
          {
            flex: `0 0 ${height}px`,
            minHeight: Math.min(height, FILL_MIN_HEIGHT),
            opacity: 1
          }
      : size === 'fill'
        ? { flex: `${grow} 1 0`, minHeight: FILL_MIN_HEIGHT, opacity: 1 }
        : size === 'half'
          ? // 与拖过后的路径一样在 0 ↔ 数值间过渡，仍按内容高度、最多占一半。
            { flex: `0 1 ${naturalHeight}px`, maxHeight: '50%', opacity: 1 }
          : { maxHeight: 160, opacity: 1 }
    : /*
       * 收起态。
       *
       * ⚠️ 拖过高度的组（`height !== undefined`）必须把它当 **basis 0** 来收，而不是落回
       * `auto` + `max-height: 0%`：展开态是 `flex: 0 0 Hpx`，`auto → Hpx` 与 `0% → none`
       * 都**不可插值**，浏览器会直接跳到终值 —— 表现就是「拖过一次之后，再点已归档，
       * 展开动画偶尔没了、内容直接蹦出来」。basis 0 ↔ Hpx 才是单调连续的一条线
       * （与另一组展开 / 收起时只改 `flex-grow` 的翻版）。
       */
      height !== undefined || size === 'fill'
        ? { flex: '0 0 0px', minHeight: 0, opacity: 0 }
        : size === 'half'
          ? { flex: '0 1 0px', maxHeight: '50%', opacity: 0 }
          : { maxHeight: 0, opacity: 0 }

  const body = count === 0 && empty !== undefined ? (
    <div className="px-2 py-1 text-xs leading-5 text-muted-foreground">{empty}</div>
  ) : children

  return (
    <>
      {header ?? (
        <SectionHeader
          title={title ?? ''}
          count={count}
          dot={dot}
          alignIndent={alignIndent}
          extra={extra}
          open={expanded}
          onToggle={handleToggle}
          // 收起时本组高度是 0，没有可拖的东西：别挂把手（否则标题上会留一句「拖动调整高度」）
          onPointerDown={
            resizeAbove || (resizeSelf && expanded) ? onHeaderPointerDown : undefined
          }
          dragging={dragging}
        />
      )}
      <div
        ref={contentRef}
        // 拖动标题行时靠它量「这一组占多高」（见上方 onHeaderPointerDown）
        data-sidebar-group-content=""
        // 收起后内容仍挂载（动画需要），用 inert 把它从 Tab / 读屏里摘出去
        inert={!expanded}
        {...contentRest}
        className={cn(
          'flex min-h-0 flex-col',
          // 高度走内联样式：`max` 过渡 max-height，`half` 过渡实测 basis，`fill` 带 grow 权重。
          size === 'max' && 'shrink-0',
          // 收起（或正在收起）时必须是 `overflow-hidden`：内容盒已经缩到 0，不裁剪会画到组外面
          expanded ? scroll && 'overflow-auto no-scrollbar' : 'overflow-hidden',
          !busy &&
            'transition-[flex-grow,flex-basis,min-height,max-height,opacity] duration-200 ease-out motion-reduce:transition-none',
          className,
          contentClassName
        )}
        style={sizeStyle}
      >
        {/* half 组内层保持自然高度：收起和拖动后都不换父节点，不丢列表 / 滚动现场。 */}
        {size === 'half' ? (
          <div ref={naturalRef} data-sidebar-group-natural="" className="flex shrink-0 flex-col">
            {body}
          </div>
        ) : (
          body
        )}
      </div>
    </>
  )
}

/**
 * 组内容的加载骨架：几行假行，**几何与真实行逐像素对齐**。
 *
 * 加载中把这里放进 `children`，等清单落地（`hostsLoaded` / `conversationsLoaded`）之后再
 * 交回真实列表；组本身不再渲染空态文案。
 *
 * 两种形态，对应两条侧栏各自的真实行（**内边距 / 行高都是抄行的**，不是随手给的）：
 *
 * - `variant="row"`（默认，`h-8`）：单行条目 —— 主机 / 终端（`px-1.5 py-1.5 text-sm`，
 *   行高 20 + 上下 12 = 32px）；
 * - `variant="conversation"`：三行版式的会话行 —— AI Agent 侧栏
 *   （`px-2 py-1.5`，20 项目行 + 2 + 20 标题 + 2 + 20 分支行 + 12 = 76px），
 *   与 `AgentSidebar` 的 `renderConversationRow` 同构（第三行恒占 20px，见那边的注释）。
 *
 * ⚠️ 骨架的意义就是「占位不跳」：真实行的 `px-* / py-* / 行高` 一改，这里必须同步，
 * 差几像素就会在清单落地那一刻整列抖一下（早先按 `h-7` 一律 28px 画，比会话行矮了近一半，
 * 骨架切列表时整块往上蹿）。
 *
 * 水平内边距**跟着各自的行走**（不复用调用方容器的 padding）：两条侧栏的真实行都自带
 * `px-*`，容器本身不加 —— 所以这里也不加。
 */
export function SidebarRowsSkeleton({
  rows = 3,
  variant = 'row'
}: {
  rows?: number
  variant?: 'row' | 'conversation' | 'plugin'
}) {
  return (
    <div className="flex flex-col gap-0.5" aria-busy="true" aria-hidden="true">
      {Array.from({ length: rows }, (_, i) =>
        variant === 'plugin' ? (
          <div key={i} className="flex items-center gap-2.5 px-2 py-2">
            <Skeleton className="size-10 shrink-0 rounded-lg" />
            <div className="min-w-0 flex-1 space-y-2">
              <Skeleton className={cn('h-3', i % 2 === 0 ? 'w-1/2' : 'w-2/3')} />
              <Skeleton className={cn('h-2.5', i % 2 === 0 ? 'w-4/5' : 'w-full')} />
            </div>
          </div>
        ) : variant === 'conversation' ? (
          /*
           * 三行版式：每条假行的高度必须等于会话行（76px）。
           * 三块都钉 `h-5`（`leading-5` 的行盒高度），内部只放细条 —— 行高不随条的粗细变。
           */
          <div key={i} className="flex flex-col gap-0.5 px-2 py-1.5">
            {/* ① 项目徽标 + 时间 */}
            <div className="flex h-5 min-w-0 items-center gap-1.5">
              <Skeleton className="size-4 shrink-0 rounded-[4px]" />
              <Skeleton className="h-2.5 w-1/3 shrink-0" />
              <Skeleton className="ml-auto h-2.5 w-8 shrink-0" />
            </div>
            {/* ② 会话标题 */}
            <div className="flex h-5 min-w-0 items-center">
              <Skeleton className={cn('h-3', i % 2 === 0 ? 'w-4/5' : 'w-3/5')} />
            </div>
            {/* ③ 分支 + 行尾图标槽（恒 20px，见会话行的注释） */}
            <div className="flex h-5 min-w-0 items-center gap-1.5">
              <Skeleton className="h-2.5 w-1/4 shrink-0" />
              <Skeleton className="ml-auto size-4 shrink-0 rounded-[4px]" />
            </div>
          </div>
        ) : (
          <div key={i} className="flex h-8 items-center gap-2 px-1.5">
            <Skeleton className="size-4 shrink-0 rounded-[4px]" />
            <Skeleton className={cn('h-3', i % 2 === 0 ? 'w-2/3' : 'w-1/2')} />
          </div>
        )
      )}
    </div>
  )
}
