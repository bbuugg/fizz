/**
 * 「hover 整行才浮现」的两件套：行尾动作浮层（带渐变底）+ 名字跑马灯。
 *
 * 三个地方是同一套交互：git 面板的文件行（`ChangeRow`）、变更树的目录行（`GitChangeTree`）、
 * 标签条上的一颗标签（`PanelTab`，主区域 `PanelView` 与侧栏 `SidePanel` 共用）。原先各写
 * 一份字面量，于是同一件事漂成三种：目录行 / 文件行的浮层**没有底色**（hover 时图标直接
 * 压在文字尾巴上），标签那颗有渐变底、但圆角 / 让位宽度又各写各的。
 *
 * ## 底色为什么必须是渐变的
 *
 * 名字用 `pe-*` 让出一段，但只有**被截断**时才让；没截断的短名字会紧贴着按钮，而按钮
 * 本身是透明的 —— 名字的最后一两个字就会从图标缝里透出来。渐变底右端不透明、往左渐隐，
 * 既盖住了尾巴，又不会在行尾切出一条硬边。取色用所在行的底色（git 行 / 标签都是
 * `bg-background` 上铺 `hover:bg-...`），所以 `from-background` 是默认值。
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
import type { ComponentPropsWithoutRef, ReactNode } from 'react'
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
 * `children` 里放按钮；`className` 用来覆盖底色（`from-*`）与内边距 —— `cn` 会按
 * tailwind-merge 把同组类名替换掉。
 */
export function RowHoverActions({
  group = 'row',
  className,
  children
}: {
  /** 触发行上的命名 group：行用 `row`（`group/row`），标签用 `tab`（`group/tab`） */
  group?: 'row' | 'tab'
  className?: string
  children: ReactNode
}) {
  return (
    <div
      className={cn(
        'pointer-events-none absolute right-0 top-0 flex h-full items-center gap-0.5 pl-4 pr-1.5',
        // 不透明渐变底（右端实、往左渐隐）：名字的尾巴被它盖住，图标下永远是干净底色
        'bg-gradient-to-l from-background from-70% to-transparent',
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
export function HoverRevealRow({
  actions,
  actionsClassName,
  className,
  children,
  onMouseEnter,
  onMouseLeave,
  ...rest
}: ComponentPropsWithoutRef<'div'> & {
  /** 右侧浮层内容；不传就只保留名字跑马灯 */
  actions?: ReactNode
  /** 浮层自己的类名（覆盖渐变取色 / 内边距） */
  actionsClassName?: string
}) {
  return (
    <div
      {...rest}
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
}
