/**
 * 「代码修改前后对比」：git 风格的 unified diff 视图。
 *
 * 三个来源共用这一个视图：
 * - 工具卡（见 PartView 里的 `buildFileDiff`）：edit 的 old_string / new_string 做行级
 *   diff、write 的整文件当作「空 → 全文」的全量新增；
 * - 源代码管理面板：`git diff` 的原始文本解析出来的 hunks（见 `parseUnifiedDiff`）；
 * - 提交详情：`splitDiffByFile` 切出来的每个文件的 hunks。
 *
 * 观感对齐 GitHub：代码正文统一 `text-foreground`（靠整行底色区分增删，不再给正文染色），
 * 行首一条增删色条，行内改动另加深一层底色，连续超过 4 行的上下文折成「N 行未修改」。
 * 长行默认沿用编辑器的全局折行偏好；消息流工具卡固定不折行，超宽内容横向滚动。
 *
 * `toolbar` 只在源代码管理面板里开：那边空间够，给「展开 / 收起全部未修改行、
 * 统一 / 并排视图、折行、复制 diff 原文」这几颗快捷按钮。
 *
 * 正文划选 → 通用选区气泡（`SelectionBubbleLayer`）浮出「复制 / 全选」；调用方给了
 * `onInsertSnippet`（会话里的文件 / diff 标签与 Git 面板）时再加一颗「添加到会话」。
 * 有 `onOpenInFiles` 时再给「编辑」：选区首条代码行映射到新文件，顶栏入口则定位首处改动。
 * 三端行为一样（Electron 壳没有原生右键菜单，Web 端也不依赖它）。
 *
 * 不放进工具返回值、不送回模型：那样会把整文件灌进模型上下文。
 */
import { useEffect, useMemo, useRef, useState, type ComponentProps, type CSSProperties, type ReactNode } from 'react'
import { FilePenLine, MessageSquarePlus, TextSelect } from 'lucide-react'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { languageOfFile } from '@fizz/agent-kit/shared/lib/code-language'
import {
  SelectionBubbleLayer,
  type SelectionBubbleAction
} from '@fizz/agent-kit/shared/components/SelectionBubble'
import type { EditorSnippet } from '@fizz/agent-kit/shared/lib/editor-snippet'
import { setWordWrap, useWordWrap } from '@fizz/agent-kit/shared/lib/editor-view-prefs'
import { setDiffSingleGutter, useDiffSingleGutter } from '@fizz/agent-kit/shared/lib/diff-prefs'
import { useCodeFontZoom } from '@fizz/agent-kit/shared/lib/code-font'
import { diffGutterWidth, diffRows, diffStat, type DiffHunk } from '@fizz/agent-kit/shared/lib/diff'
import { splitDiffRows } from '@fizz/agent-kit/shared/lib/diff-split'
import { SplitRows, UnifiedRows } from '@fizz/agent-kit/features/git/DiffRows'
import { DiffToolbar, type DiffViewMode } from '@fizz/agent-kit/features/git/DiffToolbar'
import { DiffFindBar } from '@fizz/agent-kit/features/git/DiffFindBar'
import { useHighlightedHunks } from '@fizz/agent-kit/features/git/diff-highlight'
import { diffEditLocations, selectedDiffEditLine } from './diff-edit-location'
import { GitImageDiffView, type GitImageDiffSource } from './GitImageDiffView'
import { isImageDiffPath } from './image-diff-state'
import {
  EMPTY_DIFF_FIND_RESULT,
  buildDiffFindResult,
  collectSplitFindLines,
  collectUnifiedFindLines,
  diffLineKey,
  diffPanelShortcutOf,
  type DiffFindHighlight
} from '@fizz/agent-kit/features/git/diff-find'

/** `DiffHunk` 的定义搬到了 `lib/diff`（解析器和视图共用）；这里转出，保持老引用可用 */
export type { DiffHunk }

