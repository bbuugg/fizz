"use client";

/**
 * 面板右上角的**自动布局**入口：点击后弹出一排可视化的布局缩略图，点哪张就按哪种
 * 方案把面板内全部标签合并到单组或拆成独立分栏铺开。主区域（ViewPanel）与右侧面板
 * （SidePanel）共用这一份。
 *
 * 「自动」需要知道面板是横屏还是竖屏（窄侧栏两个标签应该上下排，宽主区域则左右排），
 * 所以在点击那一刻从最近的 `[data-panel-root]` 实测宽高，而不是写死方向。
 */
import { useRef, useState } from 'react'
import { LayoutGrid } from 'lucide-react'
import { Popover, PopoverContent } from '@fizz/ui/popover'
import { PanelMenuTrigger } from '@fizz/agent-kit/shared/components/PanelMenuTrigger'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import type { PanelLayoutMode, PanelLayoutOrientation } from '@fizz/agent-kit/shared/lib/panel-groups'
import { cn } from '@fizz/agent-kit/shared/lib/utils'

/** 布局缩略图里的一个分栏块 */
const PANE = 'rounded-[5px] border border-foreground/20 bg-foreground/10 transition-colors group-hover:border-foreground/35 group-hover:bg-foreground/15'

function LayoutPreview({ mode }: { mode: PanelLayoutMode }) {
  if (mode === 'single') {
    return <span className={cn(PANE, 'h-full w-full')} />
  }
  if (mode === 'auto') {
    return (
      <span className="grid h-full w-full grid-cols-2 grid-rows-2 gap-1">
        <span className={PANE} />
        <span className={PANE} />
        <span className={PANE} />
        <span className={PANE} />
      </span>
    )
  }
  if (mode === 'horizontal' || mode === 'cols-2') {
    return (
      <span className="flex h-full w-full gap-1">
        <span className={cn(PANE, 'flex-1')} />
        <span className={cn(PANE, 'flex-1')} />
      </span>
    )
  }
  if (mode === 'cols-3') {
    return (
      <span className="flex h-full w-full gap-1">
        <span className={cn(PANE, 'flex-1')} />
        <span className={cn(PANE, 'flex-1')} />
        <span className={cn(PANE, 'flex-1')} />
      </span>
    )
  }
  if (mode === 'vertical' || mode === 'rows-2') {
    return (
      <span className="flex h-full w-full flex-col gap-1">
        <span className={cn(PANE, 'flex-1')} />
        <span className={cn(PANE, 'flex-1')} />
      </span>
    )
  }
  if (mode === 'main-right') {
    return (
      <span className="flex h-full w-full gap-1">
        <span className={cn(PANE, 'flex-[3]')} />
        <span className="flex flex-[2] flex-col gap-1">
          <span className={cn(PANE, 'flex-1')} />
          <span className={cn(PANE, 'flex-1')} />
        </span>
      </span>
    )
  }
  if (mode === 'main-left') {
    return (
      <span className="flex h-full w-full gap-1">
        <span className="flex flex-[2] flex-col gap-1">
          <span className={cn(PANE, 'flex-1')} />
          <span className={cn(PANE, 'flex-1')} />
        </span>
        <span className={cn(PANE, 'flex-[3]')} />
      </span>
    )
  }
  return null
}

export interface PanelLayoutMenuProps {
  /** 选定布局方式后回调；orientation 来自所在面板的实测宽高（仅 auto 使用） */
  onApply: (mode: PanelLayoutMode, orientation: PanelLayoutOrientation) => void
  className?: string
  triggerClassName?: string
}

export function PanelLayoutMenu({ onApply, className, triggerClassName }: PanelLayoutMenuProps) {
  const tr = useT()
  const anchorRef = useRef<HTMLSpanElement | null>(null)
  const [open, setOpen] = useState(false)

  const cards: Array<{ mode: PanelLayoutMode; label: string }> = [
    { mode: 'single', label: tr('合并为一组') },
    { mode: 'auto', label: tr('横竖等分') },
    { mode: 'horizontal', label: tr('横向等分') },
    { mode: 'vertical', label: tr('竖向等分') },
    { mode: 'main-right', label: tr('左一右多') },
    { mode: 'main-left', label: tr('左多右一') }
  ]

  const apply = (mode: PanelLayoutMode): void => {
    const root = anchorRef.current?.closest<HTMLElement>('[data-panel-root]')
    let orientation: PanelLayoutOrientation = 'landscape'
    if (root) {
      const rect = root.getBoundingClientRect()
      if (rect.height > rect.width) orientation = 'portrait'
    }
    onApply(mode, orientation)
    setOpen(false)
  }

  return (
    <span ref={anchorRef} className={cn('inline-flex shrink-0', className)}>
      <Popover open={open} onOpenChange={setOpen}>
        <PanelMenuTrigger
          label={tr('自动布局')}
          icon={<LayoutGrid className="size-4" />}
          triggerClassName={triggerClassName}
        />
        <PopoverContent
          side="bottom"
          align="end"
          sideOffset={6}
          className="w-auto max-w-[calc(100vw_-_1rem)] overflow-hidden rounded-2xl p-1.5"
        >
          <div className="grid grid-cols-3 gap-0.5">
            {cards.map(({ mode, label }) => (
              <button
                key={mode}
                type="button"
                aria-label={label}
                title={label}
                onClick={() => apply(mode)}
                className="group flex items-center justify-center rounded-xl p-1.5 outline-none transition-colors hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-ring/50"
              >
                <span className="flex h-14 w-20">
                  <LayoutPreview mode={mode} />
                </span>
              </button>
            ))}
          </div>
        </PopoverContent>
      </Popover>
    </span>
  )
}
