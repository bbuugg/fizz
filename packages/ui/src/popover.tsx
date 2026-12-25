import * as React from "react"
import { cn } from "cn"
import { Popover as PopoverPrimitive } from "@base-ui/react/popover"
import { useGlassPanel } from "./liquid-glass"
import { resolveCollisionPadding } from "./safe-area"
import { asChildSlot, usePolymorphic } from "./polymorphic"

/**
 * 锚点元素。
 *
 * Base UI 没有 `Anchor` 部件：没有 Trigger 时用 Positioner 的 `anchor` prop（元素 / ref /
 * 函数）。这里把子元素登记到 Root 的 ref 上，Content 再交给 Positioner。
 */
const PopoverAnchorContext = React.createContext<React.RefObject<Element | null> | null>(
  null
)

function Popover({
  children,
  ...props
}: PopoverPrimitive.Root.Props) {
  const anchorRef = React.useRef<Element | null>(null)
  return (
    <PopoverAnchorContext.Provider value={anchorRef}>
      <PopoverPrimitive.Root data-slot="popover" {...props}>
        {children}
      </PopoverPrimitive.Root>
    </PopoverAnchorContext.Provider>
  )
}

function PopoverTrigger({
  asChild,
  children,
  ...props
}: PopoverPrimitive.Trigger.Props & { asChild?: boolean }) {
  return (
    <PopoverPrimitive.Trigger
      data-slot="popover-trigger"
      {...asChildSlot(asChild, children)}
      {...props}
    />
  )
}

type PopoverPositionerProps = Pick<
  PopoverPrimitive.Positioner.Props,
  | "side"
  | "align"
  | "alignOffset"
  | "sideOffset"
  | "collisionPadding"
  | "collisionBoundary"
  | "collisionAvoidance"
  | "anchor"
>

function PopoverContent({
  className,
  side,
  align = "center",
  alignOffset,
  sideOffset = 4,
  collisionPadding,
  collisionBoundary,
  collisionAvoidance,
  anchor,
  /**
   * 定位策略。Base UI 默认 `absolute` —— 浮层坐标按**文档**算，滚动消息列表时
   * 弹层（如粘贴原文卡片）跟着锚点移出视口，会把文档撑出横向 / 纵向滚动条，
   * 整页出现滚动条与底部留白。这里默认 `fixed`：只相对视口，永远不影响文档尺寸，
   * 与 `tooltip.tsx` / `hover-card.tsx` 同一个理由。
   */
  positionMethod = "fixed",
  animatePosition = false,
  finalFocus,
  ref,
  ...props
}: PopoverPrimitive.Popup.Props &
  PopoverPositionerProps & {
    /** 见上：缺省 `fixed`（与 Radix 行为一致，且不会撑出文档滚动条） */
    positionMethod?: PopoverPrimitive.Positioner.Props["positionMethod"]
    /** 定位层单独过渡，不与 Popup 的开合 transform 动画争用；首帧由 Base UI 禁用过渡。 */
    animatePosition?: boolean
    /**
     * 面板元素本身。**量高度 / 给高度变化加动画**的调用方要它（如 `PickerPanel`）：
     * 那种动画只能在 DOM 节点上做（FLIP），拿不到节点就只能整体重挂载。
     */
    ref?: React.Ref<HTMLDivElement>
  }) {
  const anchorRef = React.useContext(PopoverAnchorContext)
  // 液态玻璃外壳与指针追踪（边缘流光）由通用 Popover 统一给，调用方不用各自再挂一遍。
  const glass = useGlassPanel(props)

  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Positioner
        side={side}
        align={align}
        alignOffset={alignOffset}
        sideOffset={sideOffset}
        positionMethod={positionMethod}
        collisionPadding={resolveCollisionPadding(collisionPadding)}
        collisionBoundary={collisionBoundary}
        /*
         * 默认**禁止翻到左右两侧**：上下都放不下时 Base UI 会退到 trigger 右侧 / 左侧，
         * 那一侧的 `--available-height` 接近整窗高，面板于是保持原始高度、位置还横向跳走
         * （模型选择框在窗口矮 / 距顶近时就会这样）。待在上下方向时 `--available-height`
         * 才是真实可用高度，配合调用方的 `max-h` 自动压矮。
         */
        collisionAvoidance={collisionAvoidance ?? { fallbackAxisSide: 'none' }}
        anchor={anchor ?? anchorRef ?? undefined}
        className={cn("isolate z-50", animatePosition && "transition-[top,left,right,bottom,transform] duration-200 ease-out motion-reduce:transition-none")}
      >
        <PopoverPrimitive.Popup
          {...props}
          {...glass.handlers}
          ref={ref}
          data-slot="popover-content"
          /*
           * 指针关闭不回焦（否则触发器会被 :focus-visible 描成主色边框）。
           * Base UI 把「关闭时要不要回焦」收成一个 `finalFocus` 回调，参数是交互类型：
           * 键盘关（Esc / Tab）照旧回焦，鼠标 / 触摸关就不动焦点。
           */
          finalFocus={finalFocus ?? ((closeType) => closeType === "keyboard")}
          className={cn(
            /*
             * `fill-mode-forwards` 必须跟着退场动画走：tw-animate 的 `animate-out` 默认
             * `animation-fill-mode: none`，动画一结束透明度就弹回 1。关闭时若还有别的动画
             * 把节点多留几帧（选择器关面板时清搜索词 → 高度过渡），面板就会「淡出 → 又亮
             * 一下 → 消失」，看着像被反复打开关闭。让退场停在末帧，Base UI 卸载前不再闪。
             */
            // 尺寸兜底（窄窗口 / 小屏）：`w-72` 这类固定宽度在窄视窗里会撑出屏幕，
            // 超出的部分不会「溢出窗口」而是被浏览器裁掉 —— 所以宽度封顶视口宽 - 1rem，
            // 高度封顶视口高 - 2rem（超了内部滚）。
            "relative z-50 flex max-h-[min(var(--available-height,calc(100vh_-_2rem)),calc(100vh_-_2rem))] w-72 max-w-[calc(100vw_-_1rem)] origin-(--transform-origin) flex-col gap-2.5 overflow-y-auto rounded-lg p-2.5 text-sm text-popover-foreground outline-hidden duration-100 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95 data-closed:fill-mode-forwards",
            glass.className,
            className
          )}
        >
          {glass.edge}
          {props.children}
        </PopoverPrimitive.Popup>
      </PopoverPrimitive.Positioner>
    </PopoverPrimitive.Portal>
  )
}

