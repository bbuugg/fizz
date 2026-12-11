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
 * 正文支持右键菜单（复制选中内容 / 全选）：Electron 壳没有原生右键菜单，Web 端虽有
 * 但和本仓其它面板不一致 —— 统一走 `@fizz/ui/context-menu`，三端行为一样。
 *
 * 不放进工具返回值、不送回模型：那样会把整文件灌进模型上下文。
 */
import { useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Copy, TextSelect } from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { writeClipboard } from '@fizz/agent-kit/shared/lib/clipboard'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '@fizz/ui/context-menu'
import { setWordWrap, useWordWrap } from '@fizz/agent-kit/shared/lib/editor-view-prefs'
import { setDiffSingleGutter, useDiffSingleGutter } from '@fizz/agent-kit/shared/lib/diff-prefs'
import { useCodeFontZoom } from '@fizz/agent-kit/shared/lib/code-font'
import { diffGutterWidth, diffRows, diffStat, type DiffHunk } from '@fizz/agent-kit/shared/lib/diff'
import { splitDiffRows } from '@fizz/agent-kit/shared/lib/diff-split'
import { SplitRows, UnifiedRows } from '@fizz/agent-kit/features/git/DiffRows'
import { DiffToolbar, type DiffViewMode } from '@fizz/agent-kit/features/git/DiffToolbar'
import { useHighlightedHunks } from '@fizz/agent-kit/features/git/diff-highlight'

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

