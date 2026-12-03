/**
 * diff 正文的两种排布：统一（上下）与并排（左右）。
 *
 * 只负责画，不持有状态 —— 折叠了哪些片段、用哪种排布由 `FileDiffView` 统一管。
 * 两种排布共用同一份 `DiffRowLine`（行号 + 行内高亮已经算好），所以同一处改动
 * 切视图后长得一样。
 *
 * 两种排布都遵循折行偏好：开启时长行原位换行；关闭时允许横向滚动。
 * 并排不折行时左右各有一个贯穿所有区段的横向滚动区，纵向仍由外层统一滚动。
 */
import type { ReactNode } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { mergeTokenSegments } from '@fizz/agent-kit/shared/lib/diff-segments'
import type { DiffLineType, DiffRow, DiffRowLine } from '@fizz/agent-kit/shared/lib/diff'
import type { DiffSplitEntry, DiffSplitRow } from '@fizz/agent-kit/shared/lib/diff-split'

/** 行内改动的底色：比整行底色再深一档，叠出来正好是「这个词变了」 */
const INLINE_TONE: Record<'add' | 'del', string> = {
  add: 'rounded-[2px] bg-emerald-500/25',
  del: 'rounded-[2px] bg-red-500/25'
}

/** 整行的增删底色（左侧那道 2px 色条挂在第一格上，见 `LineView`，这样横向滚动时它也跟着停住） */
function toneOf(type: DiffLineType): string {
  if (type === 'add') return 'bg-emerald-500/10'
  if (type === 'del') return 'bg-red-500/10'
  return ''
}

function borderOf(type: DiffLineType): string {
  if (type === 'add') return 'border-emerald-500'
  if (type === 'del') return 'border-red-500'
  return 'border-transparent'
}

function signTone(type: DiffLineType): string {
  if (type === 'add') return 'text-emerald-500'
  if (type === 'del') return 'text-red-500'
  return 'text-muted-foreground'
}

function signOf(type: DiffLineType): string {
  return type === 'add' ? '+' : type === 'del' ? '−' : ' '
}

function LineText({ line }: { line: DiffRowLine }) {
  if (!line.text) return <> </>
  const segments = mergeTokenSegments(line)
  return (
    <>
      {segments.map((segment, i) =>
        segment.emphasis ? (
          // 行内改动：底色叠在语法色上（前景色来自 token，背景来自这一层）
          <span
            key={i}
            className={INLINE_TONE[line.type as 'add' | 'del']}
            style={segment.color ? { color: segment.color } : undefined}
          >
            {segment.text}
          </span>
        ) : segment.color ? (
          <span key={i} style={{ color: segment.color }}>
            {segment.text}
          </span>
        ) : (
          segment.text
        )
      )}
    </>
  )
}

/**
 * 统一视图的一行：旧行号 / 新行号 / 增删号 / 正文。
 *
 * `sticky` 打开时（面板里关掉折行、真的会出现横向滚动）三格粘在左边，代码从它们底下滑过。
 * 三格因此必须是**实色底**：粘性元素下方的正文若还透出来，读起来比不粘更糟
 * （实色由 `bg-surface-1` + 面板根上的 `data-fizz-opaque` 保证，壁纸模式下也是实的）。
 *
 * 行号列宽走 `--diff-no-w`（`FileDiffView` 按最大行号位数算出来，单位 `ch`）：写死 `w-9`
 * 时 5 位数的行号会溢出到代码上；`ch` 跟着字号走，放大字号也不会挤。
 */
function LineView({
  line,
  wrap,
  sticky
}: {
  line: DiffRowLine
  wrap: boolean
  sticky?: boolean
}) {
  return (
    <div className={cn('flex w-full', toneOf(line.type))}>
      <span
        className={cn(
          'w-[var(--diff-no-w,2.25rem)] shrink-0 select-none border-l-2 px-1 text-right tabular-nums text-muted-foreground',
          borderOf(line.type),
          sticky && 'sticky left-0 z-10 bg-surface-1'
        )}
      >
        {line.oldNo ?? ''}
      </span>
      <span
        className={cn(
          'w-[var(--diff-no-w,2.25rem)] shrink-0 select-none px-1 text-right tabular-nums text-muted-foreground',
          sticky && 'sticky left-[var(--diff-no-w,2.25rem)] z-10 bg-surface-1'
        )}
      >
        {line.newNo ?? ''}
      </span>
      <span
        className={cn(
          // 空白也占一个等宽字符；否则 sticky 底色与代码起点会在未修改行缩进去。
          'w-[calc(1ch+0.5rem)] shrink-0 select-none whitespace-pre px-1 text-center',
          signTone(line.type),
          sticky && 'sticky left-[calc(var(--diff-no-w,2.25rem)*2)] z-10 bg-surface-1'
        )}
      >
        {signOf(line.type)}
      </span>
      <span
        className={cn(
          'px-1 text-foreground',
          wrap ? 'min-w-0 flex-1 whitespace-pre-wrap break-words' : 'shrink-0 whitespace-pre'
        )}
      >
        <LineText line={line} />
      </span>
    </div>
  )
}

