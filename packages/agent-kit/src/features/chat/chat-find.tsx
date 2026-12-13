"use client";

/**
 * 会话内查找（Ctrl/Cmd+F）：在当前会话面板的**消息区**里找文本，Enter / Shift+Enter 上下跳，
 * Esc 关闭。命中项用 CSS Custom Highlight API 上色（见 `chat-find.css`），不动 DOM。
 *
 * ## 为什么自己不挂进全局快捷键表（`shared/lib/shortcuts.ts`）
 *
 * 那张表是「应用级」动作（命令面板 / 主题 / 新建会话…），由各端外壳 `app-shell.tsx` 的
 * window 捕获监听统一分发；而查找是**面板级**且要往具体面板里塞状态（每个会话面板各有一份
 * 查找条与命中集合）。照 `PANEL_SCOPED_SHORTCUT_ACTIONS` 的老路走，得让 PanelView 广播一个
 * 事件、各面板自己抢，还要在三个外壳里各改一处 —— 为了一个「Ctrl+F」不值得。
 * 这里由组件自己挂 window 捕获监听：**谁在鼠标下 / 谁里面有焦点，就在谁里面开**。
 *
 * ⚠️ 判定时**必须**放过编辑器与终端：Monaco 的 Ctrl+F 是它自己的查找浮层、xterm 里同理。
 * 不放过的话捕获阶段会先把按键吃掉，表现为「在文件里按 Ctrl+F 什么都不弹」。
 *
 * ## 搜索范围
 *
 * 只检索用户 / 助手的 text 正文（包括尚未挂载的历史），不检索思考、工具、摘要和附件。
 * 当前命中按正文 part 定位；临时铺开这段正文，不展开工具过程，再由文本节点建立 Range。
 *
 * ## 为什么每次重算都要重建 Range
 *
 * Range 挂在文本节点上，消息一旦重渲染（流式每帧都会）旧 Range 就指向被丢弃的节点，
 * `getBoundingClientRect()` 返回全 0、高亮也自动失效。所以匹配集合只在 `useEffect` 里
 * 按当前 DOM 现算，并用 `RECOLLECT_MIN_MS` 节流 —— 流式期间最多每 250ms 扫一次。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronUp, Search, X } from 'lucide-react'
import { Button } from '@fizz/ui/button'
import type { AgentChatMessage } from '@fizz/contracts/agent-api'
import '@fizz/agent-kit/features/chat/chat-find.css'
import { matchTextChunks, searchMessages, type MessageSearchHit } from '@fizz/agent-kit/shared/lib/message-search'
import { revealSearchRange, trackSearchMatch } from './chat-find-dom'

/** 重算匹配的最小间隔（ms）：流式期间靠它把「每帧重扫」压成「每 250ms 扫一次」 */
const RECOLLECT_MIN_MS = 250
/**
 * 单次最多收集的命中数。上限存在的意义是兜底（搜「的」能出几千个），
 * 不是性能优化 —— 走查文本节点本身是 O(文本长度)，很快。
 */
const MAX_MATCHES = 500

/** highlight 名，与 `chat-find.css` 里的两条 `::highlight()` 逐字一致 */
const HL_ALL = 'fizz-find'
const HL_ACTIVE = 'fizz-find-active'

/**
 * 同一时刻只允许**一个**面板往 `CSS.highlights` 里写。
 *
 * 名字是全局的（CSS 里没法注册动态名），桌面端又能同时挂多个会话面板；某个面板关掉查找时
 * 若无条件 `delete`，会把另一个面板的高亮一起清没。所以「最近一次打开查找的面板」持有所有权。
 */
let highlightOwner: symbol | null = null

/**
 * 最近一次和用户打过交道的面板（鼠标进去过 / 里面有过焦点）。
 *
 * 用途只有一个：命令落点。焦点悬空（刚点完侧栏）且鼠标也没停在会话上时，Ctrl+F 交给
 * 「上一次用的那个会话面板」—— 否则分屏下会谁都不响应。**不是**高亮所有权。
 */
