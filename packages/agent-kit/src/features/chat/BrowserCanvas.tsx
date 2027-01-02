import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { MousePointer2 } from 'lucide-react'
import { toast } from 'sonner'
import type { BrowserBox, BrowserElement, BrowserFrame, BrowserInputEvent, BrowserLog, BrowserSessionState } from '@fizz/workspace/browser-types'
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from '@fizz/ui/context-menu'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { writeClipboard } from '@fizz/agent-kit/shared/lib/clipboard'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { addressTarget, boxBetween, mapPoint, type Point } from './browser-utils'
import type { RequestBrowser } from './use-browser-session'

export type CanvasMode = 'inspect' | 'crop' | 'color' | 'browse'

export function cropImage(image: HTMLImageElement, rect: BrowserBox, frame: BrowserFrame) {
  const canvas = document.createElement('canvas')
  const x = Math.max(0, rect.x),
    y = Math.max(0, rect.y)
  canvas.width = Math.max(1, Math.min(frame.width, rect.x + rect.width) - x)
  canvas.height = Math.max(1, Math.min(frame.height, rect.y + rect.height) - y)
  const sx = image.naturalWidth / frame.width,
    sy = image.naturalHeight / frame.height
  canvas
    .getContext('2d')!
    .drawImage(
      image,
      x * sx,
      y * sy,
      canvas.width * sx,
      canvas.height * sy,
      0,
      0,
      canvas.width,
      canvas.height
    )
  return canvas
}

function modifiers(e: KeyboardEvent | PointerEvent) {
  return Number(e.altKey) + Number(e.ctrlKey) * 2 + Number(e.metaKey) * 4 + Number(e.shiftKey) * 8
}

