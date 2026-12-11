/** 防回归：终端虚拟按键不能继承全局文字选择，且仍保留原生按钮与读屏语义。 */
import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { MobileKey } from './terminal-mobile-keys'

describe('终端移动端虚拟按键', () => {
  it.each([false, true])('repeat=%s 时只在按键上禁止文字选择、原生触摸手势和长按菜单', (repeat) => {
    const html = renderToStaticMarkup(createElement(MobileKey, {
      label: '↑',
      ariaLabel: '上方向键',
      onClick: vi.fn(),
      repeat
    }))

    expect(html).toContain('select-none')
    expect(html).toContain('touch-none')
    expect(html).toContain('[-webkit-touch-callout:none]')
    expect(html).toContain('<button type="button"')
    expect(html).toContain('aria-label="上方向键"')
    expect(html).not.toContain('tabindex="-1"')
  })

  it.each(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown'])('%s 在普通键条和选区键条中都启用长按连发', (token) => {
    const panel = readFileSync(new URL('./TerminalPanel.tsx', import.meta.url), 'utf8')
    const keys = (panel.match(/<MobileKey\b[\s\S]*?\/>/g) ?? [])
      .filter((key) => key.includes(`handleAction('${token}')`))
    expect(keys).toHaveLength(2)
    for (const key of keys) expect(key).toMatch(/\brepeat\s*\/>/)
  })
})
