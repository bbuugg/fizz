/**
 * 可搜索的弹出选择面板：`Popover` 里那一套「搜索 + 列表 + 底部动作」的**唯一一份长相**。
 *
 * ## 为什么单独抽一个原语
 *
 * 工作区 / 项目 / 分支这类选择器都是同一个形状：触发器是一颗 pill，点开是一个能搜、
 * 能滚、底部固定几条动作的面板。长相散在各自的调用方里写过两轮就开始漂（搜索框一处有
 * 底色一处没有、行高一档紧一档松），所以这里把「面板 / 搜索 / 列表 / 行 / 底部动作」
 * 五件东西定型，**调用方只填数据**。
 *
 * ## 为什么不是 Radix `Select`
 *
 * `Select` 的选项必须是 `SelectItem`，把搜索框塞进 `header` 看着能跑，实际键盘 / 焦点 /
 * 筛选全是坑（输入框一敲字就撞上 Select 自己的 typeahead，选中项还会被 `ItemAligned`
 * 顶到触发器上）。这里用 `Popover` + `cmdk`：`Command` 提供方向键 / 回车选中，
 * 搜索框与底部动作各自固定，只有中间列表滚。
 *
 * ## 三段式
 *
 * ```
 * ┌──────────────────────────┐
 * │ [🔍 搜索…]               │  ← PickerSearch（固定，不随列表滚）
 * │  📁 项目 A                │  ┐
 * │  📁 项目 B                │  ├ PickerList（唯一的滚动区）
 * │  📁 项目 C                │  ┘
 * ├──────────────────────────┤  ← PickerFooter 的上边线
 * │  ＋ 新建…                 │  ← PickerAction（固定）
 * └──────────────────────────┘
 * ```
 *
 * ⚠️ 底部那块必须放在 `Command` **外面**（`footer` 槽）：`Command` 根节点接管了整棵
 * 子树的键盘事件，Enter 一律 `preventDefault` 后去选高亮项 —— 放进去的话底部按钮按
 * 回车不会触发按钮本身。
 *
 * ## 筛选由调用方算
 *
 * 面板固定 `shouldFilter={false}`：搜索要能匹配「目录路径 / 主机名」这类**不显示在行里**
 * 的字段，cmdk 只认行文本。调用方拿 `PickerSearch` 的 `value` 自己筛好再喂给
 * `PickerList`（见 `WorkspacePicker`）。
 */
import * as React from 'react'
import { CheckIcon } from 'lucide-react'
import { useCommandState } from 'cmdk'
import { cn } from 'cn'

import { Command, CommandItem } from './command'
import { useHeightTransition } from './height-transition'
import { PopoverContent } from './popover'
import { DialogContent, DialogTitle } from '@fizz/ui/dialog'
import { SearchField } from './search-field'
import { SlidingHighlight } from './sliding-highlight'
import { closeActiveTooltip } from './tooltip'
import { VirtualList, type VirtualListProps } from './virtual-list'

/**
 * cmdk 的高亮是逻辑焦点而非 DOM focus：一起保留高亮及相邻选项，键盘可持续越过窗口边界。
 * 但这里不能让 `activeKey` 触发 `scrollToIndex`：cmdk 的 value 在鼠标悬停时就会变，
 * 鼠标移出再移回或视口高度重测都会把列表重新滚向当前悬停行（甚至盖掉用户手动滚动）。
 * 初次打开由 `scrollToKey` / `commandDefaultValue` 定位；键盘上下移动由 cmdk 自带
 * `scrollIntoView({ block: 'nearest' })` 跟随。
 */
function VirtualPickerList<T>(props: Omit<VirtualListProps<T>, 'activeKey'>) {
  const activeKey = useCommandState(state => state.value)
  return <VirtualList {...props} activeKey={activeKey} scrollToActiveKey={false} />
}