export function BrowserCanvas({
  state,
  frame,
  mode,
  zoom,
  input,
  request,
  select,
  capture,
  cancel,
  agent,
  copy,
  paste,
  quote
}: {
  state: BrowserSessionState
  frame: BrowserFrame
  mode: CanvasMode
  zoom: number
  agent?: BrowserLog
  input: (event: BrowserInputEvent) => void
  request: RequestBrowser
  select: (element: BrowserElement, image: string) => void
  capture: (data: string) => void
  cancel: () => void
  copy: () => void
  paste: () => void
  quote: () => void
}) {
  const tr = useT()
  const container = useRef<HTMLDivElement>(null)
  const image = useRef<HTMLImageElement>(null)
  const keyboard = useRef<HTMLTextAreaElement>(null)
  const loupe = useRef<HTMLCanvasElement>(null)
  const loupeWrap = useRef<HTMLDivElement>(null)
  const loupeLabel = useRef<HTMLSpanElement>(null)
  const colorChip = useRef<HTMLSpanElement>(null)
  const sampler = useRef<HTMLCanvasElement>(null)
  const [fit, setFit] = useState(1)
  const [highlight, setHighlight] = useState<BrowserBox>()
  const [context, setContext] = useState<BrowserElement>()
  const origin = useRef<Point | null>(null)
  const hover = useRef(0)
  const lastClick = useRef(0)
  const composing = useRef(false)
  const readOnly = state.control === 'observe'
  const scale = zoom || fit
  const { width, height } = frame
  useEffect(() => {
    const el = container.current!
    const observer = new ResizeObserver(([{ contentRect: rect }]) => {
      if (rect.width && rect.height) setFit(Math.min(rect.width / width, rect.height / height))
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [width, height])
  useEffect(() => {
    setHighlight(undefined)
    origin.current = null
    hover.current++
  }, [mode, state.url])
  useEffect(() => {
    const el = image.current!
    const wheel = (e: WheelEvent) => {
      if (readOnly || mode !== 'browse' || e.ctrlKey || e.altKey) return
      e.preventDefault()
      const point = mapPoint(el.getBoundingClientRect(), { x: e.clientX, y: e.clientY }, { width, height })
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? height : 1
      input({ kind: 'wheel', ...point, deltaX: e.deltaX * unit, deltaY: e.deltaY * unit })
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [input, width, height, mode, readOnly])

  function commit(text: string) {
    if (text && !readOnly) input({ kind: 'text', text })
    if (keyboard.current) keyboard.current.value = ''
  }
  function key(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Escape' || (e.key === 'Tab' && e.shiftKey)) return
    if (readOnly || composing.current || e.nativeEvent.isComposing || e.keyCode === 229) return
    const mod = e.ctrlKey || e.metaKey
    if (mod && ['v', 'c', 'f', 't', 'l'].includes(e.key.toLowerCase())) {
      if (e.key.toLowerCase() === 'c') {
        e.preventDefault()
        if (e.type === 'keydown') copy()
      }
      return
    }
    if (e.type === 'keydown') e.preventDefault()
    input({
      kind: 'key',
      type: e.type === 'keydown' ? 'keyDown' : 'keyUp',
      key: e.key,
      code: e.code,
      modifiers: modifiers(e),
      windowsVirtualKeyCode: e.keyCode,
      text:
        !mod && !e.altKey && e.type === 'keydown'
          ? e.key === 'Enter'
            ? '\r'
            : e.key.length === 1
              ? e.key
              : undefined
          : undefined
    })
  }
  function point(e: { clientX: number; clientY: number }) {
    return mapPoint(image.current!.getBoundingClientRect(), { x: e.clientX, y: e.clientY }, frame)
  }
  function showColorLoupe(e: PointerEvent<HTMLImageElement>) {
    const img = image.current
    const canvas = loupe.current
    const wrap = loupeWrap.current
    if (!img?.naturalWidth || !canvas || !wrap) return
    const p = point(e)
    const sx = img.naturalWidth / frame.width
    const sy = img.naturalHeight / frame.height
    const cells = 13
    const size = canvas.width
    const srcW = cells * sx
    const srcH = cells * sy
    const ctx = canvas.getContext('2d')!
    ctx.imageSmoothingEnabled = false
    ctx.clearRect(0, 0, size, size)
    ctx.drawImage(
      img,
      p.x * sx - srcW / 2,
      p.y * sy - srcH / 2,
      srcW,
      srcH,
      0,
      0,
      size,
      size
    )
    const step = size / cells
    ctx.strokeStyle = 'rgba(255,255,255,0.22)'
    ctx.lineWidth = 1
    ctx.beginPath()
    for (let i = 1; i < cells; i++) {
      const pos = Math.round(i * step) + 0.5
      ctx.moveTo(pos, 0)
      ctx.lineTo(pos, size)
      ctx.moveTo(0, pos)
      ctx.lineTo(size, pos)
    }
    ctx.stroke()
    const sample = sampler.current ?? (sampler.current = document.createElement('canvas'))
    sample.width = 1
    sample.height = 1
    const sctx = sample.getContext('2d', { willReadFrequently: true })!
    sctx.clearRect(0, 0, 1, 1)
    sctx.drawImage(img, p.x * sx, p.y * sy, sx, sy, 0, 0, 1, 1)
    const data = sctx.getImageData(0, 0, 1, 1).data
    const hex = '#' + Array.from(data.slice(0, 3), (n) => n.toString(16).padStart(2, '0')).join('')
    const gap = 16
    let left = e.clientX + gap
    let top = e.clientY + gap
    if (left + size > window.innerWidth) left = e.clientX - gap - size
    if (top + size + 28 > window.innerHeight) top = e.clientY - gap - size - 28
    wrap.style.transform = `translate3d(${Math.max(8, left)}px, ${Math.max(8, top)}px, 0)`
    wrap.classList.remove('invisible')
    if (loupeLabel.current) loupeLabel.current.textContent = hex
    if (colorChip.current) colorChip.current.style.backgroundColor = hex
  }
  function hideColorLoupe() {
    loupeWrap.current?.classList.add('invisible')
  }
  function choose(el?: BrowserElement) {
    if (el && image.current) select(el, cropImage(image.current, el, frame).toDataURL())
  }
  function pointer(e: PointerEvent<HTMLImageElement>) {
    if (!e.isPrimary || e.button === 2) return
    const p = point(e)
    const down = e.type === 'pointerdown',
      move = e.type === 'pointermove'
    if (down) {
      e.currentTarget.setPointerCapture(e.pointerId)
      if (mode === 'browse' && !readOnly) {
        e.preventDefault()
        keyboard.current?.focus({ preventScroll: true })
      }
      origin.current = p
    }
    if (mode === 'inspect') {
      if (down) return
      if (move && performance.now() - lastClick.current < 75) return
      lastClick.current = performance.now()
      const seq = ++hover.current
      void request({ op: 'inspect', ...p }).then(({ element }) => {
        if (move) {
          if (seq === hover.current) setHighlight(element)
        } else choose(element)
      })
      return
    }
    if (mode === 'crop' && origin.current) {
      const rect = boxBetween(origin.current, p)
      setHighlight(rect)
      if (!move && !down) {
        origin.current = null
        if (rect.width > 2 && rect.height > 2) capture(cropImage(e.currentTarget, rect, frame).toDataURL())
      }
      return
    }
    if (mode === 'color') {
      if (down || move) {
        showColorLoupe(e)
        return
      }
      const rgb = cropImage(e.currentTarget, { ...p, width: 1, height: 1 }, frame)
        .getContext('2d')!
        .getImageData(0, 0, 1, 1)
        .data.slice(0, 3)
      const hex = '#' + Array.from(rgb, (n) => n.toString(16).padStart(2, '0')).join('')
      void writeClipboard(hex).then(
        () => toast.success(`${hex} · rgb(${rgb.join(', ')})`),
        () => toast.info(hex)
      )
      cancel()
      return
    }
    if (mode !== 'browse' || readOnly) return
    if (state.display.touch) {
      if (move && !origin.current) return
      input({ kind: 'touch', type: down ? 'touchStart' : move ? 'touchMove' : 'touchEnd', ...p })
    } else {
      if (down) lastClick.current = performance.now()
      input({
        kind: 'mouse',
        type: down ? 'mousePressed' : move ? 'mouseMoved' : 'mouseReleased',
        ...p,
        button: e.button === 1 ? 'middle' : 'left',
        modifiers: modifiers(e),
        clickCount: e.detail || 1
      })
    }
    if (!move && !down) origin.current = null
  }
  const outline = highlight ?? (agent?.tab === state.activeTab ? agent.box : undefined)
  return (
    <div ref={container} className="relative flex min-h-0 flex-1 overflow-auto overscroll-contain">
      <div
        className="relative m-auto shrink-0 overflow-hidden bg-background focus-within:ring-2 focus-within:ring-ring"
        style={{ width: width * scale, height: height * scale }}
      >
        <textarea
          ref={keyboard}
          aria-label={tr('浏览器键盘输入')}
          className="absolute size-px opacity-0"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          disabled={readOnly}
          onKeyDown={key}
          onKeyUp={key}
          onPaste={(e) => {
            e.preventDefault()
            commit(e.clipboardData.getData('text/plain'))
          }}
          onCompositionStart={() => {
            composing.current = true
          }}
          onCompositionEnd={(e) => {
            composing.current = false
            commit(e.data)
          }}
          onInput={(e) => {
            if (!composing.current && (e.nativeEvent as InputEvent).inputType !== 'insertCompositionText')
              commit(e.currentTarget.value)
          }}
        />
        <ContextMenu>
          <ContextMenuTrigger asChild>
            <img
              ref={image}
              src={frame.data}
              draggable={false}
              alt={tr('浏览器画面')}
              className={cn(
                'block size-full touch-none select-none',
                mode !== 'browse' && 'cursor-crosshair'
              )}
              onPointerDown={pointer}
              onPointerMove={pointer}
              onPointerUp={pointer}
              onPointerLeave={hideColorLoupe}
              onPointerCancel={(e) => {
                hideColorLoupe()
                if (mode === 'browse' && origin.current) pointer(e)
                origin.current = null
              }}
              onContextMenu={(e) => {
                setContext(undefined)
                void request({ op: 'inspect', ...point(e) }).then((r) => setContext(r.element))
              }}
            />
          </ContextMenuTrigger>
          <ContextMenuContent>
            <ContextMenuItem onClick={copy}>{tr('复制选中文字')}</ContextMenuItem>
            <ContextMenuItem disabled={readOnly} onClick={paste}>
              {tr('粘贴')}
            </ContextMenuItem>
            <ContextMenuItem onClick={quote}>{tr('引用选中文字')}</ContextMenuItem>
            <ContextMenuItem disabled={!context} onClick={() => choose(context)}>
              {tr('检查元素')}
            </ContextMenuItem>
            {context?.link && /^https?:\/\//i.test(context.link) && (
              <ContextMenuItem
                disabled={readOnly}
                onClick={() => void request({ op: 'tab', action: 'new', url: addressTarget(context.link!) })}
              >
                {tr('在新标签页打开链接')}
              </ContextMenuItem>
            )}
          </ContextMenuContent>
        </ContextMenu>
        {mode === 'color' && (
          <div
            ref={loupeWrap}
            className="pointer-events-none fixed top-0 left-0 z-50 flex flex-col items-center gap-1 invisible"
          >
            <div className="relative size-28 overflow-hidden rounded-lg border border-foreground/20 bg-background shadow-lg ring-1 ring-foreground/10">
              <canvas ref={loupe} width={112} height={112} className="block size-full" />
              <span className="absolute top-0 left-1/2 h-full w-px -translate-x-1/2 bg-white/80 mix-blend-difference" />
              <span className="absolute top-1/2 left-0 h-px w-full -translate-y-1/2 bg-white/80 mix-blend-difference" />
              <span className="absolute top-1/2 left-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-xs border border-white mix-blend-difference" />
            </div>
            <div className="flex items-center gap-1 rounded-md bg-popover px-1.5 py-0.5 font-mono text-[10px] text-popover-foreground shadow ring-1 ring-foreground/10">
              <span ref={colorChip} className="size-2.5 rounded-xs border border-foreground/20" />
              <span ref={loupeLabel} />
            </div>
          </div>
        )}
        {outline && (
          <div
            className="pointer-events-none absolute border-2 border-primary bg-primary/10"
            style={{
              left: outline.x * scale,
              top: outline.y * scale,
              width: outline.width * scale,
              height: outline.height * scale
            }}
          >
            <span className="absolute left-0 top-0 whitespace-nowrap bg-primary px-1 text-xs text-primary-foreground">
              {Math.round(outline.width)} × {Math.round(outline.height)}
            </span>
            {!highlight && (
              <div className="absolute left-1/2 top-1/2 text-primary">
                <span className="absolute size-5 rounded-full border-2 border-primary motion-safe:animate-ping" />
                <MousePointer2 className="size-5 fill-primary" />
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
