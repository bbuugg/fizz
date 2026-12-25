/**
 * 滚动条**只在滚动时显色**的滚动容器（div）。
 *
 * 空闲时把滑块设为透明（槽位仍占着，避免一滚动内容横向缩 10px）；滚动时显色，
 * 停手一小段时间后再淡出。滚轮 / 触控 / 拖动条 / 键盘都会触发 scroll，统一由
 * 容器自己的 `onScroll` 驱动。宿主只需给布局类（如 `overflow-y-auto` / `min-h-0 flex-1`）。
 *
 * 与 `TurnStepGroup` 原先手写的那套口径一致；文件树、搜索结果等所有需要自动隐藏
 * 滚动条的列表都复用它，避免各处再抄一份 `data-scrolling` 状态机。
 */
import {
  forwardRef,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentPropsWithoutRef,
  type UIEvent
} from 'react'
import { cn } from '@fizz/agent-kit/shared/lib/utils'

/** 最后一次滚动后保持显示多久（ms） */
const SCROLL_IDLE_MS = 800

/** 可用于 pre 等不能套 div 的滚动容器；尺寸、圆角、触屏规则仍由宿主统一提供。 */
export const AUTO_HIDE_SCROLLBAR_CLASS =
  '[&::-webkit-scrollbar-thumb]:bg-transparent [&[data-scrolling=true]::-webkit-scrollbar-thumb]:bg-muted-foreground/35'

/**
 * 滚动条滑块的显隐状态机：`show()` 点亮滚动条，并在空闲 `idleMs` 后自动隐藏。
 *
 * 供 `AutoHideScrollbar`（任意滚动都显示）与 `Conversation`（只在用户手动滚动时显示）共用，
 * 避免两处各抄一份定时器逻辑。
 */
export function useAutoHideScrollbarState(idleMs = SCROLL_IDLE_MS) {
  const [scrolling, setScrolling] = useState(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timerRef.current), [])

  const show = useCallback(() => {
    setScrolling(true)
    clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => setScrolling(false), idleMs)
  }, [idleMs])

  return { scrolling, show }
}

export interface AutoHideScrollbarProps extends ComponentPropsWithoutRef<'div'> {
  /** 最后滚动后保持显示的时长（ms），缺省 800 */
  idleMs?: number
}

export const AutoHideScrollbar = forwardRef<HTMLDivElement, AutoHideScrollbarProps>(
  function AutoHideScrollbar({ className, onScroll, idleMs = SCROLL_IDLE_MS, ...rest }, ref) {
    const { scrolling, show } = useAutoHideScrollbarState(idleMs)

    const handleScroll = useCallback(
      (event: UIEvent<HTMLDivElement>) => {
        show()
        onScroll?.(event)
      },
      [show, onScroll]
    )

    return (
      <div
        ref={ref}
        {...rest}
        data-scrolling={scrolling ? 'true' : undefined}
        onScroll={handleScroll}
        className={cn(
          AUTO_HIDE_SCROLLBAR_CLASS,
          className
        )}
      />
    )
  }
)