export function FileDiffView({
  path,
  hunks,
  deleted,
  hideHeader,
  headerStart,
  toolbar,
  wordWrap,
  rawText,
  highlightPath,
  onOpenInFiles,
  fill
}: {
  path: string
  hunks: DiffHunk[]
  /** 文件已删除、没有正文可对比（git 的删除项） */
  deleted?: boolean
  /** 调用方自己已展示路径与增删计数时（如提交详情的文件行）隐藏文件头 */
  hideHeader?: boolean
  /** 文件名左侧的操作（如工作区 diff 的刷新），避免调用方另占一行。 */
  headerStart?: ReactNode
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
  /** 在工作区文件面板打开当前文件并进入编辑模式。 */
  onOpenInFiles?: () => void
}) {
  const t = useT()
  const { adds, dels } = diffStat(hunks)
  const globalWordWrap = useWordWrap()
  const wrap = wordWrap ?? (globalWordWrap === 'on')
  /** 统一视图的行号列数（单列 / 双列），全局偏好；顶栏那颗开关也能改 */
  const singleGutter = useDiffSingleGutter()
  const [viewMode, setViewMode] = useState<DiffViewMode>('unified')
  /** 折叠状态按 gap key 记：diff 刷新后 key 不变就保持展开，不会每轮把用户折回去 */
  const [openGaps, setOpenGaps] = useState<readonly string[]>([])
  // Ctrl/Cmd + 滚轮调字号（只给标签页里的 diff；普通滚轮照常滚动）
  const { fontSize, containerRef } = useCodeFontZoom(Boolean(fill))
  // 语法高亮只给面板（`toolbar` + 真实文件路径）；消息流工具卡不上色
  const highlighted = useHighlightedHunks(
    hunks,
    highlightPath,
    Boolean(toolbar && highlightPath)
  )
  const unified = useMemo(() => diffRows(highlighted), [highlighted])
  const split = useMemo(() => splitDiffRows(highlighted), [highlighted])
  // 并排不折行时，两侧的滚动区必须跨越所有 hunk，不能每个片段 / 每行各滚各的。
  const splitEntries = useMemo(() => split.flat(), [split])

  // 行号列宽：按最大行号位数算（`ch` 随字号变，5 位数的行号也不会压到代码上）
  const noWidth = useMemo(() => diffGutterWidth(hunks), [hunks])

  /**
   * 右键菜单的「复制选中内容」必须在**打开菜单那一刻**把文本抓下来：
   * 菜单项拿焦点后浏览器会把选区收掉，点下去再读 `getSelection()` 已经是空的。
   * 只认落在正文里的选区 —— 别处（聊天消息 / 文件树）选中的内容不能在这里被复制走。
   */
  const bodyRef = useRef<HTMLDivElement | null>(null)
  const [selectionText, setSelectionText] = useState('')
  const captureSelection = (): void => {
    const body = bodyRef.current
    const selection = window.getSelection()
    if (!body || !selection || selection.isCollapsed || selection.rangeCount === 0) {
      setSelectionText('')
      return
    }
    const inside = body.contains(selection.anchorNode) && body.contains(selection.focusNode)
    setSelectionText(inside ? selection.toString() : '')
  }
  const copySelection = (): void => {
    if (!selectionText) return
    void writeClipboard(selectionText).then(() => toast.success(t('已复制')))
  }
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

  const gapKeys = useMemo(() => {
    const keys: string[] = []
    for (const hunk of viewMode === 'unified' ? unified : split) {
      for (const row of hunk) if (row.kind === 'gap') keys.push(row.key)
    }
    return keys
  }, [unified, split, viewMode])
  const allExpanded = gapKeys.length > 0 && gapKeys.every((key) => openGaps.includes(key))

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
      className={cn(
        'overflow-hidden font-mono text-xs',
        fill && 'flex h-full min-h-0 flex-col'
      )}
    >
      {/* 文件头：路径 + 增删计数（+ 面板里的快捷工具条）。`fill` 下固定，不跟正文滚动 */}
      {!hideHeader && (
        <div className="flex shrink-0 items-center gap-2 px-2 py-1 text-muted-foreground">
          {headerStart}
          <span className="min-w-0 flex-1 truncate" title={path}>
            {path}
          </span>
          <DiffStat adds={adds} dels={dels} />
          {toolbar && (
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
              onOpenInFiles={onOpenInFiles}
            />
          )}
        </div>
      )}

      {deleted ? (
        <div className="px-2 py-1.5 text-muted-foreground">
          {t('文件已删除（没有原文可对比）')}
        </div>
      ) : hunks.length === 0 ? (
        <div className="px-2 py-1.5 text-muted-foreground">
          {t('没有可展示的文本差异（二进制文件，或只有权限 / 模式变化）')}
        </div>
      ) : (
        // 滚动分两层：外层只管纵向（`fill` 时吃满剩余高度，滚动条照常显示，顶栏因此留在视野里），
        // 统一视图内层只管横向；并排不折行由 SplitRows 的左右两栏各自横向滚。
        // 横向滚动条隐藏，不占高度，也不会造成左右行高错位。
        <ContextMenu>
          <ContextMenuTrigger asChild>
            <div
              ref={bodyRef}
              onContextMenuCapture={captureSelection}
              // 代码正文必须能拖选：`ContextMenuTrigger` 自带 `touch-menu-trigger`，触屏媒体
              // 查询会禁掉选择（见 `packages/ui/src/touch-menu.css`），这里显式留出口。
              data-allow-select=""
              // 行号栏是粘性的，底色必须实色（壁纸模式下 `--surface-1` 是半透明的）：
              // 这个属性把它换回不透明主题色，见 `useColorTheme` 里 `[data-fizz-opaque]` 那段
              data-fizz-opaque={fill ? '' : undefined}
              className={fill ? 'min-h-0 flex-1 overflow-y-auto' : undefined}
              // 字号只在正文上生效：文件头（路径 / 计数 / 图标）是 chrome，跟着放大只会挤掉路径
              // `--diff-no-w`：行号列宽（按最大行号位数算，见上面 `noWidth`），`DiffRows` 里读它
              style={
                {
                  '--diff-no-w': noWidth,
                  ...(fill ? { fontSize: `${fontSize}px` } : null)
                } as CSSProperties
              }
            >
              {viewMode === 'split' ? (
                <SplitRows rows={splitEntries} wrap={wrap} isOpen={isOpen} onToggleGap={toggleGap} />
              ) : (
                <div className="overflow-x-auto no-scrollbar">
                  <div className={wrap ? 'w-full' : 'min-w-max'}>
                    {hunks.map((hunk, hi) => (
                      <UnifiedRows
                        key={hi}
                        rows={unified[hi] ?? []}
                        wrap={wrap}
                        // 折行时不会横向滚，只有关闭折行才挂粘性。
                        stickyGutter={Boolean(fill) && !wrap}
                        singleGutter={singleGutter}
                        isOpen={isOpen}
                        onToggleGap={toggleGap}
                      />
                    ))}
                  </div>
                </div>
              )}
            </div>
          </ContextMenuTrigger>
          <ContextMenuContent className="w-44">
            {/* 没有选区时「复制」点了也没内容，直接置灰 */}
            <ContextMenuItem disabled={!selectionText} onClick={copySelection}>
              <Copy className="size-3.5" />
              {t('复制')}
            </ContextMenuItem>
            <ContextMenuSeparator />
            <ContextMenuItem onClick={selectAll}>
              <TextSelect className="size-3.5" />
              {t('全选')}
            </ContextMenuItem>
          </ContextMenuContent>
        </ContextMenu>
      )}
    </div>
  )
}
