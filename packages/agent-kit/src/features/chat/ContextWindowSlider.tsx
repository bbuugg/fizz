import { useEffect, useId, useState } from 'react'
import { Button } from '@fizz/ui/button'
import { Slider } from '@fizz/ui/slider'
import { formatContextWindow } from '@fizz/agent-kit/shared/lib/utils'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { MIN_CONTEXT_WINDOW } from '@fizz/contracts/types'

export { MIN_CONTEXT_WINDOW }
const CONTEXT_WINDOW_STEP = 1_000

/** Convert a token count into the slider's 1k-token ticks, keeping the exact model cap reachable. */
export function contextWindowSliderPosition(value: number, maximum: number): number {
  const maxPosition = Math.ceil(maximum / CONTEXT_WINDOW_STEP)
  if (value >= maximum) return maxPosition
  return Math.max(MIN_CONTEXT_WINDOW / CONTEXT_WINDOW_STEP, Math.round(value / CONTEXT_WINDOW_STEP))
}

export function contextWindowAtSliderPosition(position: number, maximum: number): number {
  const maxPosition = Math.ceil(maximum / CONTEXT_WINDOW_STEP)
  return position >= maxPosition ? maximum : position * CONTEXT_WINDOW_STEP
}

/** Session-level context limit control, shown below reasoning effort in the model picker. */
export function ContextWindowSlider({
  maximum,
  value,
  override,
  onChange,
}: {
  maximum: number
  /** Effective session value, already capped at the selected model's maximum. */
  value: number
  override: number | null
  onChange: (value: number | null) => void
}) {
  const t = useT()
  const labelId = useId()
  const helpId = useId()
  const [previewPosition, setPreviewPosition] = useState<number | null>(null)

  useEffect(() => {
    setPreviewPosition(null)
  }, [maximum, value])

  if (maximum <= MIN_CONTEXT_WINDOW) {
    const message = maximum < MIN_CONTEXT_WINDOW
      ? t('模型上限 {max} tokens，低于最小可调窗口 {min}', {
          max: maximum.toLocaleString(),
          min: MIN_CONTEXT_WINDOW.toLocaleString(),
        })
      : t('模型上限 {max} tokens，已达到最小可调窗口', {
          max: maximum.toLocaleString(),
        })
    return (
      <p className="text-xs text-muted-foreground">
        {message}
      </p>
    )
  }

  const maxPosition = Math.ceil(maximum / CONTEXT_WINDOW_STEP)
  const currentWindow = Math.max(MIN_CONTEXT_WINDOW, Math.min(maximum, value))
  const position = previewPosition ?? contextWindowSliderPosition(currentWindow, maximum)
  const previewWindow = previewPosition === null
    ? currentWindow
    : contextWindowAtSliderPosition(previewPosition, maximum)

  const commitPosition = (next: number) => {
    const nextValue = contextWindowAtSliderPosition(next, maximum)
    onChange(nextValue >= maximum ? null : nextValue)
  }

  return (
    <div className="space-y-2 border-t border-border/60 pt-3">
      <div className="flex items-baseline justify-between gap-3">
        <span id={labelId} className="text-xs font-medium text-foreground">
          {t('本会话上下文窗口')}
        </span>
        <span className="shrink-0 text-xs tabular-nums text-foreground">
          {previewWindow.toLocaleString()} tokens
        </span>
      </div>
      <Slider
        min={MIN_CONTEXT_WINDOW / CONTEXT_WINDOW_STEP}
        max={maxPosition}
        step={1}
        value={[position]}
        onValueChange={([next]) => {
          if (next !== undefined) setPreviewPosition(next)
        }}
        onValueCommitted={([next]) => {
          if (next !== undefined) commitPosition(next)
        }}
        thumbProps={{
          'aria-labelledby': labelId,
          'aria-valuetext': `${previewWindow.toLocaleString()} tokens`,
          'aria-describedby': helpId,
        }}
      />
      <div className="flex items-start justify-between gap-2 text-[0.6875rem] text-muted-foreground">
        <p id={helpId}>
          {t('最小 {min}，模型上限 {max} tokens；运行中下一步生效，未运行时下轮生效', {
            min: formatContextWindow(MIN_CONTEXT_WINDOW),
            max: formatContextWindow(maximum),
          })}
        </p>
        {override !== null && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="-mt-1 h-7 shrink-0 px-2 text-xs"
            onClick={() => {
              setPreviewPosition(null)
              onChange(null)
            }}
          >
            {t('恢复模型上限')}
          </Button>
        )}
      </div>
    </div>
  )
}