let lastTouched: symbol | null = null

/** CSS Custom Highlight API 的最小面（浏览器不支持时整块返回 null） */
function highlightApi(): {
  registry: { set: (name: string, value: unknown) => void; delete: (name: string) => void }
  Highlight: new (...ranges: Range[]) => unknown
} | null {
  const registry = (globalThis.CSS as unknown as {
    highlights?: { set: (name: string, value: unknown) => void; delete: (name: string) => void }
  } | undefined)?.highlights
  const Highlight = (globalThis as unknown as { Highlight?: new (...ranges: Range[]) => unknown })
    .Highlight
  if (!registry || !Highlight) return null
  return { registry, Highlight }
}

export interface ChatFindProps {
  /** 会话面板根节点（`MessageList` 的那个 `relative` 容器）：定位查找条、限定生效范围 */
  panelRef: React.RefObject<HTMLDivElement | null>
  /** 消息列表：变化即视为「内容可能变了」，触发重算（内部已节流） */
  messages: AgentChatMessage[]
  /**
    * 开始搜索时补取更早的数据，不要求挂载它们的正文。
   */
  onSearchActive?: (active: boolean) => void
   onRevealMatch?: (hit: MessageSearchHit | null) => void
  /**
   * 顶栏工具条是不是**浮在**消息区上面（多标签端的 `ViewHeader` 是 `absolute top-0`，
   * 44px 高）。是的话查找条要落在它下面 —— 两者都贴 `top-2` 时，查找条（z-30）正好
   * 盖住工具条右侧那排按钮（终端 / 快捷功能），点了没反应。
   * 单标签端（手机）工具条在正常流里、不占消息区顶部，贴顶即可。
   */
  belowHeader?: boolean
}