/** 并排视图的一栏：只显示本侧行号，另一侧是新增 / 删除就留空。 */
function SplitCell({ line, side, wrap = true }: { line?: DiffRowLine; side: 'left' | 'right'; wrap?: boolean }) {
  // 不折行时两侧独立排版，含空白侧在内的每行都占一倍行高，不能坍成零。
  if (!line) return <div className={cn('min-w-0 bg-muted/30', !wrap && 'h-lh')} />
  return (
    <div className={cn('flex min-w-0', wrap ? ['border-l-2', borderOf(line.type)] : 'h-lh', toneOf(line.type))}>
      <span className={cn(
        'shrink-0 select-none px-1 text-right tabular-nums text-muted-foreground',
        wrap
          ? 'w-[var(--diff-no-w,2.25rem)]'
          // 色条随行号一起固定；把原先行外的 2px 边框计入宽度，保持代码起点不变。
          : ['sticky left-0 z-10 bg-surface-1 w-[calc(var(--diff-no-w,2.25rem)+2px)] border-l-2', borderOf(line.type)]
      )}>
        {(side === 'left' ? line.oldNo : line.newNo) ?? ''}
      </span>
      <span className={cn(
        'w-[calc(1ch+0.5rem)] shrink-0 select-none whitespace-pre px-1 text-center',
        signTone(line.type),
        !wrap && 'sticky left-[calc(var(--diff-no-w,2.25rem)+2px)] z-10 bg-surface-1'
      )}>
        {signOf(line.type)}
      </span>
      <span className={cn('px-1 text-foreground', wrap ? 'min-w-0 flex-1 whitespace-pre-wrap break-words' : 'shrink-0 whitespace-pre')}>
        <LineText line={line} />
      </span>
    </div>
  )
}

function GapView({
  count,
  open,
  onToggle,
  children
}: {
  count: number
  open: boolean
  onToggle: () => void
  children?: ReactNode
}) {
  const t = useT()
  return (
    <div>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex w-full items-center border-l-2 border-transparent bg-muted/40 py-1 text-left text-muted-foreground hover:bg-muted/60"
      >
        {/* 同 @@ 区段标题：整行保留点击区，只把图标与文案粘在横向滚动的左边缘。 */}
        <span className="sticky left-0 inline-flex items-center gap-1 px-2">
          {open ? (
            <ChevronDown className="size-3.5 shrink-0" />
          ) : (
            <ChevronRight className="size-3.5 shrink-0" />
          )}
          {t('{count} 行未修改', { count })}
        </span>
      </button>
      {open && children}
    </div>
  )
}

export function UnifiedRows({
  rows,
  wrap,
  stickyGutter,
  isOpen,
  onToggleGap
}: {
  rows: readonly DiffRow[]
  wrap: boolean
  /** 行号栏是否粘住左边缘（会横向滚动时开；折行时开了也没效果，索性不开） */
  stickyGutter?: boolean
  isOpen: (key: string) => boolean
  onToggleGap: (key: string) => void
}) {
  return (
    <>
      {rows.map((row, i) =>
        row.kind === 'line' ? (
          <LineView key={i} line={row} wrap={wrap} sticky={stickyGutter} />
        ) : (
          <GapView
            key={row.key}
            count={row.count}
            open={isOpen(row.key)}
            onToggle={() => onToggleGap(row.key)}
          >
            {row.lines.map((line, li) => (
              <LineView key={li} line={line} wrap={wrap} sticky={stickyGutter} />
            ))}
          </GapView>
        )
      )}
    </>
  )
}

function SplitRowView({ row }: { row: DiffSplitRow }) {
  return (
    <div className="grid grid-cols-2 divide-x divide-border/60">
      <SplitCell line={row.left} side="left" />
      <SplitCell line={row.right} side="right" />
    </div>
  )
}

/** 区段标题与行号一样只在横向固定，不改变正文的纵向滚动。 */
export function DiffSectionHeader({ text }: { text: string }) {
  return (
    <div className="w-full bg-muted/40 py-0.5 text-muted-foreground">
      <span className="sticky left-0 inline-block px-2">{text}</span>
    </div>
  )
}

/** 仅供排版：标题插在片段之间，不改变 shared/lib/diff-split 的领域数据。 */
export type SplitViewEntry = DiffSplitEntry | { kind: 'header'; text: string }

export function SplitRows({
  rows,
  wrap = true,
  isOpen,
  onToggleGap
}: {
  rows: readonly SplitViewEntry[]
  wrap?: boolean
  isOpen: (key: string) => boolean
  onToggleGap: (key: string) => void
}) {
  const t = useT()
  if (!wrap) return (
    // 每侧只有一个横向滚动区，涵盖所有 hunk / gap；不是每一行各自滚动。
    // 不设高度或纵向滚动：单行等高，展开 / 收起共用 gap 状态，左右始终纵向对齐。
    <div className="grid grid-cols-2 divide-x divide-border/60">
      {(['left', 'right'] as const).map((side) => (
        <div
          key={side}
          role="group"
          aria-label={side === 'left' ? t('修改前代码') : t('修改后代码')}
          tabIndex={0}
          data-fizz-opaque=""
          className="min-w-0 overflow-x-auto no-scrollbar focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <div className="min-w-max">
            {rows.map((row, i) => row.kind === 'header' ? (
              <DiffSectionHeader key={i} text={row.text} />
            ) : row.kind === 'row' ? (
              <SplitCell key={i} line={row[side]} side={side} wrap={false} />
            ) : (
              <GapView key={row.key} count={row.count} open={isOpen(row.key)} onToggle={() => onToggleGap(row.key)}>
                {row.rows.map((line, li) => <SplitCell key={li} line={line[side]} side={side} wrap={false} />)}
              </GapView>
            ))}
          </div>
        </div>
      ))}
    </div>
  )

  return (
    <>
      {rows.map((row, i) =>
        row.kind === 'header' ? (
          <DiffSectionHeader key={i} text={row.text} />
        ) : row.kind === 'row' ? (
          <SplitRowView key={i} row={row} />
        ) : (
          <GapView
            key={row.key}
            count={row.count}
            open={isOpen(row.key)}
            onToggle={() => onToggleGap(row.key)}
          >
            {row.rows.map((line, li) => (
              <SplitRowView key={li} row={line} />
            ))}
          </GapView>
        )
      )}
    </>
  )
}