/**
 * 面板外壳：`PopoverContent` + 内部的 `Command` 根 + 顶部 / 底部固定槽。
 *
 * `header` 是**面板最上方固定的一条**（不进 `Command`）：二级视图的「返回 + 标题」、
 * 分组标题这类不进列表滚动、也不参与 cmdk 键盘遍历的内容放这里。
 * 不传就什么都不画（工作区 / 分支那些选择器不需要）。
 *
 * 高度上限**必须吃 Radix 算出来的可用高度**（`--radix-popper-available-height`，由
 * `Popper.Content` 以内联变量给出，已扣掉 `collisionPadding`），再与 26rem 取小，
 * 并**再减掉 `--chrome-top`**：
 *
 * - 只写 `100dvh` 是错的：那是**整窗高度**，模型 / 工作区列表一长，面板就长到将近一屏，
 *   贴在输入框上方的面板直接顶出视口上沿 —— 搜索框被窗口裁掉，看起来像「溢出、顶部被遮挡」。
 *   Radix 的翻转只在两侧都放得下时才有用，面板比两侧空间都高时它只能留在原位溢出。
 * - `26rem` 是桌面上的舒适上限：再高就该滚了，不该继续长。
 * - `--chrome-top` 是**顶部 chrome 的几何让位**（desktop = 自绘标题栏高度；web = 0；
 *   手机 = 系统栏安全区）。必须减：Radix 的碰撞边界是整块视口，它认为标题栏那条也算
 *   「可用空间」，于是又高又长的面板会一路顶进标题栏。而 Windows 上 `-webkit-app-region: drag`
 *   是**系统级 caption 命中**（窗口过程对那条矩形返回 `HTCAPTION`，与 DOM 的 z 序无关）——
 *   面板画在标题栏上层也照样点不到，二级视图顶部的「返回 / 设置」与搜索框全部失效
 *   （用户实测：「模型选择面板的 header 点不了」）。抬 z-index 治不了，只能几何避开。
 *   与模态遮罩的 `--overlay-top` 分开（遮罩现在铺满整屏，见 `tokens.css`）。
 *
 * `min-h-0` + `flex-1` 让中间的列表收缩并自己滚（不要给列表写死 `h-*`）。
 * `dvh` 那一段只是首帧兜底：可用高度是量出来才写上去的，第一次绘制时可能还没值。
 *
 * 搜索时面板会变矮（筛掉了大部分行），高度变化由 `useHeightTransition` 补一段过渡
 * （与对话框共用同一份实现，见 `height-transition.ts`）。
 */
