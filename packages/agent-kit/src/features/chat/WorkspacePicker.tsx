/**
 * 工作区选择器 —— **受控版**：只吃 props，完全不知道 `AgentApp` 的存在。
 *
 * 从 `ChatPanel` 里抽出来，是因为「定时任务」表单也要同一套控件（用户明确要求：把创建
 * 会话里的权限 / 模型 / 工作区 / MCP / 需求框复用到定时任务上）。那边没有 `AgentApp`，
 * 只能吃 `value` + `onChange`，所以这里**只做展示与交互**，数据从 props 进。
 *
 * `ChatPanel` 里的 `WorkspaceSelect` 现在是薄壳：把 `app` 里的数据灌进来，再加自己的
 * 副作用（切档回空会话、添加项目）。样式与结构只有这一份实现 —— 别再在别处手写一份
 * `CHAT_PILL`，两处一漂看着就是两个功能。
 *
 * 其余同样受控、同样一个文件一颗的几颗：
 * - `PermissionPill`：`composer.tsx`（没有下拉，就一颗按钮）；
 * - `ModelPicker`：`ModelPicker.tsx`（会话详情与定时任务共用一份）；
 * - `McpPicker`：`McpPicker.tsx`（同上）；
 * - `BrowserPicker`：`BrowserPicker.tsx`（同上）。
 *
 * ## 长相来自 `@fizz/ui/picker-panel`（不要在这里改行高 / 底色）
 *
 * 面板是「顶部固定搜索 → 中间滚动列表 → 底部固定动作」三段，搜索框带底色、行首一枚图标、
 * 底部一整组动作只切一条上边线。这些**全部在 `PickerPanel` 那套原语里定型**：以后凡是
 * 「点开能搜、能滚、底部带几条动作」的选择器都该用它，长相自然一致。本文件只负责：
 * 把 `app` 里的数据灌进去、按搜索词筛好、把动作项翻成 `PickerAction`。
 * 中间的搜索框 + 清单与侧栏项目筛选共用同一份 `WorkspacePickerList`。
 *
 * 「新建工作区」「选择文件夹」这类添加动作**同属底部那一组**：面板底部只放「做点什么」，
 * 选项目本身是上面那一列。
 */
import type { AgentWorkspace } from '@fizz/workspace/workspace-types'
import { Popover, PopoverTrigger } from '@fizz/ui/popover'
import { Dialog, DialogTrigger } from '@fizz/ui/dialog'
import {
  PickerAction,
  PickerFooter,
  PickerLabel,
  PickerPanel
} from '@fizz/ui/picker-panel'
import { ChevronDown, Folder, FolderOpen, FolderPlus } from 'lucide-react'
import type { ReactNode } from 'react'
import { useLayoutEffect, useRef, useState } from 'react'
import { CHAT_PILL } from '@fizz/agent-kit/features/chat/composer'
import { WorkspaceBadge } from '@fizz/agent-kit/features/chat/WorkspaceBadge'
import { WorkspacePickerList } from '@fizz/agent-kit/features/chat/workspace-picker-list'
import { useIsMobile } from '@fizz/agent-kit/shared/hooks/useIsMobile'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { t } from '@fizz/i18n'