/**
 * `+N −M` 的增删计数（**唯一的配色 / 字形口径**）。
 *
 * 两处用：对比视图的文件头、工具卡头部（工具卡那截由 `PartView` 传进 `ToolHeader` 的
 * `detailExtra`）。抽出来是为了两处永远长得一样 —— 同一个改动在两个地方显示不同颜色或
 * 不同的减号，比不显示更让人犯嘀咕。
 *
 * 减号用 U+2212（`−`）而不是 ASCII `-`：等宽字体下它和 `+` 一样宽，数字不会左右跳。
 *
 * ⚠️ `text-xs` 与 `font-mono` 都必须自带：
 * - `text-xs`：工具卡头部那行不给基准字号（只给颜色），不写会继承消息正文，
 *   数字比旁边的工具名（`text-sm`）还大；
 * - `font-mono`：工具卡头部紧挨着的明细（路径 / 命令）就是等宽字体，无衬线字体里的
 *   `−`（U+2212）常要回退到别的字体取字形，`+` 与 `−` 的视觉高度、基线会和路径对不齐。
 */
export function DiffStat({ adds, dels }: { adds: number; dels: number }) {
  return (
    <span className="shrink-0 font-mono text-xs tabular-nums">
      <span className="text-emerald-500">+{adds}</span>{' '}
      <span className="text-red-500">−{dels}</span>
    </span>
  )
}

/** 分段控件里的一格（统一 / 并排）已随顶栏一起搬到 `DiffToolbar` */

export function FileDiffView({ imageSource, ...props }: ComponentProps<typeof TextFileDiffView> & { imageSource?: GitImageDiffSource }) {
  const path = props.highlightPath ?? props.path
  if (imageSource && isImageDiffPath(path)) return <GitImageDiffView key={`${imageSource.workspaceId}\0${imageSource.repo ?? ''}\0${path}\0${imageSource.from ?? ''}\0${imageSource.to ?? ''}\0${imageSource.staged ? 1 : 0}`} path={path} source={imageSource}
    fill={props.fill} hideHeader={props.hideHeader} headerStart={props.headerStart} headerEnd={props.headerEnd}
    onOpenInFiles={props.onOpenInFiles && !props.deleted ? () => props.onOpenInFiles!(1) : undefined} />
  return <TextFileDiffView {...props} />
}

