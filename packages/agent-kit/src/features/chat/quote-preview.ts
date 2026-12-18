import { useLayoutEffect, useRef, useState } from 'react'

type SegmenterLike = new (
  locale?: string,
  options?: { granularity: 'grapheme' }
) => { segment(input: string): Iterable<{ segment: string }> }

/** 只生成展示用的短版本；节点原文、复制和发送内容不使用这个返回值。 */
const PREVIEW_SOURCE_MAX_CHARS = 4096

export function fitQuotePreview(text: string, maxWidth: number, measure: (text: string) => number): string {
  const capped = text.length > PREVIEW_SOURCE_MAX_CHARS
  const source = capped ? text.slice(0, PREVIEW_SOURCE_MAX_CHARS) : text
  if (!capped && measure(source) <= maxWidth) return source
  if (measure('…') > maxWidth) return ''
  const Segmenter = (Intl as unknown as { Segmenter?: SegmenterLike }).Segmenter
  const chars = Segmenter
    ? Array.from(new Segmenter(undefined, { granularity: 'grapheme' }).segment(source), (part) => part.segment)
    : Array.from(source)
  let low = 0
  let high = chars.length
  while (low < high) {
    const mid = Math.ceil((low + high) / 2)
    if (measure(`${chars.slice(0, mid).join('')}…`) <= maxWidth) low = mid
    else high = mid - 1
  }
  return `${chars.slice(0, low).join('')}…`
}

/**
 * 真正的 inline 能跨行，但不能用 max-width / text-overflow 控制总预览长度。
 * 按当前字体生成最多 20rem（窄面板最多一行总宽）的展示版本，再让浏览器自然拆行。
 */
export function useQuotePreview(text: string) {
  const ref = useRef<HTMLSpanElement>(null)
  const [preview, setPreview] = useState({ source: text, text })

  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    const editor = element.closest<HTMLElement>('[contenteditable="true"]')
    const context = document.createElement('canvas').getContext('2d')
    if (!context) return

    const update = (): void => {
      const style = getComputedStyle(element)
      const rootSize = Number.parseFloat(getComputedStyle(document.documentElement).fontSize)
      context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
      if ('letterSpacing' in context) context.letterSpacing = style.letterSpacing === 'normal' ? '0px' : style.letterSpacing
      if ('wordSpacing' in context) context.wordSpacing = style.wordSpacing === 'normal' ? '0px' : style.wordSpacing
      let maxWidth = 20 * rootSize
      if (editor && editor.clientWidth > 0) {
        const editorStyle = getComputedStyle(editor)
        maxWidth = Math.min(maxWidth, editor.clientWidth - Number.parseFloat(editorStyle.paddingLeft) - Number.parseFloat(editorStyle.paddingRight))
      }
      const next = fitQuotePreview(text, Math.max(0, maxWidth), (value) => context.measureText(value).width)
      setPreview((previous) => previous.source === text && previous.text === next ? previous : { source: text, text: next })
    }

    update()
    const observer = new ResizeObserver(update)
    if (editor) observer.observe(editor)
    observer.observe(document.documentElement)
    document.fonts.addEventListener('loadingdone', update)
    return () => {
      observer.disconnect()
      document.fonts.removeEventListener('loadingdone', update)
    }
  }, [text])

  return { ref, text: preview.source === text ? preview.text : text }
}