function PopoverAnchor({
  asChild,
  children,
  className,
  ...props
}: React.ComponentProps<"div"> & { asChild?: boolean }) {
  const anchorRef = React.useContext(PopoverAnchorContext)
  return usePolymorphic("div", asChild, children, {
    ref: anchorRef ?? undefined,
    "data-slot": "popover-anchor",
    className,
    ...props,
  })
}

function PopoverHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="popover-header"
      className={cn("flex flex-col gap-0.5 text-sm", className)}
      {...props}
    />
  )
}

function PopoverTitle({ className, ...props }: React.ComponentProps<"h2">) {
  return (
    <div
      data-slot="popover-title"
      className={cn("font-medium", className)}
      {...props}
    />
  )
}

/** 清单弹层标题栏：图标、较大的标题与可选右侧操作；列表内容自行管理滚动。 */
function PopoverPanelHeader({
  icon,
  title,
  actions,
  className,
}: {
  icon: React.ReactNode
  title: React.ReactNode
  actions?: React.ReactNode
  className?: string
}) {
  return (
    <div
      data-slot="popover-panel-header"
      className={cn("flex shrink-0 items-center gap-2 px-3 py-3", className)}
    >
      <span aria-hidden="true" className="flex size-4 shrink-0 items-center justify-center text-muted-foreground [&_svg]:size-4">
        {icon}
      </span>
      <PopoverPrimitive.Title className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
        {title}
      </PopoverPrimitive.Title>
      {actions ? <div className="flex shrink-0 items-center gap-1">{actions}</div> : null}
    </div>
  )
}

function PopoverDescription({
  className,
  ...props
}: React.ComponentProps<"p">) {
  return (
    <p
      data-slot="popover-description"
      className={cn("text-muted-foreground", className)}
      {...props}
    />
  )
}

export {
  Popover,
  PopoverAnchor,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverPanelHeader,
  PopoverTitle,
  PopoverTrigger,
}