function PickerPanel({
  children,
  header,
  footer,
  wrapCommand,
  drawer = false,
  drawerTitle,
  className,
  commandDefaultValue,
  ...props
}: React.ComponentProps<typeof PopoverContent> & {
  /** 手机宽度下用底部抽屉承载（Dialog 在手机壳里自动呈现为 Drawer） */
  drawer?: boolean
  drawerTitle?: React.ReactNode
  /** 顶部固定区（二级的「返回 + 标题」这类）；不传 = 没有这一块 */
  header?: React.ReactNode
  /** 底部固定区（`PickerFooter`）；不传 = 没有这一块 */
  footer?: React.ReactNode
  /** 可在列表两侧放置独立控件，让它们的方向键和回车不触发 Command 选项。 */
  wrapCommand?: (command: React.ReactNode) => React.ReactNode
  /**
   * 内部 cmdk 的非受控初始高亮 value：打开时让当前选中行带上 `aria-selected="true"`。
   * 不传时 cmdk 默认高亮第一项，并会在挂载后补一拍 `scrollIntoView` 把列表拉回顶部，
   * 盖掉虚拟列表滚到当前选中项的定位。
   */
  commandDefaultValue?: string
}) {
  const panelRef = React.useRef<HTMLDivElement | null>(null)
  const attachPanel = useHeightTransition(panelRef)
  const command = (
    <Command
      shouldFilter={false}
      defaultValue={commandDefaultValue}
      className={cn(
        'h-auto min-h-0 flex-1 gap-0 bg-transparent',
        // 没有 header 时给顶部留出与底部（PickerList 的 pb-2）对称的 8px；
        // 含搜索框时搜索框自带 p-2（可能被外层容器包着），不再叠加。
        !header && 'pt-2 has-[[data-slot=search-field]]:pt-0'
      )}
    >
      {children}
    </Command>
  )

  if (drawer) {
    return (
      <DialogContent
        showCloseButton={false}
        className={cn(
          // 高度跟内容走，只在内容长时封顶到 82dvh / 48rem（否则列表只有几项也会撑出大片空白）。
          'flex max-h-[min(82dvh,48rem,calc(100dvh-var(--chrome-top,0px)))] w-full flex-col gap-0 overflow-hidden rounded-t-2xl p-0',
          className
        )}
      >
        <DialogTitle className="sr-only">{drawerTitle}</DialogTitle>
        {header}
        {wrapCommand ? wrapCommand(command) : command}
        {footer ? (
          <div className="pb-[calc(var(--safe-area-inset-bottom,0px)+1.5rem)]">
            {footer}
          </div>
        ) : null}
      </DialogContent>
    )
  }

  return (
    <PopoverContent
      {...props}
      ref={attachPanel}
      // 面板里第一颗就是搜索框（自己 `autoFocus`）；别让浮层再抢一次焦点。
      // Base UI 把 Radix 的 `onOpenAutoFocus` 换成了 `initialFocus`，`false` = 不动焦点。
      initialFocus={false}
      className={cn(
        // 液态玻璃外壳（底 / 描边 / 景深 + 边缘流光）由通用 `PopoverContent` 统一给。
        'flex max-h-[min(26rem,calc(var(--available-height,calc(100dvh_-_3rem))_-_var(--chrome-top,0px)))] w-72 flex-col gap-0 overflow-hidden rounded-xl p-0',
        className
      )}
    >
      {header}
      {wrapCommand ? wrapCommand(command) : command}
      {footer}
    </PopoverContent>
  )
}

/**
 * 顶部固定的搜索框：一颗带底色的圆角输入框，图标在左。
 *
 * 长相来自 `SearchField`（命令面板共用同一份）：`size="sm"` 让它与列表行**一致**
 * （`h-8` = 32px = `py-1.5` + 20px 行高），差一档就看得出是两套控件。
 *
 * `autoFocus` 由调用方决定（手机不聚焦：软键盘会在面板定位之后才弹出，把面板顶到键盘下）。
 */
function PickerSearch({
  className,
  onKeyDown,
  ...props
}: React.ComponentProps<'input'>) {
  return (
    <SearchField size="sm" inputClassName={className}>
      <input
        {...props}
        onKeyDown={(event) => {
          // `Command` 根节点把 Home / End 抢去当「选第一项 / 最后一项」，而这两个键在
          // 输入框里是「光标到行首 / 行尾」—— 搜索词打到一半想回去改一个字都做不到
          if (event.key === 'Home' || event.key === 'End') event.stopPropagation()
          onKeyDown?.(event)
        }}
      />
    </SearchField>
  )
}

/**
 * 中间的滚动区：**整块面板只有这里滚**，两侧留 8px 让行与搜索框左缘对齐。
 *
 * 行的高亮底色不画在行上（见 `SlidingHighlight`）：这里放一整块绝对定位的高亮层，
 * 换行时从上一行滑过去。`relative` 是它的坐标系（容器即滚动容器，坐标取内容区坐标，
 * 列表滚动时高亮跟着行一起滚）。
 */
