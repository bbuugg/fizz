import type { ComponentProps, CSSProperties, ReactNode, RefCallback } from 'react'

/**
 * 文件面板的两栏骨架（纯 flex，**不用** `ResizablePanelGroup`）。
 *
 * ⚠️ 之前这里用 `@fizz/ui/resizable` 的百分比 flexGrow 分栏，左侧靠
 * `groupResizeBehavior: 'preserve-pixel-size'` 保持像素宽。但容器宽度变化（拖窄 / 拖宽
 * 侧栏）时，第一帧 flex 仍按旧百分比铺开 —— 右栏先被带着变宽 / 变窄，下一帧库的
 * ResizeObserver 才把左栏纠回像素宽、右栏再弹回来。连续拖动侧栏就是每帧弹一下。
 * 现在左栏直接写像素宽度（`shrink-0`）、右栏 `flex-1` 吃剩余，容器变化在同一帧完成，
 * 不再有「先变宽再回弹」。
 */
export function SplitFrame({
  containerRef,
  onKeyDownCapture,
  children
}: {
  containerRef: RefCallback<HTMLDivElement>
  onKeyDownCapture?: ComponentProps<'div'>['onKeyDownCapture']
  children: ReactNode
}) {
  return (
    <div ref={containerRef} onKeyDownCapture={onKeyDownCapture} className="flex h-full min-h-0 w-full bg-background">
      {children}
    </div>
  )
}

export function PaneShell({
  className,
  style,
  children
}: {
  className: string
  style?: CSSProperties
  children: ReactNode
}) {
  return <div className={className} style={style}>{children}</div>
}
