/**
 * 「hover 整行才浮现」的两件套：行尾动作浮层 + 名字跑马灯。
 *
 * 三个地方是同一套交互：git 面板的文件行（`ChangeRow`）、变更树的目录行（`GitChangeTree`）、
 * 标签条上的一颗标签（`PanelTab`，主区域 `PanelView` 与侧栏 `SidePanel` 共用）。原先各写
 * 一份字面量，于是同一件事漂成三种：命名 group、触摸端常显、跑马灯复位各写各的。
 *
 * ## 渐变底是可选的，别默认加
 *
 * 名字用 `pe-*` 让出一段，但「让位」和「遮底」是两件不同的事：让位靠 `pe-*` 把文字
 * 截在浮层左边，遮底靠浮层自己的 `from-*` 渐变盖住滚动时从按钮下面扫过去的尾巴。
 *
 * 需要哪种由调用方决定，这里不替所有行做决定：
 * - git 面板的文件行 / 目录行、标签条上的标签：行在滚动容器里，文字会从按钮底下穿过，
 *   所以传 `bg-gradient-to-l from-surface-1（或 from-background）from-70% to-transparent`；
 * - 代价是渐变的不透明段会盖掉行的 hover 底色一截（`hover:bg-foreground/10`），
 *   静态不滚动的行可以不加。
 *
 * ## group 必须是**命名** group
 *
 * 浮层的显形靠 `group-hover/row:`（或 `/tab:`）：裸 `group-hover:` 会被外层任意 `.group`
 * 误触发（消息气泡就挂着裸 `group`）。所以 `HoverRevealRow` 自带 `group/row`，`PanelTab`
 * 那条走 `group` prop 换成 `group/tab`。
 *
 * ## 触摸端
 *
 * Tailwind v4 把 `hover:` / `group-hover:` 整个包进 `@media (hover: hover)`，触摸设备上
 * 基座的 `opacity-0` 会让按钮**永远隐形**。所以浮层补 `[@media(hover:none)]` 常显 ——
 * 判的是**能力**而不是视口宽度（触屏笔记本既窄又有鼠标）。
 */
import { forwardRef, type ComponentPropsWithoutRef, type CSSProperties, type ReactNode } from 'react'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { resetTruncatedName, revealTruncatedName } from '@fizz/agent-kit/shared/lib/hover-reveal'

/** 显形规则：按触发行上的命名 group 选（动态拼接的类名不会被 Tailwind 生成，只能写死两份） */
const REVEAL: Record<'row' | 'tab', string> = {
  row: 'group-hover/row:pointer-events-auto group-hover/row:opacity-100',
  tab: 'group-hover/tab:pointer-events-auto group-hover/tab:opacity-100'
}

/**
 * 行尾动作浮层：绝对定位在行右缘，hover 所在行才浮现。
 *
 * `children` 里放按钮；`className` 用来按需补渐变底（`from-*`）与覆盖内边距 —— `cn`
 * 会按 tailwind-merge 把同组类名替换掉。
 */
export function RowHoverActions({
  group = 'row',
  className,
  style,
  children
}: {
  /** 触发行上的命名 group：行用 `row`（`group/row`），标签用 `tab`（`group/tab`） */
  group?: 'row' | 'tab'
  className?: string
  /** 渐变底用 CSS 变量取色时走内联样式（如主区域标签的 `--tab-bg`） */
  style?: CSSProperties
  children: ReactNode
}) {
  return (
    <div
      style={style}
      className={cn(
        'pointer-events-none absolute right-0 top-0 flex h-full items-center gap-0.5 pl-4 pr-1.5',
        'opacity-0 transition-opacity',
        REVEAL[group],
        '[@media(hover:none)]:pointer-events-auto [@media(hover:none)]:opacity-100',
        className
      )}
    >
      {children}
    </div>
  )
}

/**
 * 整行：`group/row` + 「名字被截断时 hover 滑到行尾」+ 可选的行尾动作浮层。
 *
 * 名字那个元素必须带 `data-name-text`（`hover-reveal.ts` 靠它定位）。
 * 行自己的布局类（高度 / 间距 / hover 底色）从 `className` 传进来。
 */
export const HoverRevealRow = forwardRef<
  HTMLDivElement,
  ComponentPropsWithoutRef<'div'> & {
    /** 右侧浮层内容；不传就只保留名字跑马灯 */
    actions?: ReactNode
    /** 浮层自己的类名（覆盖渐变取色 / 内边距） */
    actionsClassName?: string
  }
>(function HoverRevealRow(
  {
    actions,
    actionsClassName,
    className,
    children,
    onMouseEnter,
    onMouseLeave,
    ...rest
  },
  ref
) {
  return (
    <div
      {...rest}
      ref={ref}
      onMouseEnter={(event) => {
        onMouseEnter?.(event)
        revealTruncatedName(event.currentTarget)
      }}
      onMouseLeave={(event) => {
        onMouseLeave?.(event)
        resetTruncatedName(event.currentTarget)
      }}
      className={cn('group/row relative', className)}
    >
      {children}
      {actions != null && <RowHoverActions className={actionsClassName}>{actions}</RowHoverActions>}
    </div>
  )
})
