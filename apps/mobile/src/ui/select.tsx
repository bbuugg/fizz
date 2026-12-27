"use client"

import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"
import { CheckIcon, ChevronDownIcon, ChevronUpIcon } from "lucide-react"
import { Select as SelectPrimitive } from "@base-ui/react/select"
import { useGlassPanel } from "./liquid-glass"
import { resolveCollisionPadding, resolveSelectAlignment } from "./safe-area"

type SelectRootProps = Omit<
  SelectPrimitive.Root.Props<any>,
  "onValueChange"
> & {
  /**
   * 选中值回调。Base UI 会多带一个 `eventDetails`，且**清空时可能给 `null`**；
   * Radix 从不给 null，所以这里把 nullish 挡掉再转出去 —— 调用点仍然是
   * `useState<string>` + `onValueChange={setState}` 的老写法。
   */
  onValueChange?: (
    value: any,
    eventDetails: SelectPrimitive.Root.ChangeEventDetails
  ) => void
}

interface InferredSelectItem {
  value: unknown
  label: React.ReactNode
}

const ITEM_MARKER = "__fizzSelectItemOption"

// 与 packages/ui/src/select-label-items.ts 同款逻辑（手机副本保持自包含，不引 @fizz/ui 依赖）。
function collectSelectItems(children: React.ReactNode): InferredSelectItem[] | undefined {
  const out: InferredSelectItem[] = []
  const visit = (node: React.ReactNode): void => {
    if (node === null || node === undefined || typeof node === "boolean") return
    if (Array.isArray(node)) {
      for (const item of node) visit(item)
      return
    }
    if (!React.isValidElement(node)) return
    if (isSelectItemElement(node.type)) {
      const props = node.props as { value?: unknown; label?: React.ReactNode; children?: React.ReactNode }
      if (props.value === undefined) return
      if (out.some(item => item.value === props.value)) return
      out.push({ value: props.value, label: props.label ?? props.children })
      return
    }
    const childrenProp = (node.props as { children?: React.ReactNode } | null)?.children
    if (childrenProp !== undefined) visit(childrenProp)
  }
  visit(children)
  return out.length > 0 ? out : undefined
}

function isSelectItemElement(type: unknown): boolean {
  return (
    (typeof type === "function" || typeof type === "object") &&
    type !== null &&
    (type as Record<string, unknown>)[ITEM_MARKER] === true
  )
}

function SelectRoot({ onValueChange, items, children, ...props }: SelectRootProps) {
  // Base UI 的 Value 只从 Root 的 items 查 label，不读 SelectItem children；未传 items 时自动提取。
  const inferredItems = React.useMemo(
    () => (items === undefined ? collectSelectItems(children) : undefined),
    [children, items]
  )
  return (
    <SelectPrimitive.Root
      {...props}
      items={items ?? inferredItems}
      onValueChange={(value, eventDetails) => {
        if (value === null || value === undefined) return
        onValueChange?.(value, eventDetails)
      }}
    >
      {children}
    </SelectPrimitive.Root>
  )
}

/** Base UI 的 `Select.Root` 是泛型组件；这里包一层把 null 挡掉（见 `SelectRoot`）。 */
const Select = SelectRoot

function SelectGroup({
  ...props
}: SelectPrimitive.Group.Props) {
  return <SelectPrimitive.Group data-slot="select-group" {...props} />
}

function SelectValue({
  ...props
}: SelectPrimitive.Value.Props) {
  return <SelectPrimitive.Value data-slot="select-value" {...props} />
}

/**
 * 触发器长相。
 *
 * `muted` 与 `Input` 的 `muted` 变体同款（见 `input.tsx`）：灰底、无可见描边、扁平、
 * 聚焦不变色 —— 设置面板里输入框和下拉框常常上下叠着，一个描边一个不描边就成了两套控件。
 *
 * 边框同样用 `border-transparent` 而不是去掉边框：宽度保留着，切到 `aria-invalid`
 * （红边）和默认变体时内容不会横向跳 1px。
 */
