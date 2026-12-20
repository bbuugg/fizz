/** 截图专用轮播导航：拖动只发生在缩略图条，主图始终留给标注 / 对比。 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useReducedMotion } from 'motion/react'
import { Check, ChevronLeft, ChevronRight } from 'lucide-react'
import { Button } from '@fizz/ui/button'
import { Carousel, CarouselContent, CarouselItem, type CarouselApi } from '@fizz/ui/carousel'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { IconAction } from './BrowserToolbar'
import { galleryIndex, stepGalleryIndex } from './browser-gallery-state'

export function BrowserScreenshotNav({ shots, index, title, onChange }: {
  shots: string[]
  index: number
  title: string
  onChange: (index: number) => void
}) {
  const tr = useT()
  const reducedMotion = useReducedMotion()
  const [api, setApi] = useState<CarouselApi>()
  const [settledIndex, setSettledIndex] = useState<number | null>(null)
  const current = useRef({ index, onChange })
  current.current = { index, onChange }
  const opts = useMemo(() => ({
    align: 'center' as const,
    containScroll: false as const,
    loop: shots.length > 2,
    duration: reducedMotion ? 0 : 25,
  }), [shots.length, reducedMotion])

  useEffect(() => {
    if (!api) return
    const select = () => current.current.onChange(api.selectedScrollSnap())
    const settle = () => setSettledIndex(api.selectedScrollSnap())
    const restore = () => api.scrollTo(current.current.index, true)
    api.on('select', select)
    api.on('settle', settle)
    api.on('reInit', restore)
    restore()
    return () => {
      api.off('select', select)
      api.off('settle', settle)
      api.off('reInit', restore)
    }
  }, [api])
  useEffect(() => {
    // 拖动已经选中了目标时不重新 scrollTo，避免中途打断轮播动画。
    if (api && api.selectedScrollSnap() !== index) api.scrollTo(index, !!reducedMotion)
  }, [api, index, reducedMotion])

  return (
    <Carousel
      opts={opts}
      setApi={setApi}
      aria-label={tr('{title}导航', { title })}
      // 控件保留原生键盘行为；画布和文字输入不在这个轮播里。
      onKeyDownCapture={undefined}
      className="min-w-0 shrink-0 rounded-lg border bg-muted/30 p-1.5"
    >
      <div className="mb-1 flex items-center gap-1">
        <span className="min-w-0 flex-1 truncate px-1 text-muted-foreground">{title}</span>
        <IconAction title={tr('上一张截图')} variant="bare" disabled={shots.length < 2}
          onClick={() => onChange(stepGalleryIndex(index, -1, shots.length))}>
          <ChevronLeft />
        </IconAction>
        <span aria-hidden="true" className="min-w-10 text-center tabular-nums text-muted-foreground">
          {index + 1} / {shots.length}
        </span>
        <IconAction title={tr('下一张截图')} variant="bare" disabled={shots.length < 2}
          onClick={() => onChange(stepGalleryIndex(index, 1, shots.length))}>
          <ChevronRight />
        </IconAction>
      </div>
      <span role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {settledIndex !== null && `${title} · ${tr('第 {current} 张，共 {total} 张', {
          current: galleryIndex(settledIndex, shots.length) + 1, total: shots.length,
        })}`}
      </span>
      {shots.length > 1 && <CarouselContent className="ml-0 touch-pan-y">
        {shots.map((shot, i) => (
          <CarouselItem key={i} className="basis-24 pl-1 pr-1" aria-label={tr('第 {current} 张，共 {total} 张', { current: i + 1, total: shots.length })}>
            <Button
              type="button"
              variant="bare"
              aria-label={tr('截图 #{number}', { number: shots.length - i })}
              aria-current={i === index ? 'true' : undefined}
              className={cn('relative h-14 w-full overflow-hidden rounded-md border-2 p-0',
                i === index ? 'border-primary' : 'border-transparent')}
              onClick={() => onChange(i)}
            >
              <img src={shot} alt="" draggable={false} loading="lazy" className="pointer-events-none size-full select-none object-cover object-top" />
              <span className="absolute bottom-0 left-0 rounded-tr bg-background/95 px-1 text-xs text-foreground">#{shots.length - i}</span>
              {i === index && <span className="absolute right-0 top-0 rounded-bl bg-primary p-0.5 text-primary-foreground"><Check className="size-3" /></span>}
            </Button>
          </CarouselItem>
        ))}
      </CarouselContent>}
    </Carousel>
  )
}