function PickerList({
  className,
  onScroll,
  scrollToCurrent = false,
  children,
  ...props
}: React.ComponentProps<'div'> & { scrollToCurrent?: boolean }) {
  const listRef = React.useRef<HTMLDivElement | null>(null)
  const lastCurrentKeyRef = React.useRef<string | null>(null)
  React.useEffect(() => {
    if (!scrollToCurrent) return
    const current = listRef.current?.querySelector<HTMLElement>('[data-current-key]')
    const key = current?.dataset.currentKey ?? null
    if (!current || !key) {
      lastCurrentKeyRef.current = null
      return
    }
    if (lastCurrentKeyRef.current === key) return
    lastCurrentKeyRef.current = key
    current.scrollIntoView({ block: 'nearest' })
  }, [scrollToCurrent, children])
  return (
    <div
      {...props}
      ref={listRef}
      /*
       * 行上的气泡是**跟着行**定位的：快速滚轮把行带出可视区后，气泡会追到面板外
       * （甚至压在底部状态栏上），再被判定为文档溢出而撑出页面滚动条 —— 宽度一变就抖。
       * 列表一滚先收起气泡，指针重新落到某一行时它自然再出现。
       */
      onScroll={(event) => {
        closeActiveTooltip()
        onScroll?.(event)
      }}
      className={cn(
        'relative min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain px-2 pb-2 no-scrollbar',
        className
      )}
    >
      <SlidingHighlight containerRef={listRef} />
      {children}
    </div>
  )
}

/**
 * 分组小标题：列表按来源（某个模型配置 / 某个 Agent）分段时用。
 *
 * 它**不可点、不进方向键的遍历范围**（不是 cmdk item）—— 拍平后的列表只靠它分段，
 * 不再用二级菜单。`action` 放行尾的入口（设置齿轮那类）；
 * `icon` 放标题左侧的品牌标志（ACP agent 才有），没有就什么都不画。
 */
function PickerLabel({
  className,
  icon,
  action,
  children
}: {
  className?: string
  icon?: React.ReactNode
  action?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <div
      className={cn(
        'flex items-center justify-between gap-2 px-2.5 pt-2 pb-1 text-xs font-medium text-muted-foreground',
        className
      )}
    >
      <span className="flex min-w-0 items-center gap-1.5">
        {icon}
        <span className="truncate">{children}</span>
      </span>
      {action}
    </div>
  )
}

/** 列表里的一句说明（「还没有模型配置」「这组不可用」这类，不可点） */
function PickerNote({ className, ...props }: React.ComponentProps<'p'>) {
  return (
    <p
      {...props}
      className={cn('px-2.5 py-1.5 text-xs leading-relaxed text-muted-foreground', className)}
    />
  )
}

/**
 * 一行可选项：图标 + 标题 +（可选）行尾说明 +（可选）选中勾。
 *
 * 行高 32px（`py-1.5` + 20px 行高）：与全局其它下拉 / 菜单项同一档。**别往回调到
 * `py-2.5`** —— 那是第一版照参考图放大的值，用户实测「单个菜单的高度有点高」。
 *
 * 勾默认**固定占位**（有没有选中都不改行宽，切到名字最长的那一项时面板宽度才不会跳）；
 * 分支清单那类行尾已经有动作按钮的列表可以传 `reserveCheck={false}`，没勾就不占位。
 * 必须在 `PickerPanel` 里用（它渲染的是 cmdk 的 item）。
 */
