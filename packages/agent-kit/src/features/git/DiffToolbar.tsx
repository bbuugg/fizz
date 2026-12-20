/**
 * diff 顶栏右侧那一排快捷控件：展开/收起全部未修改行、统一/并排、折行、复制 diff。
 *
 * 从 `FileDiffView` 抽出来，一是那个文件里全是排版与滚动逻辑、再塞 80 行按钮就没法读了，
 * 二是这些按钮只吃「视图状态 + 两个回调」，与 diff 数据无关 —— 独立成件后改按钮不会碰到
 * 行渲染。
 *
 * 复制按钮自己管「刚复制过」的 1.5s 反馈：状态纯 UI，没必要让调用方知道。
 */
import { useState } from 'react'
import { Check, ChevronsDownUp, ChevronsUpDown, Columns2, Copy, FilePenLine, Hash, Rows3, WrapText } from 'lucide-react'
import { Button } from '@fizz/ui/button'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { IconTip } from '@fizz/agent-kit/shared/components/IconTip'
import { SegmentedToggle } from '@fizz/agent-kit/shared/components/SegmentedToggle'
import { writeClipboard } from '@fizz/agent-kit/shared/lib/clipboard'

/** 两种排布：上下（unified）与左右（split） */
export type DiffViewMode = 'unified' | 'split'

export interface DiffToolbarProps {
  viewMode: DiffViewMode
  onViewModeChange: (mode: DiffViewMode) => void
  /** 折行开关（全局偏好，调用方读写） */
  wrap: boolean
  onToggleWrap: () => void
  /** 统一视图只显示一列行号（全局偏好，调用方读写） */
  singleGutter: boolean
  onToggleSingleGutter: () => void
  /** 折叠块数量：0 时「展开/收起全部」点了也没反应，干脆不渲染 */
  gapCount: number
  allExpanded: boolean
  onToggleAll: () => void
  /** diff 原文；没有就不显示「复制 diff」 */
  rawText?: string
  /** 在工作区文件面板打开该文件并进入编辑模式。 */
  onOpenInFiles?: () => void
}

export function DiffToolbar({
  viewMode,
  onViewModeChange,
  wrap,
  onToggleWrap,
  singleGutter,
  onToggleSingleGutter,
  gapCount,
  allExpanded,
  onToggleAll,
  rawText,
  onOpenInFiles
}: DiffToolbarProps) {
  const t = useT()
  const [copied, setCopied] = useState(false)

  const copyDiff = (): void => {
    if (!rawText) return
    void writeClipboard(rawText).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    })
  }

  return (
    <div className="flex shrink-0 items-center gap-0.5">
      {rawText && (
        <IconTip label={copied ? t('已复制') : t('复制 diff')}>
          <Button
            size="icon-sm"
            variant="ghost"
            className="size-7! text-muted-foreground"
            aria-label={copied ? t('已复制') : t('复制 diff')}
            onClick={copyDiff}
          >
            {copied ? <Check /> : <Copy />}
          </Button>
        </IconTip>
      )}
      {/* 并排视图每侧本来就只有一列行号，这颗开关只在统一视图有意义 */}
      {viewMode === 'unified' && (
        <IconTip label={singleGutter ? t('切换为双列行号') : t('切换为单列行号')}>
          <Button
            size="icon-sm"
            variant="ghost"
            className={cn(
              'size-7!',
              singleGutter ? 'text-foreground' : 'text-muted-foreground'
            )}
            aria-label={singleGutter ? t('切换为双列行号') : t('切换为单列行号')}
            aria-pressed={singleGutter}
            onClick={onToggleSingleGutter}
          >
            <Hash />
          </Button>
        </IconTip>
      )}
      {gapCount > 0 && (
        <IconTip label={allExpanded ? t('收起全部未修改行') : t('展开全部未修改行')}>
          <Button
            size="icon-sm"
            variant="ghost"
            className="size-7! text-muted-foreground"
            aria-label={allExpanded ? t('收起全部未修改行') : t('展开全部未修改行')}
            onClick={onToggleAll}
          >
            {allExpanded ? (
              <ChevronsDownUp />
            ) : (
              <ChevronsUpDown />
            )}
          </Button>
        </IconTip>
      )}
      <SegmentedToggle
        value={viewMode}
        onChange={onViewModeChange}
        options={[
          {
            value: 'unified',
            label: t('统一视图'),
            icon: <Rows3 className="size-4" />
          },
          {
            value: 'split',
            label: t('并排视图'),
            icon: <Columns2 className="size-4" />
          }
        ]}
      />
      <IconTip label={wrap ? t('关闭自动折行') : t('自动折行')}>
        <Button
          size="icon-sm"
          variant="ghost"
          className={cn('size-7!', wrap ? 'text-foreground' : 'text-muted-foreground')}
          aria-label={wrap ? t('关闭自动折行') : t('自动折行')}
          aria-pressed={wrap}
          onClick={onToggleWrap}
        >
          <WrapText />
        </Button>
      </IconTip>
      {onOpenInFiles && (
        <IconTip label={t('在文件面板中打开并编辑')}>
          <Button
            size="icon-sm"
            variant="ghost"
            className="size-7! text-muted-foreground"
            aria-label={t('在文件面板中打开并编辑')}
            onClick={onOpenInFiles}
          >
            <FilePenLine />
          </Button>
        </IconTip>
      )}
    </div>
  )
}
