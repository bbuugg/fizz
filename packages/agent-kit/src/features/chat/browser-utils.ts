/** 仅存本次面板使用的交互信息。网址记录不保存凭据、查询参数或片段。 */
import type { BrowserBox, BrowserDisplay, BrowserInputEvent } from '@fizz/workspace/browser-types'

export function addressTarget(value: string) {
  const s = value.trim()
  if (!s) return ''
  if (s === 'about:blank') return s
  const local = /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])([:/?#]|$)/i.test(s)
  if (!local && /^[\w+.-]+:(?!\d)/.test(s) && !/^https?:\/\//i.test(s)) return ''
  if (!local && !/^https?:\/\//i.test(s) && (/\s/.test(s) || !/[.:]/.test(s)))
    return 'https://www.google.com/search?q=' + encodeURIComponent(s)
  try {
    const url = new URL(
      /^https?:\/\//i.test(s) ? s : (local ? 'http://' : 'https://') + s.replace(/^\/\//, '')
    )
    return /^https?:$/.test(url.protocol) && !url.username && !url.password ? url.href : ''
  } catch {
    return ''
  }
}
export function historyUrl(value: string) {
  try {
    const url = new URL(value)
    return /^https?:$/.test(url.protocol) ? url.origin + url.pathname : ''
  } catch {
    return ''
  }
}
export function serviceUrls(output: string) {
  return Array.from(
    new Set(
      Array.from(
        output
          .replace(/\x1b\[[\d;]*m/g, '')
          .matchAll(/https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]):\d{1,5}\b/gi),
        (match) => historyUrl(match[0].replace('0.0.0.0', 'localhost'))
      ).filter(Boolean)
    )
  )
}
export type Point = { x: number; y: number }
export function boxBetween(a: Point, b: Point): BrowserBox {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(a.x - b.x),
    height: Math.abs(a.y - b.y)
  }
}
export function mapPoint(rect: DOMRect, client: Point, viewport: { width: number; height: number }): Point {
  const map = (x: number, length: number, max: number) =>
    Math.max(0, Math.min(max - 1, Math.floor((x / length) * max)))
  return {
    x: map(client.x - rect.left, rect.width, viewport.width),
    y: map(client.y - rect.top, rect.height, viewport.height)
  }
}
export type Step = { url: string } | { event: BrowserInputEvent }
export function recordStep(event: BrowserInputEvent): Step | undefined {
  // 录制不持有用户输入、组合输入、剪贴板和可打印按键。
  if (
    event.kind === 'text' ||
    (event.kind === 'mouse' && event.type !== 'mouseReleased') ||
    (event.kind === 'touch' && event.type !== 'touchEnd')
  )
    return
  if (
    event.kind === 'key' &&
    (event.type !== 'keyDown' ||
      !['Enter', 'Escape', 'Tab', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key))
  )
    return
  return { event }
}
export function testScript(steps: Step[], display: BrowserDisplay) {
  const lines = steps.map((step) => {
    if ('url' in step) return `await page.goto(${JSON.stringify(step.url)})`
    const e = step.event
    if (e.kind === 'key') return `await page.keyboard.press(${JSON.stringify(e.key)})`
    if (e.kind === 'wheel') return `await page.mouse.wheel(${e.deltaX}, ${e.deltaY})`
    if (e.kind === 'mouse' || e.kind === 'touch') return `await page.mouse.click(${e.x}, ${e.y})`
    return ''
  })
  return `import { test } from '@playwright/test'\n\ntest('Browser recording', async ({ page }) => {\n  await page.setViewportSize({ width: ${display.width}, height: ${display.height} })\n  ${lines.join('\n  ')}\n})\n`
}
export function saveBlob(blob: Blob, name: string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 30000)
}
export function dataFile(data: string, name: string) {
  const bytes = Uint8Array.from(atob(data.split(',').at(-1)!), (c) => c.charCodeAt(0))
  return new File([bytes], name, {
    type: data.startsWith('data:image/png;')
      ? 'image/png'
      : data.startsWith('data:image/jpeg;')
        ? 'image/jpeg'
        : 'application/octet-stream'
  })
}
