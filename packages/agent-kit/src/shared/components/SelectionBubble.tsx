/**
 * 划选文字后的通用气泡浮层：划选一段文字 → 浮出动作按钮（添加 / 复制 / 全选 …）。
 *
 * 消息列表的「引用 / 复制」、文件面板的 Markdown 预览与 diff 正文（复制 / 全选 / 添加到会话）
 * 共用这一份：只读选区，不改选中策略，定位到 `body` 上（消息区、文件面板都是滚动容器，
 * 挂在里面会被裁剪、还会跟着滚）。
 *
 * ## 什么时候出现（行为契约，别退化）
 *
 * **只在选区落定之后出现，拖选过程中不出现**：
 * - 指针按着（`pointerdown` → `pointerup`）一律不显示 —— 拖选时浮层跟着跑会挡视线，
 *   还会把正在拖的选区搅乱；
 * - 松手之后还有一道静默期（`SETTLE_MS`）：期间又有新的 `selectionchange` 就重置。
 *   这样「拖着不放停在原地」也不会提前冒出来，双击选词 / 键盘扩选同样是停手才浮出。
 *
 * ## 出现与消失
 *
 * 用 `transition` + `starting:`（`@starting-style`），不是 `animate-in`：动画挂在
 * **内层包裹**上、外层只管定位 —— 既不吃 `-translate-x-1/2` 的 transform，
 * `starting:` 又能给「刚插入的那一帧」一个起点值（挂上即终态的话过渡根本不播）。
 * 关闭时先置 `open=false` 播退出过渡，`EXIT_MS` 后才从 DOM 里摘掉。
 *
 * 一条选区「可用」要同时满足：
 * - 非空、非折叠（点一下产生的折叠选区不算）；
 * - 起点 / 终点都落在 `scopeRef` 里（不传 = 不限制）；
 * - `accept` 返回 true（调用方据此收窄到自己的内容，例如只认助手正文 / 本 diff 正文）；
 * - 不在输入框 / contenteditable 里（那是用户在自己写东西）；
 * - 有几何（`getBoundingClientRect` 全零 = 选区不可见，例如折叠起来的区域）。
 */
import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject
} from 'react'
import { createPortal } from 'react-dom'
import { Check, Copy } from 'lucide-react'
import { toast } from 'sonner'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { writeClipboard } from '@fizz/agent-kit/shared/lib/clipboard'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { LiquidGlassSurface } from '@fizz/ui/liquid-glass'

/** 浮层与选区之间的间距（px）：贴在选区下方时，按钮顶边停在选区底边下方这么远 */
const TOOLBAR_GAP = 8

/**
 * 浮层自身的高度估算（px）。
 *
 * 用来判断「选区下方 / 上方还剩多少空间」——浮层**优先贴在选区下方**（不挡正在读的
 * 那句话），下方放不下才翻到上方，两边都放不下就收掉，别让它飘到内容区之外（那会压到
 * 标签条 / 面板 chrome 上，见下面的说明）。按 `py-1 + text-xs` 的实测高度给，宁可略大：
 * 差几像素只是判定保守一点。
 */
const TOOLBAR_HEIGHT = 30

/**
 * 一次 `pointerdown` 是否该清掉旧选区（「点别处取消选中」）。
 *
 * ⚠️ 触摸（`pointerType === 'touch'`）永远不清：手机上滚动查看刚选中的内容、或长按拖选，
 * 起手都是触摸 `pointerdown`；在这里清会把选区连同气泡一起弄没（手机版没有气泡的根因之一）。
 * 触摸后的选区交给系统原生行为清理，浮层本身由 `close()` 收起。
 */
export function shouldClearSelectionOnPointerDown(event: {
  pointerType: string
  button: number
  shiftKey: boolean
}): boolean {
  return event.pointerType !== 'touch' && event.button === 0 && !event.shiftKey
}

/**
 * 选区所在的**滚动容器**，浮层的可见边界就是它。
 *
 * 为什么不用 `window.innerHeight`：内容区在面板里，它的上缘下面是标签条、下缘上面是
 * 输入卡 —— 拿视口当边界，浮层就会飘进这些 chrome 里。而 chrome 是 `z-10`（标签条）、
 * 浮层是 body 上 `fixed z-50`，**浮层一定画在 chrome 之上**（跨了层叠上下文，比 z 值
 * 没意义）。所以边界必须取容器自己的 rect。
 *
 * 优先认 `[data-message-scroll]`（`Conversation` 显式标的锚点）；找不到才退回按
 * `overflow-y` 往上找祖先 —— 正文里的代码块也是 `overflow-auto`，那种通用找法会误判。
 */