export interface WorkspacePickerProps {
  /** 选中的工作区 id；`null` = 还没选（发送 / 保存时会被拦下） */
  value: string | null
  /** 可选项：由调用方筛好（虚拟工作区不出现） */
  workspaces: AgentWorkspace[]
  onChange: (id: string) => void
  /** 还没选时触发器上的提示文案 */
  placeholder?: string
  /** 触发器悬停说明（讲清选中的工作区意味着什么） */
  title?: string
  /**
   * 底部固定的动作项（选择文件夹 / 从 Git 导入…），点中走 `onAction`、不改变 value。
   * `icon` 由调用方给（动作的语义只有调用方知道），不传就是纯文字行。
   */
  actions?: { value: string; label: string; icon?: ReactNode }[]
  onAction?: (value: string) => void
  /**
   * 底部那条「新建工作区」：点它就等于去命令面板的「新建工作区」页。
   *
   * 不传就不画（定时任务表单走的是 `actions` 那一套，不要这条）。原样透传回调，
   * 具体「怎么开面板」不归本组件管 —— 聊天里通过 `requestCommandPalette` 指定工作区模块的 `add` 页。
   */
  onNewWorkspace?: () => void
  /**
   * 行尾 hover 出现的「项目设置」齿轮。不传就不画（定时任务表单等没有设置宿主的场景）。
   *
   * 只在聊天「开始新对话」页的工作区入口里接：那里由 `WorkspaceSelect` 自己挂
   * `WorkspaceSettingsDialog`，所以手机上也有入口。
   */
  onManage?: (workspace: AgentWorkspace) => void
  /**
   * 远端工作区所在主机的展示名（从 SSH 主机清单里查）。返回空 = 主机已删除
   * （此时显示「主机已删除」，`dirMissing` 的文案也不一样）。
   */
  remoteHostName?: (workspace: AgentWorkspace) => string | null
  /**
   * 触发器形态：
   * - `pill`（默认）：输入行那种胶囊，用于横条 / 定时任务表单；
   * - `inline`：标题句里的文字入口（「在 ▁▁▁ 里做点什么？」）。未选工作区时是一枚
   *   **不依赖字符**的淡色空位条（字体换了也不会变形），选中后宽度补间、句子跟着重新居中。
   */
  variant?: 'pill' | 'inline'
  /**
   * 面板弹出方向：默认 `bottom`（聊天「开始新对话」页的标题句上方，向下展开顺手）；
   * 定时任务表单传 `top`，与同排的模型下拉一致（两者都是弹窗里的 pill）。
   * 空间不够时 Radix 仍会自动翻转到另一侧。
   */
  side?: 'top' | 'bottom'
  disabled?: boolean
}

/**
 * 标题句里那颗 token 的尺寸，按原型 CSS 折算成 em（原型按字号 48px 给出）：
 *
 * | demo | 原值 | 这里 |
 * | --- | --- | --- |
 * | token 高度 | 64px | `1.333em` |
 * | 底色高度 / 垂直偏移 | 54.8px / +3.16px | `1.142em` / `+0.066em` |
 * | 左右内边距 | 4.8px / 13.44px | `0.1em` / `0.28em` |
 * | 图标窗宽 | 64.97px | `1.354em` |
 * | 文字起点 | 77.45px | `1.614em` |
 *
 * 圆角是 999px（胶囊）。没选工作区时里面只有图标，但胶囊留一段**空位**（`BLANK_WIDTH`）——
 * 太窄会只剩一个图标按钮，看不出「这里还没填」；选中后同一颗胶囊里出现名字。
 */
const BLANK_WIDTH = 56 // 空态胶囊的固定长度（图标之后只留一小段空位）
const TOKEN_TEXT_LEFT = 1.614
const TOKEN_PAD_RIGHT = 0.28
const TOKEN_MAX_WIDTH = 224 // 与 `max-w-[14rem]` 对齐

/** 按字素切分（demo 的 Torph 用 `Intl.Segmenter`；类型库里未必有，这里用结构类型取） */
type SegmenterLike = new (
  locale?: string,
  options?: { granularity: 'grapheme' }
) => { segment(input: string): Iterable<{ segment: string }> }

function splitGraphemes(text: string): string[] {
  const Segmenter = (Intl as unknown as { Segmenter?: SegmenterLike }).Segmenter
  if (Segmenter) {
    return Array.from(
      new Segmenter(undefined, { granularity: 'grapheme' }).segment(text),
      (part) => part.segment
    )
  }
  return Array.from(text)
}