function TextFileDiffView({
  path,
  hunks,
  deleted,
  hideHeader,
  headerStart,
  headerEnd,
  toolbar,
  wordWrap,
  viewMode: viewModeProp,
  onViewModeChange,
  expandGaps,
  rawText,
  highlightPath,
  onOpenInFiles,
  onInsertSnippet,
  fill
}: {
  path: string
  hunks: DiffHunk[]
  /** Git 删除项仍可能有原文，仅在没有差异块时显示删除提示。 */
  deleted?: boolean
  /** 调用方自己已展示路径与增删计数时（如提交详情的文件行）隐藏文件头 */
  hideHeader?: boolean
  /** 受控视图模式（多个文件共用一条工具条时由外层统一传入） */
  viewMode?: DiffViewMode
  onViewModeChange?: (mode: DiffViewMode) => void
  /** 外层工具条统一控制「展开全部未修改行」：true 全部展开、false 全部收起；不传时用内部状态 */
  expandGaps?: boolean
  /** 文件名左侧的操作（如工作区 diff 的刷新、返回列表），避免调用方另占一行。 */
  headerStart?: ReactNode
  /** 文件名右侧（工具条之后）的操作（如 git 预览的上一文件 / 下一文件）。 */
  headerEnd?: ReactNode
  /** 显示 diff 快捷工具条（源代码管理面板里开；消息流卡片空间不够，不开） */
  toolbar?: boolean
  /** 覆盖全局折行偏好；消息列表里的工具 diff 固定不折行，改用横向滚动查看长行。 */
  wordWrap?: boolean
  /**
   * 铺满父容器：文件头固定在顶部，只有正文内部滚动。
   *
   * 只给「标签页里的 diff」用（`FilesPanelFileBody`）——消息流工具卡与提交详情是随内容长的，
   * 不能吃 `h-full`，否则一张卡会把整个气泡撑满。
   */
  fill?: boolean
  /** diff 原文，给工具条的「复制 diff」用；没有就不显示那颗按钮 */
  rawText?: string
  /** 真实文件路径（只用来按后缀挑语法高亮语言；`path` 可能是带「（提交 xxx）」的展示串） */
  highlightPath?: string
  /** 在工作区文件面板打开当前文件并进入编辑模式；传新文件中的 1-based 目标行号。 */
  onOpenInFiles?: (line: number) => void
  /** 选区气泡「添加到会话」：把选中内容作为代码片段交给当前对话的输入框（只有会话里的面板传） */
  onInsertSnippet?: (snippet: EditorSnippet) => void
}) {
  const t = useT()
  const { adds, dels } = diffStat(hunks)
  const globalWordWrap = useWordWrap()
  const wrap = wordWrap ?? (globalWordWrap === 'on')
  /** 统一视图的行号列数（单列 / 双列），全局偏好；顶栏那颗开关也能改 */
  const singleGutter = useDiffSingleGutter()
  const [innerViewMode, setInnerViewMode] = useState<DiffViewMode>('unified')
  const viewMode = viewModeProp ?? innerViewMode
  const setViewMode = onViewModeChange ?? setInnerViewMode
  /** 折叠状态按 gap key 记：diff 刷新后 key 不变就保持展开，不会每轮把用户折回去 */
  const [openGaps, setOpenGaps] = useState<readonly string[]>([])
  // Ctrl/Cmd + 滚轮调字号（标签页 diff 与提交详情 diff 都支持；消息流工具卡不开，普通滚轮照常滚动）
  const zoomEnabled = Boolean(fill || toolbar)
  const { fontSize, containerRef } = useCodeFontZoom(zoomEnabled)
  // 语法高亮只在调用方给了真实文件路径时开启；消息流工具卡不传 highlightPath，保持不上色
  const highlighted = useHighlightedHunks(
    hunks,
    highlightPath,
    Boolean(highlightPath)
  )
  const unified = useMemo(() => diffRows(highlighted), [highlighted])
  const split = useMemo(() => splitDiffRows(highlighted), [highlighted])
  // 并排不折行时，两侧的滚动区必须跨越所有 hunk，不能每个片段 / 每行各滚各的。
  const splitEntries = useMemo(() => split.flat(), [split])
  const editLocations = useMemo(() => diffEditLocations(hunks), [hunks])

  // 行号列宽：按最大行号位数算（`ch` 随字号变，5 位数的行号也不会压到代码上）
  const noWidth = useMemo(() => diffGutterWidth(hunks), [hunks])

  /** diff 正文根节点：选区气泡的归属范围，也是「全选」的作用对象 */
  const bodyRef = useRef<HTMLDivElement | null>(null)

  /* diff 面板（`toolbar`）才有的快捷键：Alt+Z 切折行、Ctrl/Cmd+Shift+F 面板内查找。
   * 消息流工具卡复用同一个视图但不开 `toolbar`，不挂这组监听；提交详情开了 `toolbar` 但隐藏文件头，共用外层工具条。 */
  const [findOpen, setFindOpen] = useState(false)
  const [findQuery, setFindQuery] = useState('')
  const [findActive, setFindActive] = useState(0)
  /** 每次跳转 +1：同一处命中也要重新滚进视口 */
  const [findSeq, setFindSeq] = useState(0)
  const findInputRef = useRef<HTMLInputElement | null>(null)
  const findOpenRef = useRef(false)
  findOpenRef.current = findOpen
  const hoverRef = useRef(false)
  const wrapRef = useRef(wrap)
  wrapRef.current = wrap

  const changeFindQuery = (value: string): void => {
    setFindQuery(value)
    setFindActive(0)
    setFindSeq((seq) => seq + 1)
  }
  const closeFind = (): void => {
    setFindOpen(false)
    requestAnimationFrame(() => {
      const el = containerRef.current
      if (!el) return
      const active = document.activeElement as HTMLElement | null
      if (!active || !el.contains(active)) el.focus()
    })
  }

  useEffect(() => {
    if (!toolbar) return
    const el = containerRef.current
    if (!el) return
    const isTarget = (): boolean => {
      // 非活动标签在面板里是 `hidden`（display:none）：不能响应
      if (!el.isConnected || el.getClientRects().length === 0) return false
      const active = document.activeElement as HTMLElement | null
      if (active && el.contains(active)) return true
      // 焦点在别的输入框 / 编辑器 / 终端里时，不因鼠标停在 diff 上就抢键
      if (
        active &&
        active !== document.body &&
        active.closest('input, textarea, select, [contenteditable="true"], .monaco-editor, .xterm')
      ) {
        return false
      }
      return hoverRef.current
    }
    const openFind = (): void => {
      setFindOpen(true)
      requestAnimationFrame(() => {
        findInputRef.current?.focus()
        findInputRef.current?.select()
      })
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.isComposing || event.defaultPrevented) return
      if (event.key === 'Escape' && findOpenRef.current) {
        const active = document.activeElement as HTMLElement | null
        if (!active || !el.contains(active)) return
        event.preventDefault()
        event.stopPropagation()
        event.stopImmediatePropagation()
        closeFind()
        return
      }
      if (!isTarget()) return
      const shortcut = diffPanelShortcutOf(event)
      if (!shortcut) return
      event.preventDefault()
      event.stopPropagation()
      event.stopImmediatePropagation()
      if (shortcut === 'find') {
        openFind()
        return
      }
      if (event.repeat) return
      setWordWrap(wrapRef.current ? 'off' : 'on')
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
    // closeFind 只读 ref / 稳定 setter，不需要进依赖
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toolbar, containerRef])

  const findLines = useMemo(() => {
    if (!toolbar) return []
    return viewMode === 'split' ? collectSplitFindLines(split) : collectUnifiedFindLines(unified)
  }, [toolbar, viewMode, unified, split])
  const findResult = useMemo(() => {
    if (!toolbar || !findOpen) return EMPTY_DIFF_FIND_RESULT
    return buildDiffFindResult(findLines, findQuery)
  }, [toolbar, findOpen, findLines, findQuery])
  const findCount = findResult.matches.length
  const findIndex = findCount === 0 ? -1 : Math.min(findActive, findCount - 1)
  const findHighlight = useMemo<DiffFindHighlight | undefined>(() => {
    if (!toolbar || !findOpen || findCount === 0) return undefined
    return { ranges: findResult.ranges, active: findIndex }
  }, [toolbar, findOpen, findCount, findResult, findIndex])

  const gotoFind = (delta: number): void => {
    if (findCount === 0) return
    const current = findIndex < 0 ? (delta > 0 ? -1 : 0) : findIndex
    setFindActive((current + delta + findCount) % findCount)
    setFindSeq((seq) => seq + 1)
  }

  /** 当前命中：落在折叠块里就展开它；展开后把命中滚进视口 */
  useEffect(() => {
    if (!toolbar || !findOpen || findIndex < 0) return
    const match = findResult.matches[findIndex]
    if (!match) return
    if (match.gapKey && !openGaps.includes(match.gapKey)) {
      setOpenGaps((prev) => (prev.includes(match.gapKey!) ? prev : [...prev, match.gapKey!]))
      return
    }
    const frame = requestAnimationFrame(() => {
      const body = bodyRef.current
      if (!body) return
      const activeSpan = body.querySelector<HTMLElement>('[data-diff-match-active="true"]')
      const lineEl =
        activeSpan?.closest<HTMLElement>('[data-diff-line]') ??
        Array.from(body.querySelectorAll<HTMLElement>('[data-diff-line]')).find(
          (item) => item.dataset.diffLine === diffLineKey(match.line)
        )
      ;(activeSpan ?? lineEl)?.scrollIntoView({ block: 'center', inline: 'nearest' })
    })
    return () => cancelAnimationFrame(frame)
  }, [toolbar, findOpen, findIndex, findResult, findSeq, openGaps, viewMode])
  /** 全选正文：行号 / 增删号是 `select-none`，所以复制出去只有代码本身。 */
  const selectAll = (): void => {
    const body = bodyRef.current
    const selection = window.getSelection()
    if (!body || !selection) return
    const range = document.createRange()
    range.selectNodeContents(body)
    selection.removeAllRanges()
    selection.addRange(range)
  }
  /** 体现实路径用 `highlightPath`（展示串可能带「（提交 xxx）」或 `old → new`） */
  const snippetPath = highlightPath ?? path
  const bubbleActions: SelectionBubbleAction<{ line: number | undefined }>[] = [
    ...(onOpenInFiles && !deleted ? [{
      id: 'edit',
      label: t('编辑'),
      title: t('在文件面板中打开并编辑'),
      icon: <FilePenLine className="size-3.5" aria-hidden="true" />,
      onSelect: ({ line }: { line: number | undefined }) => onOpenInFiles(line ?? editLocations.first)
    }] : []),
    ...(onInsertSnippet && snippetPath
      ? [
          {
            id: 'insert',
            label: t('添加到会话'),
            icon: <MessageSquarePlus className="size-3.5" />,
            onSelect: (_context: { line: number | undefined }, selection: { text: string }) =>
              onInsertSnippet({
                path: snippetPath,
                text: selection.text,
                language: languageOfFile(snippetPath)
              })
          }
        ]
      : []),
    { id: 'copy', kind: 'copy' },
    {
      id: 'select-all',
      label: t('全选'),
      icon: <TextSelect className="size-3.5" />,
      onSelect: () => selectAll()
    }
  ]

  const gapKeys = useMemo(() => {
    const keys: string[] = []
    for (const hunk of viewMode === 'unified' ? unified : split) {
      for (const row of hunk) if (row.kind === 'gap') keys.push(row.key)
    }
    return keys
  }, [unified, split, viewMode])
  const allExpanded = gapKeys.length > 0 && gapKeys.every((key) => openGaps.includes(key))
  // 外层工具条统一切换时同步折叠状态；数据刷新但开关没变时不覆盖用户手动展开的折叠块
  const prevExpandGaps = useRef(expandGaps)
  useEffect(() => {
    if (expandGaps === undefined) return
    const changed = prevExpandGaps.current !== expandGaps
    prevExpandGaps.current = expandGaps
    if (!changed && !expandGaps) return
    setOpenGaps(expandGaps ? gapKeys : [])
  }, [expandGaps, gapKeys])

  const isOpen = (key: string): boolean => openGaps.includes(key)
  const toggleGap = (key: string): void =>
    setOpenGaps((prev) => (prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key]))
  const toggleAll = (): void =>
    setOpenGaps((prev) => {
      const rest = prev.filter((key) => !gapKeys.includes(key))
      return allExpanded ? rest : [...rest, ...gapKeys]
    })

  return (
    <div
      ref={containerRef}
      tabIndex={toolbar ? -1 : undefined}
      data-diff-find-root={toolbar ? '' : undefined}
      onPointerEnter={toolbar ? () => { hoverRef.current = true } : undefined}
      onPointerLeave={toolbar ? () => { hoverRef.current = false } : undefined}
      className={cn(
        'relative overflow-hidden font-mono text-xs outline-none',
        fill && 'flex h-full min-h-0 flex-col'
      )}
    >
      {/* 文件头：路径 + 增删计数（+ 面板里的快捷工具条 + 调用方的导航）。`fill` 下固定，不跟正文滚动 */}
      {!hideHeader && (toolbar ? (
        // 单行优先：左侧是返回 / 路径 / 增删统计，右侧是工具条与上一文件 / 下一文件；
        // 窄到放不下时右侧整组折到下一行，路径只显示一次，不再和外部标题栏各占一行重复文件名
        <div className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 px-2 py-1 text-muted-foreground">
          <div className="flex min-w-40 flex-1 items-center gap-2">
            {headerStart}
            <span className="min-w-0 flex-1 truncate" title={path}>
              {path}
            </span>
            <DiffStat adds={adds} dels={dels} />
          </div>
          <div className="ml-auto flex shrink-0 items-center gap-1">
            <DiffToolbar
              viewMode={viewMode}
              onViewModeChange={setViewMode}
              wrap={wrap}
              onToggleWrap={() => setWordWrap(wrap ? 'off' : 'on')}
              singleGutter={singleGutter}
              onToggleSingleGutter={() => setDiffSingleGutter(!singleGutter)}
              gapCount={gapKeys.length}
              allExpanded={allExpanded}
              onToggleAll={toggleAll}
              rawText={rawText}
              onOpenInFiles={onOpenInFiles && !deleted ? () => onOpenInFiles(editLocations.first) : undefined}
            />
            {headerEnd}
          </div>
        </div>
      ) : (
        <div className="flex shrink-0 items-center gap-2 px-2 py-1 text-muted-foreground">
          {headerStart}
          <span className="min-w-0 flex-1 truncate" title={path}>
            {path}
          </span>
          <DiffStat adds={adds} dels={dels} />
          {headerEnd}
        </div>
      ))}

      {toolbar && findOpen && (
        <DiffFindBar
          inputRef={findInputRef}
          query={findQuery}
          onQueryChange={changeFindQuery}
          count={findCount}
          active={findIndex}
          onGoto={gotoFind}
          onClose={closeFind}
          belowHeader={!hideHeader}
        />
      )}

      {deleted && hunks.length === 0 ? (
        <div className="px-2 py-1.5 text-muted-foreground">
          {t('文件已删除（没有原文可对比）')}
        </div>
      ) : hunks.length === 0 ? (
        <div className="px-2 py-1.5 text-muted-foreground">
          {t('没有可展示的文本差异（二进制文件，或只有权限 / 模式变化）')}
        </div>
      ) : (
        // 面板统一视图由正文同时滚动两轴，横条留在视口底部。并排不折行时两栏各自横滚。
        // 提交详情里的文件 diff 也开 toolbar（但不吃 fill）：同样要露出横向滚动条，否则关掉折行后
        // 只能靠触控板 / Shift+滚轮盲滚。只有消息流工具卡（无 toolbar）才隐藏横条。
        <>
          <div
            ref={bodyRef}
            data-git-diff-scroll
            // 代码正文必须能拖选（触屏禁选规则 / 浏览器扩展都认这个出口）。
            data-allow-select=""
            // 行号栏是粘性的，底色必须实色（壁纸模式下 `--surface-1` 是半透明的）：
            // 这个属性把它换回不透明主题色，见 `useColorTheme` 里 `[data-fizz-opaque]` 那段
            data-fizz-opaque={fill ? '' : undefined}
            className={fill ? 'min-h-0 flex-1 overflow-auto' : toolbar ? 'overflow-x-auto' : 'overflow-x-auto no-scrollbar'}
            // 字号只在正文上生效：文件头（路径 / 计数 / 图标）是 chrome，跟着放大只会挤掉路径
            // `--diff-no-w`：行号列宽（按最大行号位数算，见上面 `noWidth`），`DiffRows` 里读它
            style={
              {
                '--diff-no-w': noWidth,
                ...(zoomEnabled ? { fontSize: `${fontSize}px` } : null)
              } as CSSProperties
            }
          >
            {viewMode === 'split' ? (
              <SplitRows rows={splitEntries} wrap={wrap} isOpen={isOpen} onToggleGap={toggleGap} search={findHighlight} />
            ) : (
              <div className={wrap ? 'w-full' : 'min-w-max'}>
                {unified.map((rows, hi) => (
                  <UnifiedRows
                    key={hi}
                    rows={rows}
                    wrap={wrap}
                    // 折行时不会横向滚，只有关闭折行才挂粘性。
                    stickyGutter={Boolean(fill) && !wrap}
                    singleGutter={singleGutter}
                    isOpen={isOpen}
                    onToggleGap={toggleGap}
                    search={findHighlight}
                  />
                ))}
              </div>
            )}
          </div>
          <SelectionBubbleLayer scopeRef={bodyRef} actions={bubbleActions}
            capture={({ range }) => ({ line: bodyRef.current ? selectedDiffEditLine(bodyRef.current, range, editLocations.lines) : undefined })} />
        </>
      )}
    </div>
  )
}
