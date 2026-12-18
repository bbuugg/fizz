import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react'
import { toast } from 'sonner'
import { Button } from '@fizz/ui/button'
import { Input } from '@fizz/ui/input'
import { Slider } from '@fizz/ui/slider'
import {
  ArrowUpRight,
  Blend,
  Columns2,
  Copy,
  CopyPlus,
  Crop,
  Download,
  MessageSquarePlus,
  Pencil,
  PencilLine,
  Square,
  SquareSplitHorizontal,
  Trash2,
  Type,
  Undo2,
  X
} from 'lucide-react'
import { IconTip } from '@fizz/agent-kit/shared/components/IconTip'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { IconAction } from './BrowserToolbar'
import { boxBetween, dataFile, mapPoint, saveBlob, type Point } from './browser-utils'
import { BrowserScreenshotNav } from './BrowserScreenshotNav'
import { galleryComparisonIndex, galleryIndex } from './browser-gallery-state'

type Mark = { tool: string; points: Point[]; label: string }
const EMPTY_MARKS: Mark[] = []
function draw(ctx: CanvasRenderingContext2D, { tool, points, label }: Mark) {
  const a = points[0],
    b = points.at(-1)!
  ctx.strokeStyle = ctx.fillStyle = '#ef4444'
  ctx.lineWidth = 3
  ctx.beginPath()
  if (tool === '矩形') ctx.rect(a.x, a.y, b.x - a.x, b.y - a.y)
  if (tool === '文字') {
    ctx.font = 'bold 22px sans-serif'
    ctx.fillText(label, a.x, a.y)
  }
  if (tool === '画笔') points.forEach((p) => ctx.lineTo(p.x, p.y))
  if (tool === '箭头') {
    ctx.moveTo(a.x, a.y)
    ctx.lineTo(b.x, b.y)
    const angle = Math.atan2(b.y - a.y, b.x - a.x)
    for (const delta of [-0.5, 0.5]) {
      ctx.moveTo(b.x, b.y)
      ctx.lineTo(b.x - 16 * Math.cos(angle + delta), b.y - 16 * Math.sin(angle + delta))
    }
  }
  if (tool === '裁剪') {
    ctx.setLineDash([6, 4])
    ctx.fillStyle = 'rgba(239, 68, 68, 0.1)'
    ctx.fillRect(a.x, a.y, b.x - a.x, b.y - a.y)
    ctx.rect(a.x, a.y, b.x - a.x, b.y - a.y)
  }
  ctx.stroke()
  if (tool === '裁剪') {
    ctx.setLineDash([])
    ctx.fillStyle = '#ef4444'
    ctx.font = 'bold 16px sans-serif'
    ctx.fillText(
      `${Math.abs(Math.round(b.x - a.x))} × ${Math.abs(Math.round(b.y - a.y))}`,
      Math.min(a.x, b.x) + 4,
      Math.min(a.y, b.y) + 18
    )
  }
}