/**
 * 工作区 pill：一个下拉选「这条消息 / 这次运行落在哪个工作区」。
 *
 * 聊天里它挂在输入卡片**下面**、只在空会话出现；定时任务表单里它是普通的一颗 pill。
 * 两者语义一致：**必须选一个项目** —— 没选时发送 / 保存会被拦下。
 *
 * 不长成下拉的 `Select` 也一样叫 Picker：这里四个选择器按「选什么」命名，不按控件形态。
 */
export function WorkspacePicker({
  value,
  workspaces,
  onChange,
  // 默认值在调用时求值：`t()` 读当前语言，切成英文后父级重渲染就会跟着变
  placeholder = t('选择工作区'),
  title = t('工作区：Agent 只能读写这个目录里的东西'),
  actions,
  onAction,
  onNewWorkspace,
  onManage,
  remoteHostName,
  variant = 'pill',
  side = 'bottom',
  disabled
}: WorkspacePickerProps) {
  // 订阅语言（默认值里的 t() 只在本组件重渲染时才会重算）
  useT()
  const isMobile = useIsMobile()
  const [open, setOpen] = useState(false)
  /** 搜索词：只活在一次打开里（关面板就清空，下次打开是完整历史） */
  const [query, setQuery] = useState('')

  const current = value ? workspaces.find((workspace) => workspace.id === value) : undefined
  const label = current?.name ?? placeholder

  /** 名字 / 目录路径 / 远端主机名，任一处命中即保留（不区分大小写） */
  const keyword = query.trim().toLowerCase()
  const filtered = keyword
    ? workspaces.filter((workspace) =>
        [workspace.name, workspace.path, remoteHostName?.(workspace) ?? '']
          .filter(Boolean)
          .some((field) => field.toLowerCase().includes(keyword))
      )
    : workspaces

  const close = (): void => setOpen(false)

  /**
   * 标题句入口的宽度 —— 沿用 inline-text-morph 那颗 token 的弹簧做法：宽度不走 CSS transition，
   * 而是每帧按弹簧积分推进：
   *
   *   velocity += ((target - width) * 600 - velocity * 34) * step   // 每帧 4 个子步
   *   width    += velocity * step
   *
   * 常量全部沿用原实现（stiffness 600 / damping 34 / dt 上限 1/30、收敛阈值 0.02px 与
   * 0.05px/s），所以手感和它一致；句子是 flex 居中的，宽度一变整句自己重新居中。
   *
   * 宽度用不可见副本量（字体与标题一致），不拿字符去凑：`______` 那种占位在不同字体 /
   * 字号下长度完全不一样。上限与 `max-w-[14rem]` 对齐。
   */
  const measureRef = useRef<HTMLSpanElement>(null)
  const widthRef = useRef<HTMLButtonElement>(null)
  const spring = useRef({ width: BLANK_WIDTH, target: BLANK_WIDTH, velocity: 0, raf: 0, last: 0 })
  /** 上一次设定的目标宽度：量宽重算（字体 / 可见性 / 根字号变化）时同值不重播弹簧 */
  const lastTarget = useRef<number | null>(null)
  /** 名字超过胶囊上限：文字层改用 `truncate`（末尾省略号），逐字素动画对超长名字没意义 */
  const [nameOverflows, setNameOverflows] = useState(false)

  const tickSpring = (now: number): void => {
    const s = spring.current
    const el = widthRef.current
    s.raf = 0
    if (!el) return
    const dt = Math.min(Math.max((now - s.last) / 1000, 0) || 1 / 60, 1 / 30)
    s.last = now
    const target = s.target
    for (let i = 0; i < 4; i++) {
      const step = dt / 4
      s.velocity += ((target - s.width) * 600 - s.velocity * 34) * step
      s.width += s.velocity * step
    }
    if (Math.abs(target - s.width) < 0.02 && Math.abs(s.velocity) < 0.05) {
      s.width = target
      s.velocity = 0
    } else {
      s.raf = requestAnimationFrame(tickSpring)
    }
    el.style.width = `${s.width}px`
  }

  const springTo = (target: number, immediate: boolean): void => {
    const s = spring.current
    const el = widthRef.current
    if (!el) return
    if (s.raf) cancelAnimationFrame(s.raf)
    s.raf = 0
    // 用户要求减少动效：直接落定
    if (immediate || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      s.width = target
      s.target = target
      s.velocity = 0
      el.style.width = `${target}px`
      return
    }
    s.target = target
    el.style.width = `${s.width}px`
    s.last = performance.now()
    s.raf = requestAnimationFrame(tickSpring)
  }

  /** 字体晚到 / 主题换字体都要重新量：原实现同样在 `document.fonts` 就绪后重算宽度 */
  const [fontEpoch, setFontEpoch] = useState(0)
  useLayoutEffect(() => {
    let alive = true
    const recompute = (): void => {
      if (alive) setFontEpoch((n) => n + 1)
    }
    void document.fonts?.ready.then(recompute)
    document.fonts?.addEventListener('loadingdone', recompute)
    return () => {
      alive = false
      document.fonts?.removeEventListener('loadingdone', recompute)
    }
  }, [])

  /** `recompute` 每次渲染都是新的（闭包了当前 `current`），异步回调只取最新这份 */
  const recomputeRef = useRef<() => void>(() => {})
  /** 量不到（标签还藏着）时的重试状态：每帧一次，最多约 2 秒 */
  const measureRetry = useRef({ raf: 0, count: 0 })

  /**
   * 量名字宽并推进弹簧。
   *
   * 宽度取 `getBoundingClientRect()` 的**小数**再 `ceil`：`scrollWidth` 是取整的，比真实
   * 字宽小半个像素时，文字层（`overflow-hidden`）正好把最后一个字削掉一条边。
   */
  const recompute = (): void => {
    const el = widthRef.current
    if (!el) return
    // 名字宽 + 图标窗 + 左右内边距（后两者是 em，按当前字号折成 px）；上限 14rem
    const fontSize = Number.parseFloat(getComputedStyle(el).fontSize) || 16
    const chrome = (TOKEN_TEXT_LEFT + TOKEN_PAD_RIGHT) * fontSize
    const maxText = Math.max(1, TOKEN_MAX_WIDTH - chrome)
    const rawWidth = measureRef.current?.getBoundingClientRect().width ?? 0
    /*
      所在标签还没真正布局（非活跃标签是 `hidden`，即 `display:none`）时量到的是 0。
      `current` 有名字却量到 0 = 还没布置好：拿它算出的宽度会把名字整段裁掉 ——
      正是「偶尔宽度异常、内容被遮挡」。这一帧先不动宽度，下一帧再试；
      标签被点开时尺寸从 0 变正常，ResizeObserver 也会再触发一次。
    */
    if (current && current.name.length > 0 && rawWidth < 1) {
      const retry = measureRetry.current
      if (retry.raf === 0 && retry.count < 120) {
        retry.count += 1
        retry.raf = requestAnimationFrame(() => {
          retry.raf = 0
          recomputeRef.current()
        })
      }
      return
    }
    measureRetry.current.count = 0
    // 名字放不下：文字层换 `truncate` 收尾省略号（只影响渲染方式，宽度照旧钉在上限）
    setNameOverflows(rawWidth > maxText + 0.5)
    // 没选工作区时给一段更长的空位（只画图标会像一颗纯图标按钮，看不出「还没填」）
    const target = current ? Math.min(Math.ceil(rawWidth), maxText) + chrome : BLANK_WIDTH
    // 同值不重播（量宽会在字体加载 / 可见性变化时被重复触发）
    if (lastTarget.current !== null && Math.abs(lastTarget.current - target) < 0.01) return
    lastTarget.current = target
    /*
      量宽的时机：这里不能把「首次挂载」当成「冷启动直接落定」—— 挂载本身往往就是刚进
      新对话页 / 刚加完项目，弹簧从空位长度（`spring` 的初始 width）弹到名字宽度，动画
      才会出现。
      （草稿标签的 key 是稳定的身份，换工作区**不会**重挂新对话页：换项目只改面板现场的
      归属，终端 / 输入框内容都留着，见 `app-provider` 的 retarget effect。）
    */
    springTo(target, false)
  }
  recomputeRef.current = recompute

  useLayoutEffect(() => {
    recomputeRef.current()
  }, [current?.name, fontEpoch])

  /*
    量宽副本自身的尺寸变化都要重新量一次：字体晚到、根字号随手机端 / 系统字号变化、
    以及所在标签从 `display:none` 恢复（这几种都不会改 `current.name`，依赖数组看不见）。
  */
  useLayoutEffect(() => {
    const node = measureRef.current
    if (!node || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => recomputeRef.current())
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  /** 图标的弹入层（demo 的 `renderIcon`：scale .4 → 1.1 → 1、rotate -16° → +5° → 0） */
  const iconRef = useRef<HTMLSpanElement>(null)
  /** 文字层：逐字素切开，换名字时每个字从下方顶上来（Torph 用 `Intl.Segmenter`，同口径） */
  const textRef = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    // 没有名字时没有东西要动（清空工作区不播退场）
    if (!current) return
    /*
      同上：选工作区会重挂整块新对话页，所以「挂载时有名字」就应该播入场动画，
      不能跳过首次挂载 —— 跳过的话用户点完工作区只会看到名字直接出现。
    */
    const ease = 'cubic-bezier(0.19, 1, 0.22, 1)'
    iconRef.current?.animate(
      [
        { opacity: 0, transform: 'scale(0.4) rotate(-16deg)' },
        { opacity: 1, transform: 'scale(1.1) rotate(5deg)', offset: 0.65 },
        { opacity: 1, transform: 'scale(1) rotate(0deg)' }
      ],
      { duration: 300, easing: ease }
    )
    const chars = textRef.current?.querySelectorAll<HTMLElement>('[data-morph-char]')
    chars?.forEach((node, index) => {
      node.animate(
        [
          { opacity: 0, transform: 'translateY(0.35em)' },
          { opacity: 1, transform: 'none' }
        ],
        // 逐字错开一点点，跟 demo 里字母一个个到位的感觉一致（80ms 封顶）
        { duration: 200, delay: Math.min(index * 12, 80), easing: ease, fill: 'backwards' }
      )
    })
  }, [current?.name])

  const nameChars = current ? splitGraphemes(current.name) : []

  // 卸载时把 rAF 停掉（原实现的 destroy）
  useLayoutEffect(() => () => {
    const s = spring.current
    if (s.raf) cancelAnimationFrame(s.raf)
    s.raf = 0
    const retry = measureRetry.current
    if (retry.raf) cancelAnimationFrame(retry.raf)
    retry.raf = 0
  }, [])

  const handleOpenChange = (next: boolean): void => {
    setOpen(next)
    if (!next) setQuery('')
  }

  const trigger = variant === 'inline' ? (
          /*
            标题句里的 token —— 长相沿用原型里的 `.itm-token`（尺寸见文件头常量表）：

            - 胶囊底不是铺满整颗 token：它只有 1.142em 高、中心再往下 0.066em，圆角 999px
              （原型用 `::before` 干这事，这里用一层绝对定位的 span）；
            - 左边一枚图标窗（1.354em），名字从 1.614em 处开始，右边留 0.28em；
            - 没选工作区时没有字，只剩图标与胶囊底 —— 不用下划线字符，换字体 / 换语言都不变形；
            - 宽度由弹簧逐帧写进 `style.width`（原型的 tick 积分），整句 flex 居中会自己重排；
            - 换工作区时图标弹一下（scale .4 → 1.1 → 1 / -16° → +5° → 0），名字逐字从下方顶上来。
          */
          <button
            type="button"
            ref={widthRef}
            disabled={disabled}
            aria-label={t('工作区')}
            // 名字太长会被 truncate，悬停给全文（下面那行是原有的语义说明）
            title={current ? `${current.name}\n${title}` : title}
            className={cn(
              'group relative isolate inline-flex max-w-[14rem] min-w-0 items-center self-center p-0',
              current ? 'text-primary' : 'text-muted-foreground'
            )}
            style={{ height: '1.333em' }}
          >
            {/* 胶囊底：高度 / 偏移 / 圆角全按 demo 的 ::before 折算 */}
            <span
              aria-hidden
              className="pointer-events-none absolute inset-x-0 top-1/2 -z-10 rounded-full bg-foreground/10 transition-colors duration-[180ms] group-hover:bg-foreground/15 group-active:bg-foreground/20 group-focus-visible:outline-2 group-focus-visible:outline-offset-4 group-focus-visible:outline-muted-foreground"
              style={{ height: '1.142em', transform: 'translateY(calc(-50% + 0.066em))' }}
            />
            {/* 量宽用的不可见副本（跟着标题字体走，所以宽度是准的）。
                字号必须与文字层一致（`text-[0.85em]`），否则量出来的宽度和实际显示对不上 */}
            <span
              ref={measureRef}
              aria-hidden
              className="pointer-events-none invisible absolute w-max text-[0.85em] whitespace-nowrap"
            >
              {current?.name ?? ''}
            </span>
            {/* 图标窗：原型贴纸是 64.97 / 48 = 1.354em，比 0.85em 的文字高；
                白边 / 圆角 / 轻阴影只包在标题入口，不能改侧栏与清单的小号徽标。
                位置固定在最左边（与 demo 的 `.itm-icon-window` 一致），空态时右边留空位。 */}
            <span
              aria-hidden
              className="pointer-events-none absolute inset-y-0 inline-flex items-center justify-center"
              style={{ left: '0.1em', width: '1.354em' }}
            >
              <span ref={iconRef} className="inline-flex origin-center will-change-transform">
                {current ? (
                  <span
                    className="inline-flex size-[1.354em] shrink-0 -rotate-8 bg-white shadow-sm"
                    style={{ padding: '0.075em', borderRadius: '0.26em' }}
                  >
                    <WorkspaceBadge name={current.name} iconData={current.iconData} className="size-full rounded-[inherit] text-[0.62em] [&_img]:rounded-[inherit]" />
                  </span>
                ) : (
                  <Folder className="size-[0.9em] shrink-0" />
                )}
              </span>
            </span>
            {/* 文字层：**字号比标题小一档**（`0.85em`）—— token 高度按标题字号定死 1.333em，
                而中文字的墨迹约 1.45em，原尺寸会把上下沿顶出去（用户要求不改高度、只缩字号）。
                放得下时逐字素渲染（换名字时每个字从下方顶上来）；超过上限就退化成一段
                truncate 文本、末尾收省略号 —— flex 里逐个 char 没法用 `text-overflow`。 */}
            <span
              ref={textRef}
              className="pointer-events-none absolute inset-y-0 flex items-center overflow-hidden leading-none whitespace-nowrap"
              style={{ left: '1.614em', right: '0.28em' }}
            >
              {/* 字号只缩内层，外层 left / right 的 em 才仍与图标窗、量宽预算同源，避免挤进贴纸。
                  trim 直接给文字块：支持时按字形居中，不支持时回落到原有行盒居中。 */}
              <span
                className={cn(
                  'inline-block text-[0.85em] leading-[1.5] [text-box:trim-both_cap_alphabetic]',
                  nameOverflows && 'min-w-0 flex-1 truncate'
                )}
              >
                {nameOverflows ? current?.name : (
                  nameChars.map((char, index) => (
                    <span
                      key={`${index}:${char}`}
                      data-morph-char
                      className="inline-block will-change-transform"
                    >
                      {char === ' ' ? '\u00a0' : char}
                    </span>
                  ))
                )}
              </span>
            </span>
          </button>
        ) : (
          /* 手写 button（不是 Select 了）：样式仍走 CHAT_PILL —— 前置图标、箭头大小 / 颜色
             必须和权限 / 模型那两颗 pill 对齐。触发器自己不渲染默认箭头，这里自己画一枚小的。 */
          <button
            type="button"
            className={cn(CHAT_PILL, 'disabled:cursor-not-allowed disabled:opacity-50')}
            disabled={disabled}
            aria-label={t('工作区')}
            title={current ? `${current.name}\n${title}` : title}
          >
            {current ? (
              <WorkspaceBadge name={current.name} iconData={current.iconData} className="size-3.5" />
            ) : (
              <FolderOpen className="size-3.5 shrink-0 text-muted-foreground" />
            )}
            <span className="truncate">{label}</span>
            <ChevronDown className="size-3 shrink-0 text-muted-foreground" />
          </button>
  )

  const panel = (
      <PickerPanel
        drawer={isMobile}
        drawerTitle={t('选择工作区')}
        side={side}
        align="start"
        sideOffset={6}
        collisionPadding={8}
        header={<PickerLabel>{t('选择工作区')}</PickerLabel>}
        footer={
          onNewWorkspace || actions?.length ? (
            <PickerFooter>
              {onNewWorkspace ? (
                <PickerAction
                  icon={<FolderPlus />}
                  // 先关面板：命令面板会盖在这块上面，留着只会两层面板叠着
                  onClick={() => {
                    close()
                    onNewWorkspace()
                  }}
                >
                  {t('新建工作区')}
                </PickerAction>
              ) : null}
              {(actions ?? []).map((action) => (
                <PickerAction
                  key={action.value}
                  icon={action.icon}
                  // 先关面板：这些动作会开自己的弹窗 / 系统目录框，面板留着只会压在上面
                  onClick={() => {
                    close()
                    onAction?.(action.value)
                  }}
                >
                  {action.label}
                </PickerAction>
              ))}
            </PickerFooter>
          ) : undefined
        }
      >
        <WorkspacePickerList
          // 打开面板即可打字（桌面上搜索框就是唯一的入口）。
          // 手机上**不**自动聚焦：软键盘会在面板定位之后才弹出，Radix 算出的可用高度
          // 里没有它 —— 面板会被顶到键盘底下。那边点一下输入框再搜。
          autoFocus={!isMobile}
          keyword={query}
          onKeywordChange={setQuery}
          searchPlaceholder={t('搜索工作区')}
          searchLabel={t('搜索工作区')}
          workspaces={filtered}
          activeId={value}
          iconOf={(workspace) => <WorkspaceBadge name={workspace.name} iconData={workspace.iconData} />}
          onSelect={(workspace) => {
            // 选中即生效：先关面板再改归属（父级会顺手回空会话）。
            // 点中的就是当前那个 → 只关面板：`selectWorkspace` 会再落一次盘，
            // 而这一行只在空会话出现，重复选同一个本来就没有意义。
            close()
            if (workspace.id !== value) onChange(workspace.id)
          }}
          metaOf={(workspace) => {
            // 位置紧跟在名字后面：远端给主机名（目录在另一台机器上），本地给目录路径；
            // 目录不可用再补一句。面板只有 18rem 宽，超长由整行截断。
            const parts = [
              workspace.remote ? remoteHostName?.(workspace) ?? t('主机已删除') : '',
              workspace.dirMissing
                ? workspace.remote
                  ? t('（远端目录不可用）')
                  : t('（目录不存在）')
                : ''
            ].filter(Boolean)
            if (!workspace.remote && !workspace.dirMissing) return workspace.path
            return parts.join(' · ') || undefined
          }}
          onSettings={
            onManage
              ? (workspace) => {
                  close()
                  onManage(workspace)
                }
              : undefined
          }
          empty={keyword ? t('没有匹配的工作区') : t('还没有工作区')}
        />
      </PickerPanel>
  )

  if (isMobile) {
    return (
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogTrigger asChild>{trigger}</DialogTrigger>
        {panel}
      </Dialog>
    )
  }

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      {panel}
    </Popover>
  )
}