export function ChatFind({ panelRef, messages, onSearchActive, onRevealMatch, belowHeader }: ChatFindProps) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [count, setCount] = useState(0)
  /** 当前命中下标（0 基；-1 = 没有命中） */
  const [active, setActiveState] = useState(-1)
  /** 每次重算 +1：让绘制 effect 跟着重跑（Range 存在 ref 里，不进 state） */
  const [revision, setRevision] = useState(0)
  /** 每次「用户要求跳转」+1：即使 active 没变（只有一条命中）也要重新滚一次 */
  const [revealSeq, setRevealSeq] = useState(0)

  const inputRef = useRef<HTMLInputElement>(null)
  const hitsRef = useRef<MessageSearchHit[]>([])
  const revealRef = useRef(onRevealMatch)
  revealRef.current = onRevealMatch
  const searchActiveRef = useRef(onSearchActive)
  searchActiveRef.current = onSearchActive
  /** 本实例的 highlight 所有权凭据 */
  const idRef = useRef(Symbol('chat-find'))
  const openRef = useRef(false)
  const activeRef = useRef(-1)
  /** 指针是否在本面板上（没焦点时的「这是哪个面板」判据） */
  const hoverRef = useRef(false)
  /** 下一次绘制时是否要把当前命中滚进视口 */
  const wantRevealRef = useRef(false)
  const lastCollectAtRef = useRef(0)
  const lastQueryRef = useRef('')

  const setActive = useCallback((next: number): void => {
    activeRef.current = next
    setActiveState(next)
  }, [])

  useEffect(() => {
    openRef.current = open
  }, [open])

  /**
   * 判定「这一下 Ctrl+F 归不归本面板」的作用域。
   *
   * ⚠️ 不能用 `panelRef.current` 本身：它所在的根节点只包消息区，而用户敲 Ctrl+F 时焦点
   * 多半在**下方输入框**里（`ChatComposer` 是 `MessageList` 的兄弟）。往上取一层正是
   * `ChatSurface` 的根容器（消息区 + 输入框），这才是「一个会话面板」的边界。
   */
  const scopeOf = useCallback(
    (): HTMLElement | null => panelRef.current?.parentElement ?? panelRef.current,
    [panelRef]
  )

  // 悬停 / 焦点跟踪：Ctrl+F 常常是「鼠标在会话里、焦点却不在」的场景（比如刚点完侧栏）
  useEffect(() => {
    const scope = scopeOf()
    if (!scope) return
    const enter = (): void => {
      hoverRef.current = true
      lastTouched = idRef.current
    }
    const leave = (): void => {
      hoverRef.current = false
    }
    const focusIn = (): void => {
      lastTouched = idRef.current
    }
    scope.addEventListener('pointerenter', enter)
    scope.addEventListener('pointerleave', leave)
    scope.addEventListener('focusin', focusIn)
    return () => {
      scope.removeEventListener('pointerenter', enter)
      scope.removeEventListener('pointerleave', leave)
      scope.removeEventListener('focusin', focusIn)
    }
  }, [scopeOf])

  /**
   * 只量目标正文 part，跨粗体 / 代码高亮文本节点匹配，过程文字不会挤占命中序号。
   */
  const collect = useCallback((hit: MessageSearchHit): Range[] => {
    const scroll = panelRef.current?.querySelector('[data-message-scroll]')
    const needle = query.trim().toLowerCase()
    const message = scroll?.querySelector(`[data-message-id="${CSS.escape(hit.messageId)}"]`)
    const root = message?.querySelector(`[data-find-text="${hit.partIndex}"]`)
    if (!root || needle.length === 0) return []
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node: Node): number {
        // 行内节点之间的纯空格也要保留，否则「foo bar」会被拼成「foobar」。
        if (!node.nodeValue) return NodeFilter.FILTER_REJECT
        const parent = node.parentElement
        // 控件标签 / 显式标注跳过的区域不算「会话内容」
        if (!parent || parent.closest('button, [role="button"], [data-find-skip], [hidden], [aria-hidden="true"], script, style')) return NodeFilter.FILTER_REJECT
        return NodeFilter.FILTER_ACCEPT
      }
    })
    const nodes: Node[] = []
    let node = walker.nextNode()
    while (node) {
      nodes.push(node)
      node = walker.nextNode()
    }
    return matchTextChunks(nodes.map(node => node.nodeValue ?? ''), needle, MAX_MATCHES).map(match => {
      const range = document.createRange()
      range.setStart(nodes[match.startChunk], match.startOffset)
      range.setEnd(nodes[match.endChunk], match.endOffset)
      return range
    })
  }, [panelRef, query])

  const openFind = useCallback((): void => {
    highlightOwner = idRef.current
    wantRevealRef.current = true
    setOpen(true)
    // 条要等这一帧渲染出来才存在
    requestAnimationFrame(() => {
      inputRef.current?.focus()
      inputRef.current?.select()
    })
  }, [])

  const closeFind = useCallback((): void => {
    setOpen(false)
    wantRevealRef.current = false
    revealRef.current?.(null)
    // 只清自己的：另一个面板可能在用同一批 highlight 名（见 highlightOwner）
    if (highlightOwner === idRef.current) {
      highlightOwner = null
      const api = highlightApi()
      api?.registry.delete(HL_ALL)
      api?.registry.delete(HL_ACTIVE)
    }
  }, [])

  const searching = open && query.trim().length > 0
  useEffect(() => {
    searchActiveRef.current?.(searching)
    return () => searchActiveRef.current?.(false)
  }, [searching])

  /** 上下跳（`delta` = ±1，越界环绕） */
  const goto = useCallback(
    (delta: number): void => {
      const total = hitsRef.current.length
      if (total === 0) return
      const current = activeRef.current
      const next =
        current < 0 || current >= total ? (delta > 0 ? 0 : total - 1) : (current + delta + total) % total
      setActive(next)
      wantRevealRef.current = true
      setRevealSeq((seq) => seq + 1)
    },
    [setActive]
  )

  // Ctrl/Cmd+F 开查找、Esc 关查找（捕获阶段：优先于输入框 / 终端自己的按键处理）
  useEffect(() => {
    /** 焦点落在本面板里？（编辑器 / 终端除外：它们自己的按键有语义） */
    const focusInside = (): boolean => {
      const focus = document.activeElement as HTMLElement | null
      if (!focus || focus === document.body) return false
      if (focus.closest('.monaco-editor, .xterm')) return false
      return !!scopeOf()?.contains(focus)
    }
    /**
     * 焦点「悬空」（body / 无）：用户刚点过侧栏、或刚关掉某个弹窗。
     * 分屏时多个面板都会满足它，所以不能直接当成本面板命中 —— 还得叠加鼠标位置。
     */
    const focusIsLoose = (): boolean => {
      const focus = document.activeElement as HTMLElement | null
      return !focus || focus === document.body
    }
    /** 这一下 Ctrl+F 该归本面板吗 */
    const isPanelTarget = (): boolean =>
      focusInside() || (focusIsLoose() && (hoverRef.current || lastTouched === idRef.current))
    const onKey = (event: KeyboardEvent): void => {
      if (event.isComposing) return
      const mod = event.ctrlKey || event.metaKey
      if (mod && !event.altKey && !event.shiftKey && event.code === 'KeyF') {
        if (!isPanelTarget()) return
        event.preventDefault()
        event.stopPropagation()
        openFind()
        return
      }
      if (event.key === 'Escape' && openRef.current && isPanelTarget()) {
        /*
         * 只在「焦点还在本面板里」时才吃掉 Esc。
         *
         * 无脑拦 Esc 的后果很具体：查找条开着的同时用户用鼠标点开一个对话框（会话重命名 /
         * 工作区设置…），那一下 Esc 本该关对话框 —— 被这里先吃掉就成了「按 Esc 对话框不动、
         * 查找条反而关了」。
         *
         * 被吃掉的这一下也不能再落到输入框（「流式中按 Esc 停止本轮」）或终端上。
         */
        event.preventDefault()
        event.stopPropagation()
        closeFind()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [scopeOf, openFind, closeFind])

  // 卸载时别把高亮留在页面上
  useEffect(() => {
    const id = idRef.current
    return () => {
      if (highlightOwner !== id) return
      highlightOwner = null
      const api = highlightApi()
      api?.registry.delete(HL_ALL)
      api?.registry.delete(HL_ACTIVE)
    }
  }, [])

  // 重算匹配：query 变、消息变（流式会高频变）都要重扫，按 RECOLLECT_MIN_MS 节流
  useEffect(() => {
    if (!open) return
    const elapsed = Date.now() - lastCollectAtRef.current
    const delay = elapsed >= RECOLLECT_MIN_MS ? 0 : RECOLLECT_MIN_MS - elapsed
    const timer = window.setTimeout(() => {
      lastCollectAtRef.current = Date.now()
      const previousHit = hitsRef.current[activeRef.current]
      const hits = searchMessages(messages, query, MAX_MATCHES)
      hitsRef.current = hits
      setCount(hits.length)
      const needle = query.trim()
      const queryChanged = lastQueryRef.current !== needle
      if (queryChanged) wantRevealRef.current = true
      lastQueryRef.current = needle
      const current = activeRef.current
      const retained = previousHit ? hits.findIndex(hit => hit.messageId === previousHit.messageId && hit.partIndex === previousHit.partIndex && hit.occurrence === previousHit.occurrence) : -1
      const next = hits.length === 0 ? -1 : queryChanged || current < 0 ? 0 : retained >= 0 ? retained : Math.min(current, hits.length - 1)
      if (previousHit && retained < 0 && next >= 0) wantRevealRef.current = true
      setActive(next)
      setRevision((value) => value + 1)
    }, delay)
    return () => window.clearTimeout(timer)
  }, [open, query, messages, collect, setActive])

  // 绘制高亮 + 需要时把当前命中滚进视口
  useEffect(() => {
    if (!open) return
    const index = activeRef.current
    const hit = hitsRef.current[index]
    if (!hit || wantRevealRef.current) revealRef.current?.(hit ?? null)
    const scroll = panelRef.current?.querySelector<HTMLElement>('[data-message-scroll]')
    if (!scroll) return
    // 正文提交与虚拟占位重排都可能晚于两帧；短暂跟踪布局，并在切换命中时取消旧任务。
    return trackSearchMatch(scroll, (reveal) => {
      const ranges = hit ? collect(hit) : []
      // 不把找不到的第 N 个命中偷偷降级成最后一个，否则切换计数会变、位置却不动。
      const range = hit ? ranges[hit.occurrence] : undefined
      const api = highlightApi()
      if (api && highlightOwner === idRef.current) {
        api.registry.set(HL_ALL, new api.Highlight(...ranges))
        api.registry.set(HL_ACTIVE, range ? new api.Highlight(range) : new api.Highlight())
      } else if (!api && range) {
        // 老内核没有 Highlight API：至少把当前命中选进原生选区。
        const selection = window.getSelection()
        selection?.removeAllRanges()
        selection?.addRange(range)
      }
      if (!range) return false
      if (!reveal) return true
      const revealed = revealSearchRange(range, scroll)
      if (revealed) wantRevealRef.current = false
      return revealed
    }, wantRevealRef.current, () => { wantRevealRef.current = false })
  }, [open, active, revision, revealSeq, panelRef, collect])

  if (!open) return null

  const needle = query.trim()
  return (
    <div
      role="search"
      className={`absolute right-2 z-30 flex max-w-[calc(100%_-_1rem)] items-center gap-0.5 rounded-lg border border-border/70 bg-popover/95 py-1 pr-1 pl-1.5 text-popover-foreground shadow-md backdrop-blur-sm animate-in fade-in slide-in-from-top-1 duration-150 ${
        belowHeader ? 'top-12' : 'top-2'
      }`}
    >
      <Search className="size-3.5 shrink-0 text-muted-foreground" />
      <input
        ref={inputRef}
        value={query}
        onChange={(event) => {
          const value = event.target.value
          setQuery(value)
        }}
        onKeyDown={(event) => {
          // Esc 由 window 捕获那层统一处理（它先于这里拿到事件），这里只管上下跳
          if (event.key !== 'Enter') return
          event.preventDefault()
          event.stopPropagation()
          goto(event.shiftKey ? -1 : 1)
        }}
        placeholder="在会话中查找"
        aria-label="在会话中查找"
        spellCheck={false}
        autoComplete="off"
        className="h-6 w-40 max-w-[38vw] min-w-0 bg-transparent px-1 text-sm outline-none placeholder:text-muted-foreground"
      />
      <span className="shrink-0 px-1 text-xs text-muted-foreground tabular-nums">
        {needle === '' ? '' : count === 0 ? '无结果' : `${active + 1}/${count}`}
      </span>
      <Button
        type="button"
        size="icon"
        variant="ghost"
        className="size-6 shrink-0"
        aria-label="上一个匹配"
        disabled={count === 0}
        onClick={() => goto(-1)}
      >
        <ChevronUp className="size-3.5" />
      </Button>
      <Button
        type="button"
        size="icon"
        variant="ghost"
        className="size-6 shrink-0"
        aria-label="下一个匹配"
        disabled={count === 0}
        onClick={() => goto(1)}
      >
        <ChevronDown className="size-3.5" />
      </Button>
      <Button
        type="button"
        size="icon"
        variant="ghost"
        className="size-6 shrink-0"
        aria-label="关闭查找"
        onClick={closeFind}
      >
        <X className="size-3.5" />
      </Button>
    </div>
  )
}