function PickerItem({
  icon,
  hint,
  action,
  floatingAction,
  hoverAction,
  active = false,
  reserveCheck = true,
  className,
  children,
  ...props
}: React.ComponentProps<typeof CommandItem> & {
  /** 行首图标（16px） */
  icon?: React.ReactNode
  /** 行尾说明：远端主机名、「目录不存在」这类次要信息，超宽截断 */
  hint?: React.ReactNode
  /** 是否为当前选中项（只影响行尾那枚勾） */
  active?: boolean
  /**
   * 行尾动作（如删除按钮）。占一格固定宽度，**不随 hover 改变布局** ——
   * 显隐由调用方控制，用 `group-data-[selected=true]:opacity-100`（行本身带 `group`）。
   * 别用 `group-hover:`：列表在静止的指针下滚动时，CSS `:hover` 已经换到新行，
   * cmdk 的 `data-selected`（滑动高亮跟着它）还留在旧行，两者错位会露出一截孤零零的底色。
   */
  action?: React.ReactNode
  /**
   * 浮在**行最右侧**的动作层（设置 / 删除这类 hover 才出现的按钮）：绝对定位、不占布局，
   * 不 hover 时行里不留空位 —— 与主机列表行尾那组按钮同一做法（`HostsSidebar`）。
   *
   * 位置**不避让**行尾那枚勾：浮层压在最右侧（盖住勾位，勾在那底下也就看不见了），
   * 悬停出现的东西不被「占位的勾」往左推（2026-12 用户要求）。显隐由调用方控制。
   *
   * 触屏（`hover:none`）没有 hover、按钮常显，压上去会永久盖住勾：那里自动退回**常规流**
   * 排在勾右侧，文本让出宽度，勾照常可见。
   */
  floatingAction?: React.ReactNode
  /**
   * 行尾勾选左侧的悬停动作；带渐变遮罩，并为名称滚动让出空间。
   * 显隐跟 `data-selected`（高亮行）走，不用 `group-hover`：滚动后 CSS `:hover` 会落在
   * 没有高亮的行上，那截渐隐底会单独露出来。
   */
  hoverAction?: React.ReactNode
  /**
   * 那枚勾**没选中时也占一格**（默认 true）：切换选中项时行宽不跳，适合名称长度差异大的
   * 列表（工作区 / 模型）。false = 只有选中那一行才画出勾，其它行不留空位
   * （分支清单这类，右侧删除 / 改名按钮已经占着，勾位白留反而更碎）。
   */
  reserveCheck?: boolean
}) {
  return (
    <CommandItem
      {...props}
      data-current-key={active ? props.value : undefined}
      className={cn('group relative cursor-pointer gap-2.5 rounded-lg px-2.5 py-1.5 text-sm', className)}
    >
      {icon ? (
        <span className="flex size-4 shrink-0 items-center justify-center text-muted-foreground [&_svg]:size-4">
          {icon}
        </span>
      ) : null}
      <span
        // `data-name-text`：被截断时由 `hover-reveal.ts` 滑到行尾（与侧栏会话行同一套跑马灯）
        data-name-text
        className={cn(
          'min-w-0 flex-1 truncate',
          // 桌面：浮层绝对定位压在行最右侧（含 16px 渐隐过渡），文本让出 `pe-9` 把尾巴停在
          // 浮层左缘，跑马灯滑出来的内容不会被渐隐底压住。
          // 触屏浮层回到常规流（见下），文本宽度由 flex 自己让，不额外补 padding。
          // 显隐 / 让位一律跟 `data-selected`（高亮层同一真源），不用 `:hover` —— 滚动后
          // 指针停在别的行上时 CSS `:hover` 与高亮行会错位（见上面 `action` 的说明）。
          floatingAction && 'transition-[padding] group-data-[selected=true]:pe-9',
          hoverAction && 'transition-[padding] group-data-[selected=true]:pe-14'
        )}
      >
        {children}
      </span>
      {hint ? (
        <span className="max-w-[45%] shrink-0 truncate text-xs text-muted-foreground">{hint}</span>
      ) : null}
      {action ? <span className="flex shrink-0 items-center">{action}</span> : null}
      {hoverAction ? (
        <span
          className={cn(
            'pointer-events-none absolute inset-y-0 right-7 flex items-center rounded-r-lg bg-gradient-to-l from-popover from-70% to-transparent pl-4 pr-1.5 opacity-0 transition-opacity',
            'group-data-[selected=true]:from-primary-subtle group-data-[selected=true]:pointer-events-auto group-data-[selected=true]:opacity-100',
            '[@media(hover:none)]:static [@media(hover:none)]:bg-none [@media(hover:none)]:pl-0 [@media(hover:none)]:pr-0 [@media(hover:none)]:opacity-100',
          )}
        >
          {hoverAction}
        </span>
      ) : null}
      {reserveCheck || active ? (
        <span className="flex size-4 shrink-0 items-center justify-center">
          {active ? <CheckIcon className="size-4 text-foreground" /> : null}
        </span>
      ) : null}
      {floatingAction ? (
        <span
          className={cn(
            // 桌面：贴行最右侧（盖住勾位），hover 出现的按钮不避让那枚占位的勾、不被往左挤
            'pointer-events-none absolute inset-y-0 right-0 flex items-center pl-4 pr-1.5',
            // 渐隐底色是**不透明**的，方角会把行自己的 `rounded-lg` 右圆角盖成直角 ——
            // 半径与行一致，两段圆弧正好重合（与 `HostsSidebar` 行尾浮层同一处理）
            'rounded-r-lg',
            // 底色必须与行**当下**的底色一致，否则会跳出一块色差：
            // 选中 / hover 的底色是列表里那块滑动高亮层给的（`SlidingHighlight`，`primary-subtle`），
            // 触屏没有 hover、未选中的行露的是面板底色（`popover`）
            'bg-gradient-to-l from-popover from-70% to-transparent',
            'group-data-[selected=true]:from-primary-subtle',
            'opacity-0 transition-opacity',
            'group-data-[selected=true]:pointer-events-auto group-data-[selected=true]:opacity-100',
            // 触屏：按钮常显，再压在行上就会盖住勾（勾是选中态唯一的提示）——
            // 回到**常规流**排在勾右侧，文本由 flex 自己让出宽度；绝对定位那套渐隐底随之下岗
            '[@media(hover:none)]:static [@media(hover:none)]:bg-none',
            '[@media(hover:none)]:pl-0 [@media(hover:none)]:pr-0',
            '[@media(hover:none)]:pointer-events-auto [@media(hover:none)]:opacity-100'
          )}
        >
          {floatingAction}
        </span>
      ) : null}
    </CommandItem>
  )
}

