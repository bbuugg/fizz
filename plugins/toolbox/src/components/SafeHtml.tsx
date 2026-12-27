import { useEffect, useRef, type ComponentProps } from 'react'
import { openExternal } from '@fizz/plugin-sdk/utils'
import { setPreviewHtml } from '../lib/safe-html'
export function SafeHtml({ html, ...props }: ComponentProps<'div'> & { html: string }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let current = true
    const element = ref.current!
    void setPreviewHtml(element, html, () => current).catch(() => { if (current) element.textContent = html })
    return () => { current = false }
  }, [html])
  return <div {...props} ref={ref} onClick={event => {
    props.onClick?.(event)
    const link = (event.target as Element).closest<HTMLAnchorElement>('a[href]')
    if (link) { event.preventDefault(); if (link.getAttribute('href')?.startsWith('#')) return; void openExternal(link.href) }
  }} />
}