export function BrowserGallery({
  shots,
  add,
  remove,
  attach,
  onClose
}: {
  shots: string[]
  add: (data: string) => void
  remove: (index: number) => void
  attach: (data: string) => void
  onClose: () => void
}) {
  const tr = useT()
  const canvas = useRef<HTMLCanvasElement>(null)
  const [index, setIndex] = useState(0)
  const [before, setBefore] = useState(1)
  const [mode, setMode] = useState('标注')
  const [tool, setTool] = useState('矩形')
  const [label, setLabel] = useState('')
  const [split, setSplit] = useState(50)
  const draft = useRef<Mark | null>(null)
  const selectedIndex = galleryIndex(index, shots.length)
  const comparisonIndex = galleryComparisonIndex(selectedIndex, before, shots.length)
  const source = shots[selectedIndex]
  const base = shots[comparisonIndex]
  // 导航时保留各张截图的标注，不能每切一张就把未保存的笔迹抹掉。
  const [marksBySource, setMarksBySource] = useState(() => new Map<string, Mark[]>())
  const marks = marksBySource.get(source) ?? EMPTY_MARKS
  const setMarks = (update: (old: Mark[]) => Mark[]) => setMarksBySource((old) => {
    const next = new Map(old)
    next.set(source, update(old.get(source) ?? EMPTY_MARKS))
    return next
  })
  useEffect(() => {
    setMarksBySource((old) => {
      const available = new Set(shots)
      if ([...old.keys()].every((key) => available.has(key))) return old
      return new Map([...old].filter(([key]) => available.has(key)))
    })
  }, [shots])
  const [loadedSource, setLoadedSource] = useState<{ source: string; image: HTMLImageElement }>()
  const loaded = loadedSource?.source === source ? loadedSource.image : undefined
  useEffect(() => {
    draft.current = null
    setLoadedSource(undefined)
    const el = canvas.current
    el?.getContext('2d')?.clearRect(0, 0, el.width, el.height)
    const image = new Image()
    image.onload = () => setLoadedSource({ source, image })
    image.src = source
    return () => {
      image.onload = null
    }
  }, [source])
  const paint = useCallback((extra?: Mark) => {
    const el = canvas.current
    if (!loaded || !el) return
    el.width = loaded.naturalWidth
    el.height = loaded.naturalHeight
    const ctx = el.getContext('2d')!
    ctx.drawImage(loaded, 0, 0)
    marks.forEach((mark) => draw(ctx, mark))
    if (extra) draw(ctx, extra)
  }, [loaded, marks])
  useEffect(() => {
    paint()
  }, [paint, mode])
  function drag(e: PointerEvent<HTMLCanvasElement>) {
    if (!loaded) return
    const el = e.currentTarget
    const point = mapPoint(el.getBoundingClientRect(), { x: e.clientX, y: e.clientY }, el)
    if (e.type === 'pointerdown') {
      el.setPointerCapture(e.pointerId)
      draft.current = { tool, points: [point], label }
    }
    const mark = draft.current
    if (!mark) return
    if (mark.tool !== '画笔') mark.points.length = 1
    mark.points.push(point)
    paint(mark)
    if (e.type !== 'pointerup') return
    draft.current = null
    if (tool === '裁剪') {
      const r = boxBetween(mark.points[0], point)
      if (r.width < 2 || r.height < 2) return
      const crop = document.createElement('canvas')
      crop.width = r.width
      crop.height = r.height
      crop.getContext('2d')!.drawImage(el, -r.x, -r.y)
      add(crop.toDataURL())
      setIndex(0)
    } else setMarks((old) => [...old, mark])
  }
  const comparison = useRef<HTMLImageElement>(null)
  const output = () => {
    if (mode === '标注' && canvas.current && loaded) return canvas.current.toDataURL('image/png')
    const original = comparison.current
    if (!original?.naturalWidth || !loaded) return source
    const image = document.createElement('canvas')
    const paired = mode === '左右对比'
    const width = loaded.naturalWidth
    const height = loaded.naturalHeight
    image.width = paired ? width * 2 : width
    image.height = height
    const ctx = image.getContext('2d')!
    ctx.drawImage(original, 0, 0, width, height)
    if (mode === '差异高亮') ctx.globalCompositeOperation = 'difference'
    if (mode === '滑块对比') {
      ctx.rect((width * split) / 100, 0, width, height)
      ctx.clip()
    }
    ctx.drawImage(loaded, paired ? width : 0, 0)
    return image.toDataURL('image/png')
  }
  const file = () => dataFile(output(), `browser-${Date.now()}.png`)
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-auto p-2 text-xs">
      <div className="flex flex-wrap items-center gap-1">
        {([
          ['标注', PencilLine],
          ['左右对比', Columns2],
          ['滑块对比', SquareSplitHorizontal],
          ['差异高亮', Blend]
        ] as const).map(([m, Icon]) => (
          <IconAction
            key={m}
            title={tr(m)}
            variant="bare"
            pressed={mode === m}
            disabled={shots.length < 2 && m !== '标注'}
            onClick={() => setMode(m)}
          >
            <Icon />
          </IconAction>
        ))}
        <div className="ml-auto flex items-center gap-1">
          <IconTip label={tr('添加到对话')} side="bottom">
            <Button size="icon-sm" variant="bare" aria-label={tr('添加到对话')} onClick={() => attach(output())}>
              <MessageSquarePlus />
            </Button>
          </IconTip>
          <IconTip label={tr('下载')} side="bottom">
            <Button
              size="icon-sm"
              variant="bare"
              aria-label={tr('下载')}
              onClick={() => {
                const snapshot = file()
                saveBlob(snapshot, snapshot.name)
              }}
            >
              <Download />
            </Button>
          </IconTip>
          <IconTip label={tr('复制')} side="bottom">
            <Button
              size="icon-sm"
              variant="bare"
              aria-label={tr('复制')}
              onClick={async () => {
                try {
                  await navigator.clipboard.write([new ClipboardItem({ 'image/png': file() })])
                  toast.success(tr('已复制'))
                } catch {
                  toast.error(tr('复制失败'))
                }
              }}
            >
              <Copy />
            </Button>
          </IconTip>
          {mode === '标注' && (
            <IconTip label={tr('保存副本')} side="bottom">
              <Button size="icon-sm" variant="bare" aria-label={tr('保存副本')} onClick={() => { add(output()); setIndex(0) }}>
                <CopyPlus />
              </Button>
            </IconTip>
          )}
          <IconTip label={tr('删除')} side="bottom">
            <Button
              size="icon-sm"
              variant="bare"
              aria-label={tr('删除')}
              className="text-muted-foreground hover:text-destructive"
              onClick={() => {
                remove(selectedIndex)
                setIndex(galleryIndex(selectedIndex, shots.length - 1))
                setBefore(1)
                setMode('标注')
              }}
            >
              <Trash2 />
            </Button>
          </IconTip>
          <IconTip label={tr('关闭')} side="bottom">
            <Button size="icon-sm" variant="bare" aria-label={tr('关闭')} onClick={onClose}>
              <X />
            </Button>
          </IconTip>
        </div>
      </div>
      <BrowserScreenshotNav shots={shots} index={selectedIndex} title={tr('截图')} onChange={setIndex} />
      {mode !== '标注' && (
        <BrowserScreenshotNav shots={shots} index={comparisonIndex} title={tr('对比')} onChange={(next) => {
          // 对比源不能是当前图；选中当前图时交换两侧，始终保持两张不同的截图。
          if (next === selectedIndex) setIndex(comparisonIndex)
          setBefore(next)
        }} />
      )}
      {mode === '标注' ? (
        <>
          <div className="flex flex-wrap items-center gap-1">
            {([
              ['矩形', Square],
              ['箭头', ArrowUpRight],
              ['画笔', Pencil],
              ['文字', Type],
              ['裁剪', Crop]
            ] as const).map(([name, Icon]) => (
              <IconAction key={name} title={tr(name)} variant="bare" pressed={tool === name} onClick={() => setTool(name)}>
                <Icon />
              </IconAction>
            ))}
            {tool === '文字' && (
              <Input
                variant="muted"
                aria-label={tr('标注文字')}
                className="h-7 w-28 text-xs"
                placeholder={tr('标注文字')}
                value={label}
                onChange={(e) => setLabel(e.target.value)}
              />
            )}
            <IconAction
              title={tr('撤销')}
              variant="bare"
              disabled={!marks.length}
              onClick={() => setMarks((old) => old.slice(0, -1))}
            >
              <Undo2 />
            </IconAction>
          </div>
          <div className="min-h-0 flex-1 overflow-auto">
            <canvas
              ref={canvas}
              aria-busy={!loaded || undefined}
              className="w-full cursor-crosshair touch-none rounded-lg border"
              onPointerDown={drag}
              onPointerMove={drag}
              onPointerUp={drag}
              onPointerCancel={() => {
                draft.current = null
                paint()
              }}
            />
          </div>
        </>
      ) : (
        <div className="min-h-0 flex-1 overflow-auto">
          {mode === '滑块对比' && (
            <Slider
              className="my-3"
              thumbProps={{ 'aria-label': tr(mode) }}
              value={[split]}
              onValueChange={([value]) => setSplit(value)}
            />
          )}
          <div className="relative flex items-start isolate">
            <img
              ref={comparison}
              className={mode === '左右对比' ? 'w-1/2' : 'w-full'}
              src={base}
              alt={tr('修改前')}
            />
            <img
              className={mode === '左右对比' ? 'w-1/2' : 'absolute inset-0 size-full'}
              style={{
                mixBlendMode: mode === '差异高亮' ? 'difference' : undefined,
                clipPath: mode === '滑块对比' ? `inset(0 0 0 ${split}%)` : undefined
              }}
              src={source}
              alt={tr('修改后')}
            />
          </div>
        </div>
      )}
    </div>
  )
}