function scrollParentOf(el: Element): Element | null {
  const explicit = el.closest('[data-message-scroll]')
  if (explicit) return explicit
  let cur = el.parentElement
  while (cur) {
    const overflowY = getComputedStyle(cur).overflowY
    if (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay') return cur
    cur = cur.parentElement
  }
  return null
}

/**
 * 「已复制」的回执时长（ms）。
 *
 * 与消息行尾那颗复制按钮同一个节奏（`message-parts.tsx` 的 1200ms）——同一件事在两处
 * 给不同时长的反馈，用户会以为其中一处没生效。
 */
const COPIED_MS = 1200

/**
 * 选区落定的静默期（ms）：最后一个 `selectionchange` 之后这么久才算「选完了」。
 *
 * 拖选期间这个计时器每次都被重置，所以真正的出现时机是**松手之后**；键盘扩选
 * （Shift + 方向键）同理，停手后才浮出。140ms 是「短于一次双击的间隔、又不至于
 * 让人觉得卡了一下」的量级 —— 再快会在拖选的尾巴上闪，再慢就像没反应。
 */
const SETTLE_MS = 140

/**
 * 关闭后延迟卸载的时长（ms）。
 *
 * ⚠️ 与动画层的 `duration-150` 是一对：比过渡略长一点点（多留 10ms 余量，避免末尾
 * 被截）。改一个必须改另一个 —— 短于过渡 = 播到一半被卸载（闪一下），远大于过渡 =
 * 浮层已经看不见却还挂在 DOM 上、白占一层 `backdrop-filter`。
 */
const EXIT_MS = 160

/**
 * 浮层里一颗按钮的排版。
 *
 * ⚠️ `whitespace-nowrap` 不能省。浮层是 `fixed` + `left: 选区中心`，**没有固定宽度**
 * —— 它的可用宽度就是「left 到视口右缘」。选区靠右时那个空间小到装不下几颗按钮，
 * shrink-to-fit 于是把按钮文字压成两行。禁掉换行后它会按内容宽度排版，
 * 溢出由下面的水平夹取负责收回来（见 `left` 的计算）。
 */
const TOOLBAR_BUTTON =
  'flex items-center gap-1.5 whitespace-nowrap px-2.5 py-1 text-xs font-medium text-foreground transition-colors hover:bg-foreground/10 active:bg-foreground/15'

export interface SelectionInfo {
  /** 选区文本（已 trim） */
  text: string
  /** 原始选区（定位 / 捕获上下文用） */
  range: Range
  /** 选区起点所在元素 */
  startElement: Element
  /** 选区终点所在元素 */
  endElement: Element
}

export type SelectionBubbleAction<C = undefined> =
  | {
      id: string
      /** 内置的复制动作：成功后图标变勾、`COPIED_MS` 后收起浮层并清选区 */
      kind: 'copy'
      label?: string
    }
  | {
      id: string
      kind?: 'action'
      label: string
      icon: ReactNode
      title?: string
      /** 点击时先收浮层、清选区，再把上下文与选区交给调用方 */
      onSelect: (context: C, selection: SelectionInfo) => void
    }

export interface SelectionBubbleLayerProps<C = undefined> {
  /**
   * 本浮层负责的范围：选区起止都必须落在它里面。
   *
   * 分屏 / 多面板同时挂着浮层时，选区事件是**全局**的 —— 必须只认「落在这棵子树里」
   * 的选区，否则多处同时弹（叠在一起），顶层那颗按钮点下去就作用到了别处。
   *
   * 不传 = 不限制（单栏 / 片段渲染场景）。
   */
  scopeRef?: RefObject<HTMLElement | null>
  /**
   * 轻量准入判断（每次测量都会调，别在这里遍历整棵 DOM）。
   * 返回 false 的选区归其它浮层 / 不算选区。
   */
  accept?: (selection: SelectionInfo) => boolean
  /**
   * 选区**落定并准备出现**时才调用的上下文捕获（比如消息引用要算归一化偏移）。
   *
   * 返回 null 表示这次选区不可用。只在真正显示时调用：量几何时每帧都读大段正文
   * 会卡死（见 `quotes.tsx` 的旧实现说明）。
   */
  capture?: (selection: SelectionInfo) => C | null
  /** 动作清单（按顺序渲染，按钮之间自动加竖线分隔） */
  actions: readonly SelectionBubbleAction<C>[]
}

/**
 * 在 `scopeRef` 范围内划选文字 → 浮出 `actions` 对应的气泡。
 *
 * 只**读**选区，不改选中策略：内容本身要可选（`data-allow-select` 等由使用方负责）。
 */
export function SelectionBubbleLayer<C = undefined>({
  scopeRef,
  accept,
  capture,
  actions
}: SelectionBubbleLayerProps<C>) {
  const t = useT()
  /**
   * 浮层落点（选区边缘中点的视口坐标）+ 在选区下方还是上方（**下方优先**，放不下才翻上去）；
   * null = 已从 DOM 摘掉。
   *
   * 与 `open` 分开：`at` 管「在不在 DOM 里」，`open` 管「看不看得见」。消失动画要求
   * 关闭后再留一小会儿（`EXIT_MS`），直接置 null 就没有过渡可播。
   */
  const [at, setAt] = useState<{ x: number; y: number; below: boolean } | null>(null)
  /** 可见（驱动进入 / 退出过渡）；与 `at` 分开的理由见上 */
  const [open, setOpen] = useState(false)
  /** 「复制」按下的回执：图标就地换成勾（宽度不变，浮层不会因此横移） */
  const [copied, setCopied] = useState(false)
  /** `open` 的镜像：事件回调里必须读**当下**的值，不能靠闭包（闭包永远是首帧那份） */
  const openRef = useRef(false)
  /** 本次选区的正文 + 上下文；与浮层同生共死（点按钮时读它） */
  const pendingRef = useRef<{ text: string; info: SelectionInfo; context: C } | null>(null)
  /** 浮层此刻展示的是哪段文字：同一段（滚动跟随）只挪位置，换了一段要重新走「落定」 */
  const shownTextRef = useRef<string | null>(null)
  /** 指针按着（拖选中）：这段时间一律不显示，松手才谈出现 */
  const draggingRef = useRef(false)
  /** 落定静默期定时器（`SETTLE_MS`）；每次 `selectionchange` 重置 */
  const settleTimerRef = useRef(0)
  /** 关闭后延迟卸载的定时器（`EXIT_MS`） */
  const exitTimerRef = useRef(0)
  /** 组件级 `dismiss` 用它调 effect 内部的 `close`（那个 `close` 要读 refs，不放在渲染闭包里） */
  const closeRef = useRef<(() => void) | null>(null)
  /**
   * 「已复制」的回执定时器（到点才收浮层 + 清选区）。
   *
   * ⚠️ 复制**不能立刻**清选区：`removeAllRanges()` 会触发 `selectionchange`，而那个监听
   * 的第一件事就是把浮层收掉 —— 勾还没画出来就没了。所以先让勾亮 1.2 秒。
   */
  const ackTimerRef = useRef(0)
  /**
   * 浮层定位层（量宽度用）+ 量到的宽度。
   *
   * 水平夹取要知道浮层有多宽（见 `left` 的计算）。宽度由内容决定、只在首次量到后
   * 缓存 —— 复制按钮的文字固定（回执只换图标、不换文字，就是为了不让它变宽），
   * 所以量一次就够，不必每帧量（每帧量会强制同步布局）。缩放动画在**内层**包裹上，
   * 不影响这里的 `offsetWidth`。
   */
  const layerRef = useRef<HTMLDivElement | null>(null)
  const [toolbarWidth, setToolbarWidth] = useState(0)
  /**
   * 已经量过宽度的那组动作（`actionsKey`）。
   *
   * ⚠️ 用「每次选区 / 每组动作量一次」而不是「每帧量」：`at` 在滚动 / 流式输出时每帧
   * 都在变，若把测量挂在它上面，每帧都会读一次 `offsetWidth` —— 那是**强制同步布局**，
   * 长会话里就是滚动卡顿的来源。宽度只由按钮决定，量一次足够；动作增删（例如调用方
   * 后补了 `onInsertSnippet`）时重测一次。
   */
  const measuredKeyRef = useRef<string | null>(null)
  /** 最近一次算出的**滚动容器水平边界**（由 `sync` 写入，渲染时用来夹取浮层位置） */
  const boundsRef = useRef<{ left: number; right: number } | null>(null)
  /** 回调 / 动作走 ref：调用方每次渲染都可能给新函数，进 effect 依赖会反复解绑重绑 */
  const acceptRef = useRef(accept)
  acceptRef.current = accept
  const captureRef = useRef(capture)
  captureRef.current = capture
  const actionsRef = useRef(actions)
  actionsRef.current = actions

  /** 动作清单（增删动作）变了：重新量一次宽度 */
  const actionsKey = actions.map((action) => action.id).join('\n')

  useLayoutEffect(() => {
    if (!at || measuredKeyRef.current === actionsKey) return
    const width = layerRef.current?.offsetWidth ?? 0
    if (width > 0) {
      measuredKeyRef.current = actionsKey
      setToolbarWidth(width)
    }
  }, [at, actionsKey])

  useEffect(() => {
    /**
     * 收浮层：先 `open=false` 播退出过渡，`EXIT_MS` 之后才从 DOM 摘掉。
     * 幂等 —— 拖选期间几乎每帧都会调它。
     */
    const close = (): void => {
      window.clearTimeout(settleTimerRef.current)
      settleTimerRef.current = 0
      // 已经不可见（没出现过 / 正在退出）就别动：重排卸载定时器会让浮层一直挂在 DOM 上
      if (!openRef.current) return
      openRef.current = false
      setOpen(false)
      // 「已复制」的勾与回执定时器跟着浮层一起收：下次浮出来的必须是「复制」而不是勾
      window.clearTimeout(ackTimerRef.current)
      ackTimerRef.current = 0
      setCopied(false)
      window.clearTimeout(exitTimerRef.current)
      exitTimerRef.current = window.setTimeout(() => {
        exitTimerRef.current = 0
        shownTextRef.current = null
        pendingRef.current = null
        // 下一次选区要重新量宽度（按钮文字理论上不变，但别把「量过」当成永久事实）
        measuredKeyRef.current = null
        setAt(null)
      }, EXIT_MS)
    }
    closeRef.current = close

    /** 读取当前选区 + 基础准入（空 / 折叠 / 输入框 / 范围外 / 没几何）。 */
    const readSelection = (): SelectionInfo | null => {
      const sel = window.getSelection()
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null
      const text = sel.toString().trim()
      if (!text) return null
      const range = sel.getRangeAt(0)
      const startNode = range.startContainer
      const startElement =
        startNode.nodeType === Node.ELEMENT_NODE
          ? (startNode as Element)
          : startNode.parentElement
      if (!startElement || startElement.closest('input, textarea, [contenteditable="true"]')) return null
      const endNode = range.endContainer
      const endElement =
        endNode.nodeType === Node.ELEMENT_NODE ? (endNode as Element) : endNode.parentElement
      if (!endElement) return null
      const scope = scopeRef?.current
      if (scope && (!scope.contains(startElement) || !scope.contains(endElement))) return null
      const info: SelectionInfo = { text, range, startElement, endElement }
      if (acceptRef.current && !acceptRef.current(info)) return null
      return info
    }

    /** 量出来的落点 + 选区身份（上下文只在真正要展示 / 展开时才捕获） */
    type Settled = {
      text: string
      info: SelectionInfo
      context: C
      pos: { x: number; y: number; below: boolean }
    }

    /**
     * 量一遍当前选区 —— **只测量、不决定显示**。
     *
     * null = 这段选区不归这个浮层管（不满足 readSelection / 没几何 / 被滚出视口）。
     * 「什么时候出现」全部由 `sync` 分派，别把显示条件写进这里。
     */
    const measure = (withContext: boolean): Settled | null => {
      const info = readSelection()
      if (!info) return null
      const rect = info.range.getBoundingClientRect()
      if (!rect.width && !rect.height) return null
      // 选区已经被滚出视口：收掉（位置重算得再准也没意义）
      if (rect.bottom < 0 || rect.top > window.innerHeight) return null
      /**
       * 浮层**优先贴在选区下方**（不挡正在读的那句话）；下方放不下（选区贴到内容区底边、
       * 或者选区一直选到末尾）才翻到上方。两边都放不下（选区几乎占满可视区）时收掉。
       *
       * 浮层必须待在**内容区**里（见 `scrollParentOf`）：不这么判的话，选区滚到顶部时
       * 浮层会飘进标签条 —— 而它是 body 上的 `fixed` 浮层，一定画在 chrome 之上，
       * 看起来就是「浮层压住了标签页」。
       */
      const container = scrollParentOf(info.startElement)
      const bounds = container?.getBoundingClientRect()
      boundsRef.current = bounds ? { left: bounds.left, right: bounds.right } : null
      const topLimit = bounds ? bounds.top : 0
      const bottomLimit = bounds ? bounds.bottom : window.innerHeight
      const fitsBelow = rect.bottom + TOOLBAR_GAP + TOOLBAR_HEIGHT <= bottomLimit
      const fitsAbove = rect.top - TOOLBAR_GAP - TOOLBAR_HEIGHT >= topLimit
      // 下方优先；下方放不下才翻到上面，两边都没空间就收掉
      if (!fitsBelow && !fitsAbove) return null
      const below = fitsBelow
      let context = undefined as C
      if (withContext) {
        const captured = captureRef.current ? captureRef.current(info) : (undefined as C)
        if (captured === null) return null
        context = captured
      }
      return {
        text: info.text,
        info,
        context,
        pos: {
          x: Math.round(rect.left + rect.width / 2),
          y: Math.round(below ? rect.bottom + TOOLBAR_GAP : rect.top - TOOLBAR_GAP),
          below
        }
      }
    }

    /** 写落点：位置没变就不 setState（流式输出时每帧都会重算一次，白重渲染） */
    const place = (pos: Settled['pos']): void => {
      setAt((prev) =>
        prev && prev.x === pos.x && prev.y === pos.y && prev.below === pos.below ? prev : pos
      )
    }

    /**
     * 让浮层出现（已经把旧的挪过去）。
     *
     * `setAt` 与 `setOpen(true)` 同批渲染、元素**首帧**就带上 `starting:` 的起点样式，
     * 过渡才播得出来 —— 不必先渲染一帧再置 open。
     */
    const reveal = (m: Settled): void => {
      window.clearTimeout(exitTimerRef.current)
      exitTimerRef.current = 0
      shownTextRef.current = m.text
      pendingRef.current = { text: m.text, info: m.info, context: m.context }
      place(m.pos)
      openRef.current = true
      setOpen(true)
    }

    /**
     * 一次「按最新选区更新浮层」。
     *
     * `allowReveal` 是这套东西的关键：默认**不放行出现**，只更新已经显示出来的浮层；
     * 要出现必须等静默期到点（`settle` 里以 true 再调一次）。拖选过程中浮层不跟着跑，
     * 靠的就是这个分派 + `draggingRef` 那道硬闸。
     */
    const sync = (allowReveal: boolean): void => {
      // 指针按着 = 正在拖选：一律不显示（连已经排进静默期的出现也一起取消）
      if (draggingRef.current) return close()
      const m = measure(false)
      if (!m) return close()
      // 同一段选区、只是位置变了（滚动 / 流式输出）：跟随，别重播一次出现动画，
      // 也不重新捕获上下文（旧浮层已经带着它了）
      if (openRef.current && shownTextRef.current === m.text) return place(m.pos)
      // 新选区还没落定：先收掉上一次的浮层，等静默期
      if (!allowReveal) {
        close()
        settle()
        return
      }
      const detailed = measure(true)
      if (!detailed) return close()
      reveal(detailed)
    }

    /**
     * 选区落定的静默期：`SETTLE_MS` 内没有新的 `selectionchange` 才算选完。
     *
     * ⚠️ 不能只靠它挡「拖选过程中出现」：按住不放停在原地时静默期照样会到点，
     * 那一路由 `draggingRef` 负责。两条一起才是「松手后才浮出」。
     */
    const settle = (): void => {
      window.clearTimeout(settleTimerRef.current)
      settleTimerRef.current = window.setTimeout(() => {
        settleTimerRef.current = 0
        sync(true)
      }, SETTLE_MS)
    }

    /**
     * `selectionchange` 在拖选过程中会连发多次，每次都量几何就是布局抖动 ——
     * 一帧合并一次（同一帧里调度多次只跑最后一次）。
     */
    let queued = 0
    const schedule = (): void => {
      if (queued) return
      queued = requestAnimationFrame(() => {
        queued = 0
        sync(false)
      })
    }
    /**
     * 拖选硬闸：`pointerdown` → `pointerup` 之间一律不显示。
     *
     * 松手时主动 `schedule()` 一次：拖回原位这种「选区没变化」的松手可能不再发
     * `selectionchange`，只等事件会永远不出来（静默期也就在这次 schedule 里重新起算）。
     */
    const onPointerDown = (event: PointerEvent): void => {
      if (event.button !== 0) return
      const target = event.target as Element | null
      // 点在浮层自己身上：交给按钮（它们的 `pointerdown` 已 preventDefault）
      if (target?.closest('[data-quote-layer]')) return
      // 触摸不设拖选闸：长按选区由系统产生，拖选区手柄发生在系统层，不保证再发
      // pointerup；置了 draggingRef 会永久卡在「拖选中」，气泡永远不出。
      if (event.pointerType === 'touch') {
        close()
        return
      }
      // 鼠标 / 笔点击别处 = 取消选中（原来挂在 mousedown 上，但触摸长按后 WebView 会补发
      // 兼容 mousedown 把刚建好的选区清掉；统一改成按 pointerType 分流，彻底避开兼容事件）
      if (shouldClearSelectionOnPointerDown(event)) {
        const sel = window.getSelection()
        if (sel && !sel.isCollapsed) sel.removeAllRanges()
      }
      draggingRef.current = true
      close()
    }
    const onPointerUp = (): void => {
      if (!draggingRef.current) return
      draggingRef.current = false
      schedule()
    }
    /**
     * 在窗口外松手收不到 `pointerup`：硬闸会永久卡在「拖选中」，浮层再也不出现。
     * 失焦时兜底放开。
     */
    const onWindowBlur = (): void => {
      if (!draggingRef.current) return
      draggingRef.current = false
      schedule()
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('pointerup', onPointerUp, true)
    document.addEventListener('pointercancel', onPointerUp, true)
    document.addEventListener('selectionchange', schedule)
    /**
     * 滚动 / 改窗口大小：**重算位置，而不是藏起来**。流式输出期间消息区一直在自动滚，
     * 一滚就藏的话「引用正在输出的那一段」根本点不着 —— 选区内容没变，变的只是位置。
     * （真滚出视口了，`measure` 里那道视口判断会收掉。）
     */
    /**
     * 滚动只在浮层已显示时需要跟随重定位（滚动前还没出现 / 正在拖选时不必每帧量选区）。
     * 这里不挂全量 scroll：长会话滚动时省掉每帧 getSelection + 布局读取。
     */
    const onScroll = (): void => {
      if (openRef.current) schedule()
    }
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', schedule)
    window.addEventListener('blur', onWindowBlur)
    return () => {
      if (queued) cancelAnimationFrame(queued)
      window.clearTimeout(ackTimerRef.current)
      window.clearTimeout(settleTimerRef.current)
      window.clearTimeout(exitTimerRef.current)
      closeRef.current = null
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('pointerup', onPointerUp, true)
      document.removeEventListener('pointercancel', onPointerUp, true)
      document.removeEventListener('selectionchange', schedule)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', schedule)
      window.removeEventListener('blur', onWindowBlur)
    }
    // `scopeRef` 是稳定的 ref 对象；换栏（split 里拖动标签）时元素可能换，但对象不变
  }, [scopeRef])

  /**
   * 收浮层 + 清选区（所有动作的收尾动作只有这一份）。
   *
   * 走 `closeRef` 而不是直接 `setAt(null)`：收起也要有过渡，由 effect 里的 `close`
   * 负责「先播动画、`EXIT_MS` 后再卸载」。
   */
  const dismiss = (): void => {
    window.getSelection()?.removeAllRanges()
    closeRef.current?.()
  }

  const runCopy = (): void => {
    const pending = pendingRef.current
    if (!pending) return
    void writeClipboard(pending.text).then(
      () => {
        setCopied(true)
        ackTimerRef.current = window.setTimeout(() => {
          ackTimerRef.current = 0
          // 回执期间用户可能已经划到别处了：那就别动他现在的选区，只收掉勾
          setCopied(false)
          if (pendingRef.current?.text === pending.text) dismiss()
        }, COPIED_MS)
      },
      () => toast.error(t('复制失败，请手动选择文本'))
    )
  }

  const runAction = (action: Extract<SelectionBubbleAction<C>, { kind?: 'action' }>): void => {
    const pending = pendingRef.current
    if (!pending) return
    // 先收浮层、清选区（内容已经拿到手，高亮留着只碍眼），再交给调用方
    dismiss()
    action.onSelect(pending.context, pending.info)
  }

  if (!at) return null
  /**
   * 水平位置：选区中点居中，再**夹进内容区**。
   *
   * 不夹的话，选区靠右时浮层会有一半探出容器（它是 `-translate-x-1/2` 居中的），
   * 探出去那截要么压到右侧面板、要么被视口裁掉。夹取用「容器左右边界 ± 半宽」，
   * 容器比浮层还窄（极窄的面板）时退化成居中 —— 那时没有合法位置，居中最好看。
   */
  const bounds = boundsRef.current
  const half = toolbarWidth / 2
  let left = at.x
  if (bounds && toolbarWidth > 0) {
    left =
      bounds.left + half > bounds.right - half
        ? Math.round((bounds.left + bounds.right) / 2)
        : Math.round(Math.min(Math.max(at.x, bounds.left + half), bounds.right - half))
  }
  return createPortal(
    <div
      ref={layerRef}
      data-quote-layer
      // `-translate-y-full` 只在浮层位于选区**上方**时用（下方时它本来就该往下长）
      className={cn(
        // 必须高于手机壳的内容页层：`apps/mobile` 的会话页是 z-[100]（SwipeBackLayer），
        // 旧值 z-50 会被整页盖住 —— 手机版选了字却完全没有气泡的根因。
        // 仍低于移动端弹层（z-[200]），不抢对话框 / 菜单的层级。
        'fixed z-[120] -translate-x-1/2',
        at.below ? 'translate-y-0' : '-translate-y-full'
      )}
      style={{ left, top: at.y }}
    >
      {/*
        出现 / 消失的过渡挂在**这一层**，不挂在定位层：定位层管 `-translate-x-1/2` /
        `-translate-y-full`（贴选区的那条边），动画层只管缩放与透明度，两者互不干涉。

        `starting:`（Tailwind 4.1+ 的 `@starting-style`）给「元素刚插入的那一帧」一个
        起点值 —— 少了它，挂上就是终态、过渡不播。这也是不用 `animate-in` 的原因：
        那套要额外等一帧，而且它的 `transform` 会盖掉定位层的居中位移。
      */}
      <div
        className={cn(
          'duration-150 ease-out',
          open
            ? 'transition-[scale]'
            : 'pointer-events-none transition-[scale,opacity]',
          'starting:scale-90 motion-reduce:transition-none',
          // 收缩 / 展开的原点贴着选区那一侧：在上方就从底边冒出来，在下方就从头冒出来
          at.below ? 'origin-top' : 'origin-bottom',
          // 关闭态还要摘掉点击：退出过渡那 `EXIT_MS` 里浮层仍在 DOM 上
          open ? 'scale-100 opacity-100' : 'scale-90 opacity-0'
        )}
      >
        <LiquidGlassSurface className="flex items-stretch rounded-full" tone="contrast">
          <div className="flex items-stretch overflow-hidden rounded-full">
            {actionsRef.current.map((action, index) => (
              <Fragment key={action.id}>
                {index > 0 && <span aria-hidden className="w-px shrink-0 bg-foreground/15" />}
                {action.kind === 'copy' ? (
                  <button
                    type="button"
                    /**
                     * ⚠️ `pointerdown` 必须 `preventDefault`：不拦的话浏览器会先把选区清掉，
                     * 等 onClick 里再读 `getSelection()` 就是空的 —— 内容当场丢掉。
                     */
                    onPointerDown={(e) => e.preventDefault()}
                    onClick={runCopy}
                    // ⚠️ 文案**不换**（只换图标）：换了文字浮层会变宽，而它是 `-translate-x-1/2`
                    // 居中的，一宽就整体横移几像素 —— 一个贴着选区的小浮层原地跳一下很显眼
                    title={copied ? t('已复制') : t('复制选中文字')}
                    aria-label={copied ? t('已复制') : t('复制选中文字')}
                    className={TOOLBAR_BUTTON}
                  >
                    {copied ? (
                      <Check className="size-3.5 text-emerald-500" />
                    ) : (
                      <Copy className="size-3.5" />
                    )}
                    {action.label ?? t('复制')}
                  </button>
                ) : (
                  <button
                    type="button"
                    onPointerDown={(e) => e.preventDefault()}
                    onClick={() => runAction(action)}
                    title={action.title}
                    className={TOOLBAR_BUTTON}
                  >
                    {action.icon}
                    {action.label}
                  </button>
                )}
              </Fragment>
            ))}
          </div>
        </LiquidGlassSurface>
      </div>
    </div>,
    document.body
  )
}