/**
 * 底部固定区：一条上边线 + 一组动作行。
 *
 * 上边线**只画一条**：里面的「不选 / 新建 / 打开」是同一组动作，中间再切一刀就成了
 * 两套语义（用户明确要求过别切）。
 */
function PickerFooter({
  className,
  children
}: {
  className?: string
  children: React.ReactNode
}) {
  return (
    <div className={cn('shrink-0 px-2 pb-2', className)}>
      <div className="border-t border-border pt-2">{children}</div>
    </div>
  )
}

/**
 * 底部动作行（普通按钮，不走 cmdk —— 它不进方向键的遍历范围）。
 *
 * 行高与 `PickerItem` **必须一致**（32px）：两组行贴在一条分隔线两侧，差 4px 一眼就能
 * 看出是两套东西。`active` 与 `PickerItem` 同一个含义：动作行也可能是一种「选择」，
 * 靠它打勾，勾的占位尺寸也一致。
 */
function PickerAction({
  icon,
  active = false,
  className,
  children,
  ...props
}: React.ComponentProps<'button'> & {
  icon?: React.ReactNode
  active?: boolean
}) {
  return (
    <button
      type="button"
      {...props}
      className={cn(
        'flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-sm outline-hidden hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground disabled:pointer-events-none disabled:opacity-50',
        className
      )}
    >
      {icon ? (
        <span className="flex size-4 shrink-0 items-center justify-center text-muted-foreground [&_svg]:size-4">
          {icon}
        </span>
      ) : null}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      <span className="flex size-4 shrink-0 items-center justify-center">
        {active ? <CheckIcon className="size-4 text-foreground" /> : null}
      </span>
    </button>
  )
}

/** 列表为空时的一行说明（搜索结果为空 / 还没有任何可选项） */
function PickerEmpty({ className, ...props }: React.ComponentProps<'p'>) {
  return (
    <p
      {...props}
      className={cn('px-2.5 py-6 text-center text-sm text-muted-foreground', className)}
    />
  )
}

export {
  PickerPanel,
  PickerSearch,
  PickerList,
  VirtualPickerList,
  PickerLabel,
  PickerNote,
  PickerItem,
  PickerFooter,
  PickerAction,
  PickerEmpty
}
