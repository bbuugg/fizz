import * as React from "react"
import { cn } from "cn"
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog"

import { Button } from "./button"
import { orderDialogActions } from "./dialog-actions"
import { useHeightTransition } from "./height-transition"
import { useGlassPanel } from "./liquid-glass"
import { asChildSlot } from "./polymorphic"
import { XIcon } from "lucide-react"

function Dialog({
  ...props
}: DialogPrimitive.Root.Props) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />
}

function DialogTrigger({
  asChild,
  children,
  ...props
}: DialogPrimitive.Trigger.Props & { asChild?: boolean }) {
  return (
    <DialogPrimitive.Trigger
      data-slot="dialog-trigger"
      {...asChildSlot(asChild, children)}
      {...props}
    />
  )
}

function DialogPortal({
  ...props
}: DialogPrimitive.Portal.Props) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />
}

function DialogClose({
  asChild,
  children,
  ...props
}: DialogPrimitive.Close.Props & { asChild?: boolean }) {
  return (
    <DialogPrimitive.Close
      data-slot="dialog-close"
      {...asChildSlot(asChild, children)}
      {...props}
    />
  )
}

/** Base UI 里 Radix 的 `Overlay` 叫 `Backdrop`。 */
function DialogOverlay({
  className,
  ...props
}: DialogPrimitive.Backdrop.Props) {
  return (
    <DialogPrimitive.Backdrop
      data-slot="dialog-overlay"
      // Base UI 默认不给 React 上下文内嵌套的 Dialog 渲染 Backdrop；弹窗套弹窗时内层也要有自己的遮罩。
      forceRender
      className={cn(
        // 上沿读 `--overlay-top`：desktop / web / mobile 均覆盖成 0，整屏压暗（连自绘标题栏、
        // 主面板标签栏与手机状态栏区域一起盖住，弹窗打开时不能再点标签栏切换面板）。
        // 各端取值在 tokens.css / 各端 styles.css 里，组件一行判断都不用加。
        // `app-no-drag`：遮罩盖进 desktop 标题栏的 `app-drag` 带时，仍要能接收点击
        // （点遮罩关闭弹窗），不能被系统级 caption 命中拿去拖窗口。
        "app-no-drag fixed inset-x-0 bottom-0 top-[var(--overlay-top)] isolate z-50 duration-100 supports-backdrop-filter:backdrop-blur-sm data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0 data-closed:fill-mode-forwards",
        className
      )}
      {...props}
    />
  )
}

function DialogContent({
  className,
  children,
  showCloseButton = true,
  ...props
}: DialogPrimitive.Popup.Props & {
  showCloseButton?: boolean
}) {
  const contentRef = React.useRef<HTMLDivElement | null>(null)
  /**
   * 内容变化时高度不跳：弹窗高度是内容撑出来的（列表加载完、校验提示出现 / 消失、
   * 切到第二个视图），不补这段过渡就是「啪」地一截。实现见 `height-transition.ts`，
   * 与选择器面板同一份；保存 / 关闭时锁住最后可见高度，避免内容重置让退场面板塌缩。
   *
   * ⚠️ 高度由 CSS 定死的弹窗（`h-[32rem]` 那种）不受影响：量出来和原来一样，直接落定。
   */
  const attachContent = useHeightTransition(contentRef)
  // 液态玻璃外壳（实色底 / 淡描边 / 景深投影 + 跟随指针的边缘光圈）与指针追踪
  const glass = useGlassPanel(props)

  return (
    <DialogPortal>
      <DialogOverlay />
      <DialogPrimitive.Popup
        ref={attachContent}
        data-slot="dialog-content"
        className={cn(
          // 液态玻璃面板：**纯实色面板底**（`bg-popover`）+ 淡描边 + 景深投影都来自
          // `GLASS_PANEL_CLASS`；跟随指针的边缘光圈由 `LiquidGlassPanel` 铺在内容之上。
          // 遮罩本来就不压暗，所以弹窗必须自带不透明底，边界靠描边与投影勾出来。
          // ⚠️ 别再往这里加 `bg-*`：会把实色底换成别的（透明）颜色。
          //
          // `data-closed:fill-mode-forwards` 必须跟着退场动画走（与 `popover.tsx` 同一条）：
          // tw-animate 的 `animate-out` 默认 `animation-fill-mode: none`，动画一结束透明度
          // 就弹回 1。关闭时只要还有别的动画把节点多留几帧（内容变了触发的高度过渡，见
          // `height-transition.ts`），就会看到「淡出 → 又亮一下 → 消失」，看着像关了又开。
          "app-no-drag fixed top-1/2 left-1/2 z-50 grid w-full grid-cols-1 max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain [&_:where(textarea.field-sizing-content)]:max-h-[40dvh] max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 gap-4 rounded-xl p-4 text-sm text-popover-foreground outline-none duration-100 sm:max-w-sm data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95 data-closed:fill-mode-forwards",
          glass.className,
          className
        )}
        {...props}
        {...glass.handlers}
      >
        {glass.edge}
        {children}
        {showCloseButton && (
          <DialogPrimitive.Close
            data-slot="dialog-close"
            render={<Button variant="ghost" className="absolute top-2 right-2" size="icon-sm" />}
          >
            <XIcon />
            <span className="sr-only">Close</span>
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Popup>
    </DialogPortal>
  )
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-header"
      className={cn("flex flex-col gap-2", className)}
      {...props}
    />
  )
}

/** 取消用 DialogClose 或 data-dialog-dismiss 标记：横排时它是最左那颗，竖排（`<sm`）时 order 把它推到底部。 */
function DialogFooter({
  className,
  showCloseButton = false,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  showCloseButton?: boolean
}) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        "-mx-4 -mb-4 flex flex-col gap-2 rounded-b-xl p-4 max-sm:[&>[data-dialog-dismiss]]:order-last sm:flex-row sm:justify-end",
        className
      )}
      {...props}
    >
      {orderDialogActions(children, [DialogClose, DialogPrimitive.Close])}
      {showCloseButton && (
        <DialogPrimitive.Close render={<Button variant="outline" />}>
          Close
        </DialogPrimitive.Close>
      )}
    </div>
  )
}

function DialogTitle({
  className,
  ...props
}: DialogPrimitive.Title.Props) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn(
        "font-heading text-base leading-none font-medium",
        className
      )}
      {...props}
    />
  )
}

function DialogDescription({
  className,
  ...props
}: DialogPrimitive.Description.Props) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn(
        "text-sm text-muted-foreground *:[a]:underline *:[a]:underline-offset-3 *:[a]:hover:text-foreground",
        className
      )}
      {...props}
    />
  )
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
}
