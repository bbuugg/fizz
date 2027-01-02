/**
 * 面板标签条上的**一颗标签** —— 主区域多标签面板（`app/layout/PanelView`）与对话右侧
 * 多标签面板（`features/chat/SidePanel`）共用同一份。两条标签条此前各写一套：底色 / 圆角 /
 * 名字截断的让位都还算好抄，**最容易走样的恰恰是行尾那颗关闭 ×**（一处内联常占位、一处
 * 绝对定位浮层，hover 底色也各写各的）。收到这里之后，两处的标签在肉眼上就是同一套控件。
 *
 * 主区标签与侧栏圆角标签现在共用同一套规则：不 hover 时名字吃满整条标签，hover
 * 浮层浮现时才按需让位（详见下面各段）。
 *
 * ## 行尾浮层（关闭 × 及其左侧的 `actions`）是**绝对定位 + 不透明渐变底**
 *
 * 这一层现在装两样东西：`onClose` 的关闭 ×，以及 `actions` 传进来的行内动作（文件面板的
 * 「从磁盘重新读取」就挂在 × 左侧）。两者**共用同一个浮层**，于是显隐、渐变底、开合时序
 * 天生一致 —— 分开写两份迟早会漂成「一颗先出现、另一颗晚半拍」。
 *
 * 与会话行（`AgentSidebar` 的 `renderConversationRow`）同一套做法：× 平时 `opacity-0`，
 * hover 整颗标签才浮现，且浮层自带一条从标签底色渐隐到透明的底。放在 flex 流里的话，
 * 即便 `opacity-0`（只是不可见）也照样占一格 —— 名字被提前截断，而空出来的地方什么也没有。
 *
 * 渐变底是必需的（用户报的 bug）：长名字被 `truncate` 截成省略号时，如果浮层是**全透明**的，
 * 那颗 × 就直接压在文字尾巴上，两个字叠在一起谁也看不清。渐变底的颜色按标签**自己的**
 * 底色取（选中态是 `secondary`，未选中态压在面板底色 `background` 上），右端不透明、
 * 往左渐隐 —— 于是 × 下面永远是干净的底色，名字的尾巴则被渐隐盖住。名字自己再用
 * `pe-7` 让出一段（配合 `hover-reveal` 的跑马灯，见下）。
 *
 * ## 让位 padding 只在**名字会被浮层盖住**的标签上、且只在 hover 时占位
 *
 * 历史：最早是 `group-hover/tab:pe-7` + `transition-[padding]`（不 hover 不吃 padding）。
 * 它把**自适应宽度**的短标签 hover 时整个撑宽 ~28px、后面所有标签跟着往右跳 —— 用户报的
 * 「鼠标一指上去标签长度就变」（好几个面板都有）。于是改成**常驻**让位：几何稳了，但代价是
 * **没 hover 时右缘也恒留一段空位**，长名字被提前截断一截 —— 用户看到的正是这个。
 *
 * 现在两头都要，靠两条判据同时成立：
 *
 * 1. **只有名字会被行尾浮层盖住的标签才让位**（`measureTrailingRoom` 实测文字自然右缘
 *    是否落进浮层占的区间）。注意不能只看「静止时是否已截断」：内容撑开的标签在静止时
 *    刚好把文字铺到右缘（没省略号），浮层一压上来照样盖住尾巴 —— 旧判据在这里漏判，
 *     结果既不让位也不触发跑马灯（用户截图里的 `docker-entryp…` 档）。
 * 2. **hover 时先冻结标签原宽度再让位**（`frozenWidth`）：被截断的标签本来就顶到
 *    `max-w` 上限，宽度与 padding 无关；而「刚好贴边、还没到上限」的标签直接加 padding
 *    会把整颗标签撑宽。钉住原宽度后，名字在自己的盒子里折叠、尾巴由跑马灯滑出来
 *    （见 `hover-reveal`），标签条几何不随鼠标进出变化。
 * 3. **padding 是 hover 状态驱动的，不是常驻也不是 CSS `group-hover:`**：不 hover 时名字
 *    吃满整条标签；用状态驱动是为了让「冻结宽度 + 让位」在同一次提交生效，且 mouseenter
 *    里量到的宽度是静止宽度（CSS hover 样式在事件派发前就可能已按新 padding 重排过一次）。
 *
 * 于是「不 hover 时名字显示更多」与「几何不随鼠标进出变化」同时成立。
 *
 * 同一条理由也适用于「只有激活标签才有 × 左侧动作」：那会让标签宽度随「谁被激活」变化，
 * 与 hover 撑宽是同一类毛病，所以 `actions` 一律**每颗标签都给**（文件面板的刷新即如此）。
 *
 * ## 触摸设备
 *
 * 没有 hover 能力（`hover: none`）时 × **常驻**（就是下面那条 `hover:none` 的常驻分支）：
 * Tailwind v4 把 `hover:` / `group-hover:` 变体包进 `@media (hover: hover)`，触摸端那两条
 * 规则会被媒体查询整个排除，只留基座的 `opacity-0` —— 按钮永远隐形，标签关不掉（实测过）。
 * 判据用**能力**（`hover: none`）而不是视口宽度（`max-md`）：触屏笔记本既窄又有鼠标。
 *
 * 触摸端常显的浮层改为 **flex 流内元素**（`[@media(hover:none)]:static`），不再绝对定位
 * 压在名字上，也不再靠动态 `pe-*` 让位：padding 会改变标签宽度，触发 ResizeObserver
 * 重测 → 撤 padding → 再重测，`.env` 这类短名标签会持续闪烁；`.gitignore` 则在 padding
 * 被撤掉的帧里被刷新 / 关闭按钮盖住文字。桌面端仍保留 hover 才浮现的绝对定位浮层与冻结
 * 宽度逻辑，两端互不干扰。
 *
 * ## 名字能不能滑
 *
 * `data-name-text` 是给 `shared/lib/hover-reveal.ts` 定位「要被滑动的那个」用的：hover
 * 整颗标签时，名字若被截断就自己滑到行尾（跑马灯），移开复位。这里在根节点上挂
 * `onMouseEnter` / `onMouseLeave` 代劳，调用方不必各自再接一遍。
 */
