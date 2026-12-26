/** 每页保留轻量占位；只在滚动容器附近请求 PDF 页面并分配画布。 */
import React, { useEffect, useRef, useState } from 'react'
import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { canvasPixelRatio } from './page-layout'

export function PdfPage({ pdf, pageNo, width, zoom, continuous, root, label, onError, onMeasure }: {
  pdf: PDFDocumentProxy
  pageNo: number
  width: number
  zoom: number | 'fit'
  continuous: boolean
  root: React.RefObject<HTMLDivElement | null>
  label: string
  onError: (error: unknown) => void
  onMeasure: () => void
}) {
  const holder = useRef<HTMLDivElement>(null)
  const errorRef = useRef(onError)
  useEffect(() => { errorRef.current = onError }, [onError])
  const [nearby, setNearby] = useState(!continuous)
  const [size, setSize] = useState({ width: 612, height: 792 })
  const [busy, setBusy] = useState(true)
  const scale = zoom === 'fit' ? Math.max(0.1, (width - 24) / size.width) : zoom
  const cssWidth = Math.floor(size.width * scale)
  const cssHeight = Math.floor(size.height * scale)

  useEffect(() => { onMeasure() }, [size, onMeasure])

  useEffect(() => {
    if (!continuous) { setNearby(true); return }
    const el = holder.current
    if (!el || !root.current) return
    const observer = new IntersectionObserver(([entry]) => setNearby(entry.isIntersecting), {
      root: root.current, rootMargin: '400px 0px'
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [continuous, root])

  useEffect(() => {
    if (!nearby || width <= 0) return
    let cancelled = false
    let task: RenderTask | undefined
    let ownedPage: PDFPageProxy | undefined
    // Each render owns its canvas: a cancelled render never races the next one.
    const canvas = document.createElement('canvas')
    canvas.className = 'block bg-background shadow-sm'
    canvas.setAttribute('role', 'img')
    canvas.setAttribute('aria-label', label)
    setBusy(true)
    const work = (async () => {
      const page = await pdf.getPage(pageNo)
      ownedPage = page
      if (cancelled) { page.cleanup(); return }
      const base = page.getViewport({ scale: 1 })
      setSize((old) => old.width === base.width && old.height === base.height ? old : { width: base.width, height: base.height })
      const actualScale = zoom === 'fit' ? Math.max(0.1, (width - 24) / base.width) : zoom
      const viewport = page.getViewport({ scale: actualScale })
      const dpr = canvasPixelRatio(viewport.width, viewport.height, window.devicePixelRatio || 1)
      canvas.width = Math.max(1, Math.floor(viewport.width * dpr))
      canvas.height = Math.max(1, Math.floor(viewport.height * dpr))
      canvas.style.width = `${Math.floor(viewport.width)}px`
      canvas.style.height = `${Math.floor(viewport.height)}px`
      const context = canvas.getContext('2d')
      if (!context) throw new Error('Canvas 2D context unavailable')
      holder.current?.append(canvas)
      task = page.render({ canvasContext: context, viewport, transform: [dpr, 0, 0, dpr, 0, 0] })
      await task.promise
      if (!cancelled) setBusy(false)
    })()
    void work.catch((error: unknown) => {
      if (!cancelled && (error as { name?: string })?.name !== 'RenderingCancelledException') errorRef.current(error)
    })
    return () => {
      cancelled = true
      task?.cancel()
      canvas.remove()
      // PDF.js may still be using the canvas until its cancellation settles.
      void work.catch(() => {}).finally(() => {
        canvas.width = 0
        canvas.height = 0
        ownedPage?.cleanup()
      })
    }
  }, [pdf, pageNo, width, zoom, nearby, label])

  return <div
    ref={holder}
    data-page={pageNo}
    data-page-width={size.width}
    className="relative mx-auto shrink-0 bg-background shadow-sm"
    style={{ width: cssWidth, height: cssHeight }}
  >
    {busy && <span className="pointer-events-none absolute inset-x-0 top-3 text-center text-xs text-muted-foreground">{label}</span>}
  </div>
}
