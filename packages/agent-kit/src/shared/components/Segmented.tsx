/**
 * **分段控件**（横向单选）：一整条凹槽 + 首尾相接的段，选中项浮起。
 *
 * 用 Base UI `ToggleGroup`（单选）而不是 `Tabs`：DOM 里是 `role="group"` + 单选按钮，
 * 读屏念「单选按钮，已选中」；`Tabs` 才给得到「触发器 ↔ 面板」同源的
 * 无障碍关系（`aria-controls` / `aria-labelledby`），念的是「标签页 1/2」。
 *
 * 判断标准只有一条：**有没有真正的 `TabsContent`**。
 *
 * - 有面板、由 `Tabs` 自己管显隐 → 用 `@fizz/ui/tabs`：`ThemeEditor` 的颜色 / 字体 /
 *   代码 / 背景页签、「导入 OpenAPI / Swagger」弹窗的来源切换（从文件 / 从 URL）。
 * - 只是「选一个值、内容在外面条件渲染」→ 用这里：WS 页的日志筛选与消息编码，以及
 *   文件树顶栏的「文件 ↔ 源码管理」、添加主机弹窗的「本地终端 ↔ SSH / 密码 ↔ 私钥 /
 *   utf-8 ↔ gbk」等紧凑工具条 / 表单场景。
 *   （设置页的**整行设置项**用点击弹出下拉 `SettingsChoicePopover`；但**弹窗内**的单选
 *   （主题编辑器的明暗 / 标签样式 / 背景质感 / 背景显示、MCP 弹窗的传输方式 / 授权方式）
 *   仍用这里的分段控件，见 `features/settings/ChoicePopover.tsx`。）
 *
 * ⚠️ 后面那两处（文件树、主机表单）换的是**整块区域**，看着像「切页签」，但它们从来没有
 * `TabsContent` —— 面板是调用方自己 `mode === … && …` 渲染的。硬挂 `role="tab"` 只会让
 * 「标签页」语义背后没有面板，radiogroup 反而更诚实；视觉上两者本来就同源，用户看不出差别。
 *
 * 视觉上刻意与 `@fizz/ui/tabs` 的 default 变体同源（`bg-muted` 凹槽 + 选中项
 * `bg-background` + `shadow-sm`）：设置页里它们就是同一类「选一个」的控件，长得一样才
 * 不会让人以为是两种东西。
 *
 * ⚠️ **暗色下选中项不能用 `bg-input`**（`--input` 是**描边色**）：普通暗色下它 ≈15% 白，
 * 与 `--muted` 只差一个灰阶；高对比暗主题下它更是**纯白**（`--input: #ffffff`）—— 配上
 * `text-foreground`（白字）就是「白底白字」，选中的段直接看不见。
 * 改用 `foreground/15`：普通暗色下与原来的 15% 白逐像素一致；高对比暗里是压在 `--muted`
 * 上的一层深灰，白字仍然分得开。hover 保持同一底色，否则已选中项会被亮色那条规则拉回
 * 更暗的 `background`。
 *
 * ⚠️ **选项多到装不下时换行，不横向溢出**（`flex-wrap` + `max-w-full`）。
 * 段内文字是 `whitespace-nowrap`（见 `toggle.tsx`），整条控件的最小宽度 = 各段文字宽之和；
 * 段数又不固定 —— 比如「默认终端」= `跟随系统默认` + 宿主探测到的每个 shell（Windows 上全装
 * 齐了是 7 段，约 540px）。不换行的话控件会顶穿容器，而设置页的滚动容器是
 * `overflow-auto`（`overflow-y: auto` 时 `overflow-x` 按规范也算 auto），于是整页底下多出
 * 一条横向滚动条 —— 内容没被截断，但看着像布局坏了。换成换行后宽度永远不超过容器，
 * 窄了就在凹槽里排成两行。
 *
 * `gap-y-1`：换行后两行之间留 4px，否则上下两行的圆角滑块会贴在一起。
 */
import type { ReactNode } from 'react'
import { ToggleGroup, ToggleGroupItem } from '@fizz/ui/toggle-group'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { useT } from '@fizz/agent-kit/shared/lib/language'

export interface SegmentedOption<T extends string> {
  value: T
  label: ReactNode
  /** 悬停提示（有些档位光看标签说不清） */
  title?: string
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  fullWidth = false,
  size = 'default',
  className
}: {
  options: ReadonlyArray<SegmentedOption<T>>
  value: T
  onChange: (value: T) => void
  ariaLabel: string
  /** 撑满容器并让各段等宽（弹窗里的短枚举，如 stdio / http / sse） */
  fullWidth?: boolean
  /**
   * 高度档位。`default` = 28px 段（整条 34px），配对话框 / 设置页表单；
   * `sm` = 24px 段（整条 30px），给文件树顶栏那种 36px 工具行。
   */
  size?: 'default' | 'sm'
  className?: string
}) {
  const tr = useT()
  return (
    <ToggleGroup
      /*
       * `spacing` 保持默认的 2，段间不留缝改用 `gap-0` 压掉根上的 `gap-[--spacing(--gap)]`：
       * `spacing={0}` 会触发「相邻项共享边框」那一套 `first/last:rounded-*`，把每段自己的
       * 圆角改成直角，与「凹槽里各自圆角的滑块」冲突。
       */
      value={[value]}
      onValueChange={(next) => {
        // 再点一次选中的那项时会给空数组：单选组必须始终有一项，忽略即可
        const picked = next[0]
        if (picked) onChange(picked as T)
      }}
      aria-label={ariaLabel}
      className={cn(
        // `flex-wrap max-w-full`：装不下就换行，宽度永不超过容器（理由见文件头）；`gap-y-1`
        // 只管换行后的行间距，单行时不起作用
        'inline-flex w-fit max-w-full shrink-0 flex-wrap items-center gap-0 gap-y-1 rounded-lg bg-muted p-[3px]',
        fullWidth && 'flex w-full',
        className
      )}
    >
      {options.map((option) => (
        <ToggleGroupItem
          key={option.value}
          value={option.value}
          title={typeof option.title === 'string' ? tr(option.title) : option.title}
          className={cn(
            // 尺寸与设置页其它小控件同档（`text-xs`）；`min-w-0` 让 `fullWidth` 下等宽不被最小宽顶开
            'min-w-0 rounded-md font-normal transition-colors',
            size === 'sm' ? 'h-6 px-2 text-xs' : 'h-7 px-3 text-xs',
            // 未选中项悬停只变字色，不铺底色（凹槽已经是一层底了，再叠一层发脏）
            'text-muted-foreground hover:bg-transparent hover:text-foreground',
            // 选中态：白/浮起，与 `Tabs` 的 default 变体一致。
            // ⚠️ Base UI 的 Toggle 用 presence 属性 `data-pressed`，不再有 `data-state="on"`。
            'data-pressed:bg-background data-pressed:text-foreground data-pressed:shadow-sm',
            'data-pressed:hover:bg-background',
            // 暗色下用 `foreground/15` 拉开一档：不能再用 `--input`（描边色，高对比暗里是纯白）
            'dark:data-pressed:bg-foreground/15 dark:data-pressed:hover:bg-foreground/15',
            fullWidth && 'flex-1 basis-0'
          )}
        >
          {typeof option.label === 'string' ? tr(option.label) : option.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}