import { type ComponentProps, type ReactNode, type Ref, useCallback, useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { Input } from '@fizz/ui/input'
import { Skeleton } from '@fizz/ui/skeleton'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { resetTruncatedName, revealTruncatedName } from '@fizz/agent-kit/shared/lib/hover-reveal'
import { RowActionButton } from '@fizz/agent-kit/shared/components/RowAction'
import { RowHoverActions } from '@fizz/agent-kit/shared/components/HoverRevealRow'
import type { TabStatus, TabStatusTone } from '@fizz/agent-kit/shared/lib/tab-decorations'

/**
 * 状态点的语义色。只在这里定一次 —— 标签条（主区域 / 侧栏）共用同一套视觉，
 * 外部（`tab-decorations.ts`）只能选 `tone`，不能自带颜色，免得同一排标签里出现
 * 三种「绿」。
 */
const STATUS_TONE: Record<TabStatusTone, string> = {
  busy: 'bg-primary animate-pulse',
  waiting: 'bg-amber-500',
  ok: 'bg-emerald-500',
  error: 'bg-destructive'
}

export interface PanelTabProps extends ComponentProps<'div'> {
  /** 是否是当前活动标签（底色更实） */
  active: boolean
  /**
   * 视觉变体：
   * - `'pill'`（默认）：圆角 + 灰底选中态 —— 对话右侧 `SidePanel`、文件面板的标签条用它；
   * - `'tab'`：主区域的融合标题栏，底部 2px 指示线颜色由分组焦点决定。
   */
  variant?: 'pill' | 'tab'
  /** 标签条上的短名 */
  label: string
  /** 悬停提示（更完整的描述） */
  title: string
  /** 名字还在等异步数据：名字位置显示骨架条，而不是占位文案 */
  loading?: boolean
  /** 类型图标：一列标签里混着「对话 / 主机 / 终端」几种东西，光看名字分不出来 */
  icon: ReactNode
  /**
   * 图标右上角的状态点（终端活着 = 绿、已退出 = 红）。**绝对定位**盖在图标上，
   * 不参与布局 —— 标签的 `min-w` / hover 让位 / 截断那套几何必须与没有它时完全一致
   * （见文件头「宽度必须稳定」）。
   */
  status?: TabStatus
  /**
   * 未保存标记：图标**左上角**的黄色小点（绝对定位、不参与布局）。
   *
   * 与 `status`（右上角、语义色）分开：文件标签「改了没保存」是独立维度，且必须在
   * 左上角 —— 右上角常被终端状态点占着，两颗点挤一处分不清。
   */
  dirty?: boolean
  /** 点标签：切过去 */
  onActivate: () => void
  /** 关闭这一颗；不传则不渲染关闭 × */
  onClose?: () => void
  /**
   * 关闭 × **左侧**的行内动作（文件面板的「从磁盘重新读取」走这里）。
   *
   * 与 × 同处一个浮层：**同样只在 hover 整颗标签时浮现**（触摸设备常显）。刻意不做成
   * 「只有激活标签才有」—— 那会让标签宽度随「谁被激活」变化，与下面 `pe-7` 那条
   * 「宽度必须稳定」是同一条理由。
   *
   * 传了它名字的让位会相应加宽（见下面 `showActions` 的 padding 分支）。
   */
  actions?: ReactNode
  /** 就地重命名态：显示输入框而不是「图标 + 名字」（主区域标签支持，侧栏标签暂不支持） */
  renaming?: boolean
  /** 重命名草稿 */
  renameValue?: string
  onRenameChange?: (value: string) => void
  /** 提交重命名（回车 / 失焦） */
  onRenameSubmit?: () => void
  /** 放弃重命名（Esc） */
  onRenameCancel?: () => void
  /**
   * 重命名输入框的 ref。
   *
   * 存在的唯一理由：**`autoFocus` 在这里不一定抢得到焦点**。标签的重命名是从右键菜单
   * 点进来的，而 Radix 模态菜单的 `FocusScope` 在**退场动画期间仍然活着**（`Presence`
   * 要等 `animationend` 才卸载内容），它会立刻把任何外部 `focus()` 拽回菜单项 ——
   * 于是输入框挂出来时是「有框、没焦点」。调用方要等菜单真正卸载后（`onCloseAutoFocus`）
   * 拿这个 ref 再补一次焦点，见 `PanelView` 的 `onCloseAutoFocus`。
   */
  renameInputRef?: Ref<HTMLInputElement>
  /**
   * 叠在标签之上的额外内容（主区域的拖拽落区提示走这里）。
   * 关闭 × 之后渲染，所以调用方给的东西要自带 `pointer-events-none`。
   */
  children?: ReactNode
}

export function PanelTab({
  active,
  variant = 'pill',
  label,
  title,
  loading = false,
  icon,
  status,
  dirty,
  onActivate,
  onClose,
  actions,
  renaming = false,
  renameValue = '',
  onRenameChange,
  onRenameSubmit,
  onRenameCancel,
  renameInputRef,
  className,
  style,
  onMouseEnter,
  onMouseLeave,
  children,
  ...rest
}: PanelTabProps): React.ReactElement {
  const tr = useT()
  /** 是否有那颗关闭 ×（重命名态不显示）。也决定名字要不要为它让出这段留白。 */
  const showClose = !renaming && !!onClose
  /** 是否有 × 左侧那组行内动作；它和 × 共用同一个浮层与同一套显隐 */
  const showActions = !renaming && actions != null
  /** 行尾浮层要不要渲染（有 × 或有行内动作） */
  const showTrailing = showClose || showActions

  /**
   * 名字**此刻是否被截断**（实测，见文件头第 1 条）。只有它会决定 hover 时要不要让位：
   * 没被截断的标签一让位就会整颗撑宽（后面标签跟着跳），被截断的不会（宽度已由上限定）。
   */
  const [needsTrailingRoom, setNeedsTrailingRoom] = useState(false)
  /** 指针是否停在本标签上：hover 时名字在滑动 / 让位，不能拿这份几何去判重叠 */
  const [hovered, setHovered] = useState(false)
  /**
   * hover 期间冻结的标签宽度（px）。
   *
   * 名字被浮层顶到时，名字要让出 `reserve` 的 padding —— 若标签本身还**没顶到宽度上限**
   * （内容撑开的标签、或只差一点才到 `max-w`），直接加 padding 会把整颗标签撑宽、后面的
   * 标签跟着跳。hover 前记下原宽度钉住，让名字在自己的盒子里折叠 + 跑马灯，几何不动。
   */
  const [frozenWidth, setFrozenWidth] = useState<number | null>(null)
  const nameRef = useRef<HTMLSpanElement | null>(null)
  const hoveredRef = useRef(false)

  /** 行尾浮层要占的宽度（px），与下面让位 padding 的 `pe-*` 同源：`pe-7`=28、`pe-14`=56 */
  const trailingReserve = !showTrailing ? 0 : showActions ? 56 : 28

  /**
   * 量「末段文字会不会被行尾浮层盖住」—— 判据是文字自然右缘（`Range`，不受裁剪影响）
   * 是否落进浮层占的 `trailingReserve` 区间。
   *
   * 不能直接复用 `isNameTruncated`（只判「静止时是否已溢出」）：内容撑开的标签在静止时
   * 刚好把文字铺到右缘（没截断、没有省略号），浮层一压上来照样盖住尾巴 —— 用户看到的
   * 「hover 后右侧遮挡在上面了，左边却没有滚动」就是这一档：旧判据为 false，于是既不让位
   * 也不触发跑马灯。这里改成按「浮层会不会盖到文字」判定，静止已截断与刚好贴边都算。
   *
   * ⚠️ 按**没有让位 padding** 的几何量：hover 期间不量（`hoveredRef`），退出后补一次；
   * 读按钮内容盒右缘（而不是名字 span 的右缘）才拿得到「名字最多能铺到哪」。
   */
  const measureTrailingRoom = useCallback(() => {
    const el = nameRef.current
    const btn = el?.parentElement
    if (!el || !btn) return
    const btnRect = btn.getBoundingClientRect()
    // 面板隐藏（display:none）时所有矩形都是 0，别把「量不到」判成要占位
    if (btnRect.width <= 0) return
    if (!showTrailing) {
      setNeedsTrailingRoom(false)
      return
    }
    const padRight = Number.parseFloat(window.getComputedStyle(btn).paddingRight) || 0
    const availableRight = btnRect.right - padRight
    const range = document.createRange()
    range.selectNodeContents(el)
    const textRight = range.getBoundingClientRect().right
    setNeedsTrailingRoom(textRight > availableRight - trailingReserve + 2)
  }, [showTrailing, trailingReserve])

  /*
   * 名字长度（`label`）、浮层结构（`actions` / `onClose`）或标签宽度变了都要重量：
   * 标签条被拖窄、窗口缩放、字体加载完都会改变可用宽度，`ResizeObserver` 覆盖这几种。
   */
  useEffect(() => {
    if (loading) return
    measureTrailingRoom()
    const el = nameRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => {
      if (!hoveredRef.current) measureTrailingRoom()
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [measureTrailingRoom, label, loading, variant])

  const freeze = hovered && needsTrailingRoom && frozenWidth != null

  return (
    <div
      /*
       * `{...rest}` 放在前面：调用方从 Radix `asChild` 或拖拽源带进来的 `ref` / `onContextMenu`
       * 等原样透到根节点上，下面显式的鼠标处理器与 `className` 覆盖它们。
       */
      {...rest}
      onMouseEnter={(e) => {
        hoveredRef.current = true
        // 触摸端没有 hover 态（浮层常显、让位常驻），不冻结宽度，免得两头 padding 打架
        if (window.matchMedia('(hover: hover)').matches) {
          if (needsTrailingRoom) {
            // 先钉宽度再让位（让位 padding 由状态驱动，此刻还没生效，量到的是静止宽度）
            setFrozenWidth(e.currentTarget.getBoundingClientRect().width)
          }
          setHovered(true)
        }
        onMouseEnter?.(e)
        revealTruncatedName(e.currentTarget)
      }}
      onMouseLeave={(e) => {
        hoveredRef.current = false
        setHovered(false)
        setFrozenWidth(null)
        onMouseLeave?.(e)
        resetTruncatedName(e.currentTarget)
        // 让位 padding 刚撤掉，等一帧重量
        window.requestAnimationFrame(measureTrailingRoom)
      }}
      style={freeze ? { ...style, width: frozenWidth } : style}
      className={cn(
        // `relative` 是行尾关闭浮层的定位基准；`min-w-0` 让名字能被截断
        'group/tab relative flex min-w-0 items-center transition-colors',
        variant === 'tab' ? 'h-full' : 'h-7 rounded-md',
        active ? 'text-foreground' : 'text-muted-foreground',
        variant === 'pill' && (active ? 'bg-primary-soft' : 'hover:bg-primary-soft'),
        className
      )}
    >
      {renaming ? (
        <Input
          ref={renameInputRef}
          autoFocus
          value={renameValue}
          onChange={(e) => onRenameChange?.(e.target.value)}
          // 在输入框里拖选文字不该把整颗标签拖起来（dragstart 会冒泡到标签这个拖拽源）
          onDragStart={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            if (e.key === 'Enter') onRenameSubmit?.()
            else if (e.key === 'Escape') onRenameCancel?.()
          }}
          onBlur={onRenameSubmit}
          className="mx-1 h-5.5 w-36 min-w-0 px-1.5 py-0 text-sm"
        />
      ) : (
        <button
          type="button"
          title={title}
          aria-pressed={active}
          onClick={onActivate}
          className={cn(
            'flex min-w-20 items-center gap-1.5 px-2 py-0.5 text-sm',
            // 不常驻预留行尾浮层宽度：名字吃满整条标签，只有 hover 浮层上来时才由名字自己
            // 让位（见下面名字 span 的 `group-hover/tab:pe-*`），否则整条标签会白白少显示一截。
            variant === 'tab' && 'h-full flex-auto text-[0.8125rem]'
          )}
        >
          {/*
            图标尺寸在共享组件里**统一**成 `size-3.5`：调用方各传各的（主区域 `size-3.5`、
            侧栏 `size-4`），不归一的话同一条标签在两处的图标大小就对不上。`[&>svg]:size-3.5`
            比 svg 自己那个 `size-4` 多一个类型选择器（0,1,1 > 0,1,0），所以压得过调用方的尺寸。

            ⚠️ `inline-flex items-center` 不是装饰，是**对齐用**的。图标在 `<span>` 里是
            inline 级盒子，会按**基线**排进这一行的 line box（`text-sm` 的行高 20px，基线约在
            14px 处）：svg 的基线是它的下边缘，于是被顶高约 3px；而 `TypingBubble` 这种
            `inline-flex` 的基线取自内部第一个子项（那几个没有文字的圆点），于是被压低约 3px。
            两者方向相反，一个「看着偏高」一个「明显偏下」—— 用户报的就是后者。把这一格改成
            flex 容器，图标成了 flex 项，靠 `items-center` 居中，基线彻底不参与，谁传进来都
            落在同一根中线上。

            `relative` 只为下面那颗状态点定位：点是**绝对定位**的，图标本身仍是原来的
            `size-3.5` 盒子 —— 标签宽度、hover 让位、截断测量都不受它影响。
          */}
          <span className="relative inline-flex shrink-0 items-center justify-center [&>svg]:size-3.5">
            {icon}
            {/* 未保存：图标左上角黄点，绝对定位不占位（与右上角 status 点错开） */}
            {dirty && (
              <span
                className="absolute -left-0.5 -top-0.5 size-1.5 rounded-full bg-amber-500"
                title={tr('未保存')}
                aria-label={tr('未保存')}
                role="img"
              />
            )}
            {/*
              6px（`size-1.5`）的小点，压在图标右上角，半颗盖在图标上。尺寸刻意不跟着图标
              缩放：再小就在 1x 屏上糊成一粒灰，再大就把图标盖住了。
            */}
            {status && (
              <span
                className={cn(
                  'absolute -right-0.5 -top-0.5 size-1.5 rounded-full',
                  STATUS_TONE[status.tone]
                )}
                title={status.label}
                aria-label={status.label}
                role="img"
              />
            )}
          </span>
          {/*
            名字要能滑，就得是溢出裁剪的**滚动容器**：`truncate` 的 `overflow:hidden`
            正好满足（见 hover-reveal 文件头第 1 条）。

            ⚠️ 让位用的是这个 span 自己的 `padding-inline-end`，**不能**挪到外层 `button`
            上、也**不能**改成 margin：`hover-reveal` 的 `tailDistance` 读的正是它。

            ⚠️ 这段让位**只在名字会被浮层盖住时、且只在 hover 时**才占位（见文件头）：不 hover
            时名字吃满整条标签（这正是用户要的「别因为看不见的按钮提前截断」）；hover 时标签
            宽度先被冻结成静止宽度，所以加这段 padding 不会撑宽标签、也不会「鼠标一进来整条
            标签就变宽」。**别改回常驻 `pe-7` / `pe-14`**（那就是「不 hover 也白白少显示一截」）。
          */}
          {loading ? (
            <Skeleton className="h-3 w-16 shrink-0 rounded bg-foreground/10" aria-hidden />
          ) : (
            <span
              ref={nameRef}
              data-name-text
              className={cn(
                'min-w-0 truncate',
                // 名字会被行尾浮层盖住时：hover 才让位（由状态驱动，和冻结宽度同一次提交生效 ——
                // 用 CSS `group-hover:` 的话浏览器在 mouseenter 前就已按 hover 样式重排过一次，
                // 拿到的「原宽度」已经是撑宽后的值）
                freeze && (showActions ? 'pe-14' : 'pe-7')
              )}
            >
              {label}
            </span>
          )}
        </button>
      )}

      {/*
        行尾浮层：**绝对定位**在标签右缘、hover 整颗标签才浮现 —— × 与 `actions` 共用这一层
        （两颗一起浮现 / 一起消失，不会一颗在另一颗不在这）。渐变底的取色跟着标签自己的
        选中态走（见文件头）。
      */}
      {showTrailing && (
        <RowHoverActions
          group="tab"
          // 主区式标签的渐变底按标签当下底色（`--tab-bg`，见 panel-tab.css）取色：
          // 悬停 / 选中 / 各主题覆盖都自动对上，不会在右缘露出一条异色边。
          style={variant === 'tab' ? { background: 'linear-gradient(to left, var(--tab-bg, transparent) 70%, transparent)' } : undefined}
          className={cn(
            // 标签的浮层比列表行更贴边（整颗标签就是一颗圆角块）
            'px-1',
            // 渐变底由本处提供（RowHoverActions 默认不加，以免盖住列表行的 hover 底色）：
            // 默认取标签条底色，下面再按选中 / hover 覆盖。
            variant === 'pill' && 'bg-gradient-to-l from-background from-70% to-transparent',
            // ⚠️ 这层浮层的圆角必须与标签根**同值**：它是整高矩形，右缘与标签右缘重合；
            // 不跟着走的话它会把标签右上 / 右下那两道圆角盖成直角 —— 表现为「hover 一出现
            // 关闭 ×，标签就没圆角了」）。用 `rounded-[inherit]` 直接继承标签根算出来的
            // 圆角：pill 变体是 `rounded-md`，主区域 / 文件面板的 `.workspace-tab` 则由主题的
            // tabStyle 给（browser 10px / pill 999px / card 6px…），写死任何一个值都对不上。
            'rounded-[inherit]',
            // 主区标签同样只在 hover / 键盘聚焦时浮现（选中态不再常显），否则名字吃满整条
            // 标签时会被浮层盖住尾巴。
            variant === 'tab' && 'px-0.5 focus-within:opacity-100',
            // 渐隐底必须跟着标签**当下**的底色走：选中用主题色淡底；未选中平时是透明的
            // （露出标签条的 background），hover 时会铺上 primary-soft —— 所以鼠标 hover 时
            // 渐变也切成 primary-soft，否则右缘那 30% 会是一条与标签底色对不上的白边。
            // 触屏没有 hover：未选中项靠 `[@media(hover:none)]` 常显，渐变保持 background 才对。
            variant === 'pill' && (active ? 'from-primary-soft' : 'group-hover/tab:from-primary-soft'),
            /*
             * 触摸设备没有 hover 态：行尾浮层常显，直接改成 flex 流内元素。
             * 不能继续绝对定位 + 动态 `pe-*` 让位：padding 会改变标签宽度，触发
             * ResizeObserver 重测 → 撤掉 padding → 再触发，标签在 `.env` 这类短名上
             * 会不停闪；静态布局下名字自己截断，既不盖字也没有多余空隙。
             */
            '[@media(hover:none)]:static [@media(hover:none)]:shrink-0 [@media(hover:none)]:pl-0 [@media(hover:none)]:pr-1 [@media(hover:none)]:bg-none!'
          )}
        >
          {/* 行内动作在 × **左侧**（文件面板的「从磁盘重新读取」） */}
          {showActions && <div className="flex items-center gap-0.5">{actions}</div>}
          {showClose && onClose && (
            <RowActionButton
              title={`关闭${label}`}
              aria-label={`关闭${label}`}
              // 主区标签的关闭钮固定 24px（触屏可点面积已够），必须覆盖 ROW_ACTION_CLASS
              // 触摸端的 p-1.5：24px 盒子里再塞 6px 内边距会把 content box 挤到 12px，
              // 14px 图标在 grid 里向下溢 1px —— 手机上 × 看着偏下的根因。
              className={cn(
                'hover:text-destructive',
                variant === 'tab' && 'grid size-[24px] place-items-center p-0 [@media(hover:none)]:p-0'
              )}
              onClick={onClose}
            >
              <X className="size-3.5" />
            </RowActionButton>
          )}
        </RowHoverActions>
      )}

      {children}
    </div>
  )
}
