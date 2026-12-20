/**
 * 底部抽屉（Base UI Drawer）。
 *
 * 从 vaul（底层 Radix Dialog）迁过来：面板里的选择器（模型 / 权限 / 工作区…）都是
 * Base UI 的 Popover / Menu，混在两套浮层库里时，Base UI 的 popup（portal 到 body）
 * 会被 Radix 的 `DismissableLayer` 判成「抽屉外点击」—— 一点选项抽屉就关，根本选不了。
 * 统一到 Base UI 后，抽屉与内层浮层共用同一套外部点击/焦点栈，嵌套面板不会再误关抽屉。
 *
 * 只实现**底部**抽屉：当前唯一用法（手机版弹窗、长按动作抽屉）都是底部。
 * 组合对齐 Base UI 官方示例：Portal > Backdrop + Viewport（贴底 flex）> Popup（可滑动的面板）。
 *
 * 视觉手柄仍手绘一颗 div —— Base UI 的 `Drawer.Handle` 是命令式句柄，不是视觉条。
 */
import * as React from "react"
import { cn } from "cn"
import { Drawer as DrawerPrimitive } from "@base-ui/react/drawer"
import { asChildSlot } from "./polymorphic"

function Drawer({
  ...props
}: DrawerPrimitive.Root.Props) {
  return <DrawerPrimitive.Root data-slot="drawer" {...props} />
}

function DrawerTrigger({
  asChild,
  children,
  ...props
}: DrawerPrimitive.Trigger.Props & { asChild?: boolean }) {
  return (
    <DrawerPrimitive.Trigger
      data-slot="drawer-trigger"
      {...asChildSlot(asChild, children)}
      {...props}
    />
  )
}

function DrawerPortal({
  ...props
}: DrawerPrimitive.Portal.Props) {
  return <DrawerPrimitive.Portal data-slot="drawer-portal" {...props} />
}

function DrawerClose({
  asChild,
  children,
  ...props
}: DrawerPrimitive.Close.Props & { asChild?: boolean }) {
  return (
    <DrawerPrimitive.Close
      data-slot="drawer-close"
      {...asChildSlot(asChild, children)}
      {...props}
    />
  )
}

function DrawerOverlay({
  className,
  ...props
}: DrawerPrimitive.Backdrop.Props) {
  return (
    <DrawerPrimitive.Backdrop
      data-slot="drawer-overlay"
      className={cn(
        // 上沿读 `--overlay-top`（desktop 让开窗口按钮，web 覆盖成 0，手机 = 安全区），
        // 见 tokens.css。拖动时 `data-swiping` 关掉过渡，起止帧淡入淡出。
        "fixed inset-x-0 bottom-0 top-[var(--overlay-top)] z-[200] bg-black/10 supports-backdrop-filter:backdrop-blur-xs transition-opacity duration-200 ease-[cubic-bezier(0.32,0.72,0,1)] data-swiping:duration-0 data-starting-style:opacity-0 data-ending-style:opacity-0",
        className
      )}
      {...props}
    />
  )
}

function DrawerContent({
  className,
  children,
  overlayClassName,
  viewportClassName,
  ...props
}: DrawerPrimitive.Popup.Props & {
  overlayClassName?: string
  viewportClassName?: string
}) {
  return (
    <DrawerPortal data-slot="drawer-portal">
      <DrawerOverlay className={overlayClassName} />
      <DrawerPrimitive.Viewport
        data-slot="drawer-viewport"
        // 贴底的定位容器：Popup 靠 flex-end 落在底部，滑动位移由 Popup 的 transform 承担。
        className={cn("fixed inset-0 z-[200] flex items-end justify-center", viewportClassName)}
      >
        <DrawerPrimitive.Popup
          data-slot="drawer-content"
          className={cn(
            // 面板本体：贴底、上圆角、上边框。`max-h` 交给调用方（抽屉内容长短不一）。
            "group/drawer-content relative flex h-auto w-full flex-col rounded-t-xl border-t bg-popover text-sm text-popover-foreground shadow-lg outline-hidden",
            // 滑动位移来自 Base UI 的 CSS 变量；起始 / 结束帧整块移出屏幕。
            "[transform:translateY(var(--drawer-swipe-movement-y))] will-change-transform",
            "transition-transform duration-[450ms] ease-[cubic-bezier(0.32,0.72,0,1)]",
            "data-swiping:select-none data-swiping:duration-0",
            "data-starting-style:[transform:translateY(100%)] data-ending-style:[transform:translateY(100%)]",
            "data-ending-style:duration-[calc(var(--drawer-swipe-strength)*400ms)]",
            className
          )}
          {...props}
        >
          <div className="mx-auto mt-4 h-1 w-[100px] shrink-0 rounded-full bg-muted" />
          {children}
        </DrawerPrimitive.Popup>
      </DrawerPrimitive.Viewport>
    </DrawerPortal>
  )
}

function DrawerHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="drawer-header"
      className={cn(
        "flex flex-col gap-0.5 p-4 text-center md:gap-0.5 md:text-left",
        className
      )}
      {...props}
    />
  )
}

function DrawerFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="drawer-footer"
      className={cn("mt-auto flex flex-col gap-2 p-4", className)}
      {...props}
    />
  )
}

function DrawerTitle({
  className,
  ...props
}: DrawerPrimitive.Title.Props) {
  return (
    <DrawerPrimitive.Title
      data-slot="drawer-title"
      className={cn(
        "text-base font-medium text-foreground",
        className
      )}
      {...props}
    />
  )
}

function DrawerDescription({
  className,
  ...props
}: DrawerPrimitive.Description.Props) {
  return (
    <DrawerPrimitive.Description
      data-slot="drawer-description"
      className={cn("text-sm text-muted-foreground", className)}
      {...props}
    />
  )
}

export {
  Drawer,
  DrawerPortal,
  DrawerOverlay,
  DrawerTrigger,
  DrawerClose,
  DrawerContent,
  DrawerHeader,
  DrawerFooter,
  DrawerTitle,
  DrawerDescription,
}