const selectTriggerVariants = cva(
  "flex w-fit items-center justify-between gap-2 rounded-md px-3 py-2 text-sm whitespace-nowrap transition-[color,box-shadow] outline-none disabled:cursor-not-allowed disabled:opacity-50 data-[placeholder]:text-muted-foreground data-[size=default]:h-8 data-[size=sm]:h-8 *:data-[slot=select-value]:line-clamp-1 *:data-[slot=select-value]:flex *:data-[slot=select-value]:items-center *:data-[slot=select-value]:gap-2 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 [&_svg:not([class*='text-'])]:text-muted-foreground",
  {
    variants: {
      variant: {
        default:
          "border border-input bg-transparent shadow-xs focus-visible:border-ring aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:bg-input/30 dark:hover:bg-input/50 dark:aria-invalid:ring-destructive/40",
        muted:
          "rounded-lg border border-transparent bg-muted px-2.5 shadow-none focus-visible:border-transparent aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

function SelectTrigger({
  className,
  size = "default",
  variant = "default",
  children,
  /**
   * 右侧那枚下拉箭头：默认渲染；`icon={false}` 时不渲染。
   *
   * 用在哪：输入行里的 pill（权限 / 工作区）用的是 shadcn 的 Select，但那一排 pill
   * （同会话的 MCP / 模型是手写 button）**约定不露箭头** —— 触发器自己就是个胶囊，
   * 箭头只会再啃掉一截横向空间（pill 有 `max-w-56`，窄面板下文字正愁不够截断）。
   * 别改成全局默认 false：弹窗 / 设置里那些正规 Select 仍要靠箭头表明「这是个下拉」。
   */
  icon = true,
  ...props
}: SelectPrimitive.Trigger.Props &
  VariantProps<typeof selectTriggerVariants> & {
    size?: "sm" | "default"
    /** 是否渲染右侧的下拉箭头（见上面的说明） */
    icon?: boolean
  }) {
  return (
    <SelectPrimitive.Trigger
      data-slot="select-trigger"
      data-size={size}
      data-variant={variant}
      className={cn(selectTriggerVariants({ variant, className }))}
      {...props}
    >
      {children}
      {icon && (
        <SelectPrimitive.Icon render={<ChevronDownIcon className="size-4 opacity-50" />} />
      )}
    </SelectPrimitive.Trigger>
  )
}

function SelectContent({
  className,
  children,
  /**
   * 面板顶部的**固定区**（标题 + 一句说明），渲染在列表之外：
   * 选项再多也只滚列表，头不跟着滚。
   *
   * 用在哪：内置 / 外部 agent 共用的**工具权限** pill 标题条，头里只留「工具权限」。
   * 普通 Select（设置页、表单）按需传入，不需要标题时不要白占一截高度。
   */
  header,
  align = "center",
  side,
  sideOffset,
  alignOffset,
  /**
   * 面板是否把选中项铺在触发器上（Radix 的 `position="item-aligned"`）。
   * 传 `false` 等价于 Radix 的 `position="popper"`。
   */
  alignItemWithTrigger = true,
  collisionPadding,
  ...props
}: SelectPrimitive.Popup.Props &
  Pick<
    SelectPrimitive.Positioner.Props,
    | "side"
    | "align"
    | "alignOffset"
    | "sideOffset"
    | "alignItemWithTrigger"
    | "collisionPadding"
  > & {
    /** 面板顶部的固定区（见上）；不传 = 没有这一块 */
    header?: React.ReactNode
  }) {
  // 液态玻璃外壳与指针追踪（边缘光圈）由 Hook 统一给
  const glass = useGlassPanel(props)
  const padding = resolveCollisionPadding(collisionPadding)
  return (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Positioner
        side={side}
        align={align}
        alignOffset={alignOffset}
        sideOffset={sideOffset}
        alignItemWithTrigger={resolveSelectAlignment(alignItemWithTrigger, padding)}
        collisionPadding={padding}
        className="isolate z-[200]"
      >
        <SelectPrimitive.Popup
          data-slot="select-content"
          /*
           * 指针关闭不回焦（否则触发器会被 :focus-visible 描成主色边框）。
           * Base UI 把「关闭时要不要回焦」收成 `finalFocus`：键盘关照旧回焦，指针关就不动。
           */
          finalFocus={(closeType) => closeType === "keyboard"}
          className={cn(
            // 弹出面板（select 的「二级」下拉）：与 Dialog / AlertDialog / 选择器面板同一套
            // 液态玻璃外壳 —— 实色面板底、淡描边与景深投影都来自 `GLASS_PANEL_CLASS`，
            // 跟随指针的边缘光圈由 `LiquidGlassPanel` 铺在内容之上。
            // ⚠️ 别再往这里加 `bg-*` / `border-*` / `shadow-*`：会把玻璃材质换掉。
            //
            // 滚动交给 `Select.List`（它自带 `flex:1` + `overflow:hidden auto`）：Popup 只当
            // `flex flex-col` 的定高外壳，这样边缘光圈是相对**面板**定位的，不会跟着列表滚走。
            //
            // 尺寸兜底（窄窗口 / 小屏）：
            // - 高度取「可用高度」与「视口高度 - 2rem」的**较小者**，超了就面板内滚；
            // - 宽度封顶到视口宽 - 1rem：否则 `min-w-*` / 长选项会把面板撑出视口。
            "relative z-[200] flex max-h-[min(var(--available-height,calc(100vh_-_2rem)),calc(100vh_-_2rem))] max-w-[calc(100vw_-_1rem)] min-w-[8rem] origin-(--transform-origin) flex-col overflow-hidden rounded-xl text-popover-foreground data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95 data-closed:fill-mode-forwards data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95",
            glass.className,
            className
          )}
          {...props}
          {...glass.handlers}
        >
          {glass.edge}
          {header ? (
            <div
              data-slot="select-header"
              className="shrink-0 px-4 pt-2 pb-0"
            >
              {header}
            </div>
          ) : null}
          <SelectScrollUpButton />
          <SelectPrimitive.List
            className={cn(
              // 有 header 的面板内边距放宽一档：选项的 hover 灰底要离面板
              // 边缘留出气口，4px 会贴边显得像被裁掉。
              header ? "p-2" : "p-1",
              // List 是面板里唯一的滚动区：必须能收缩到内容以下才滚得起来，
              // 否则会把面板顶高、把面板撑出视口。
              // 滚动样式必须写在这里：Base UI 只在 alignItemWithTrigger 生效时才给 List
              // 注入 overflow-y:auto，回退成普通定位（或显式 alignItemWithTrigger={false}）
              // 后列表就没有滚动，内容会把面板顶出视口。
              "min-h-0 flex-1 overflow-x-hidden overflow-y-auto"
            )}
          >
            {children}
          </SelectPrimitive.List>
          <SelectScrollDownButton />
        </SelectPrimitive.Popup>
      </SelectPrimitive.Positioner>
    </SelectPrimitive.Portal>
  )
}

/**
 * 分组标题。
 *
 * ⚠️ Base UI 的 `Select.GroupLabel` 必须待在 `Select.Group` 里（它要给组写
 * `aria-labelledby`，context 缺失会直接抛错）；本仓大量标题是「自由漂浮」的，
 * 所以这里仍是一个普通 div。可访问性上少一次自动关联，视觉与排版完全一致。
 */
function SelectLabel({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="select-label"
      className={cn("px-2 py-1.5 text-xs text-muted-foreground", className)}
      {...props}
    />
  )
}

/**
 * 选项。两种形态：
 *
 * - **一行**（缺省，shadcn 原样）：图标 / 文本一行放完，选中项右侧一枚勾。设置页、表单用这个。
 * - **富行**（传了 `description`）：图标 + 标题 + 下方一句说明，整行更高，**选中态只靠
 *   右侧那枚勾**，勾对齐标题那一行。需要额外解释的选项用它；工具权限 pill 使用
 *   带固定标题的紧凑单行列表，不传 description。
 *
 * 选中态**不铺底色**（两种形态一致）：底色是 hover / 键盘焦点的语言，被选中项再铺一层，
 * 就分不清「我选的是哪个」和「光标停在哪」了（2026-11 用户明确要求去掉）。
 * 两种形态共用同一份 Base UI `Item`，所以键盘导航 / 选中语义完全一致；差别只在排版。
 */
function SelectItem({
  className,
  children,
  description,
  icon,
  ...props
}: SelectPrimitive.Item.Props & {
  /** 第二行说明；传了就是「富行」形态（见上） */
  description?: React.ReactNode
  /** 富行左侧的图标（一行形态直接把图标塞进 children 即可） */
  icon?: React.ReactNode
}) {
  const rich = description !== undefined
  return (
    <SelectPrimitive.Item
      data-slot="select-item"
      className={cn(
        // `cursor-pointer` 而不是 shadcn 原样的 `cursor-default`：这一排 pill / 下拉里的
        // 每一项都是「点一下就生效」的动作，鼠标移上去该给出可点的反馈（2026-11 用户要求）。
        // 禁用项不受影响 —— 它们走 `data-disabled:pointer-events-none`，根本吃不到指针。
        "relative flex w-full cursor-pointer text-sm outline-hidden data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 [&_svg:not([class*='text-'])]:text-muted-foreground",
        rich
          ? // 富行：勾改成绝对定位到右上，所以右侧留 pr-10。**选中不铺底色**（只有勾），
            // 底色留给 hover / 键盘焦点 —— 两件事共用一个视觉就分不清「我选的」和「光标在哪」
            "items-start gap-3 rounded-lg py-2.5 pr-10 pl-3 focus:bg-accent"
          : // 一行：shadcn 原样，同样**不加**选中底色
            "items-center gap-2 rounded-sm py-1.5 pr-8 pl-2 focus:bg-accent focus:text-accent-foreground",
        className
      )}
      {...props}
    >
      <span
        data-slot="select-item-indicator"
        className={cn(
          "absolute flex items-center justify-center",
          // 富行的行高随说明文字变，勾钉在标题那一行的垂直中线上（pt-2.5 + 行高 20 的一半）
          rich ? "top-3 right-3 size-4" : "right-2 size-3.5"
        )}
      >
        <SelectPrimitive.ItemIndicator>
          <CheckIcon className="size-4" />
        </SelectPrimitive.ItemIndicator>
      </span>
      {rich ? (
        <SelectPrimitive.ItemText
          render={<div className="flex min-w-0 flex-1 items-start gap-3" />}
        >
          {icon ? <span className="mt-[3px] flex shrink-0 items-center">{icon}</span> : null}
          <div className="min-w-0">
            <div className="leading-5 font-medium">{children}</div>
            <div className="mt-0.5 text-[13px] leading-5 text-muted-foreground">
              {description}
            </div>
          </div>
        </SelectPrimitive.ItemText>
      ) : (
        <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
      )}
    </SelectPrimitive.Item>
  )
}

Object.assign(SelectItem, { [ITEM_MARKER]: true })

function SelectSeparator({
  className,
  ...props
}: SelectPrimitive.Separator.Props) {
  return (
    <SelectPrimitive.Separator
      data-slot="select-separator"
      className={cn("pointer-events-none -mx-1 my-1 h-px bg-border", className)}
      {...props}
    />
  )
}

function SelectScrollUpButton({
  className,
  ...props
}: SelectPrimitive.ScrollUpArrow.Props) {
  return (
    <SelectPrimitive.ScrollUpArrow
      data-slot="select-scroll-up-button"
      className={cn(
        "flex w-full cursor-default items-center justify-center py-1",
        className
      )}
      {...props}
    >
      <ChevronUpIcon className="size-4" />
    </SelectPrimitive.ScrollUpArrow>
  )
}

function SelectScrollDownButton({
  className,
  ...props
}: SelectPrimitive.ScrollDownArrow.Props) {
  return (
    <SelectPrimitive.ScrollDownArrow
      data-slot="select-scroll-down-button"
      className={cn(
        "flex w-full cursor-default items-center justify-center py-1",
        className
      )}
      {...props}
    >
      <ChevronDownIcon className="size-4" />
    </SelectPrimitive.ScrollDownArrow>
  )
}

export {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectScrollDownButton,
  SelectScrollUpButton,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
  selectTriggerVariants,
}
