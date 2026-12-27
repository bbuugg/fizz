/** 防止独立运行时的 iframe 启动脚本语法损坏、丢失 CSP 限制或重复拼装 HTML。 */
import { Script } from 'node:vm'
import { describe, expect, it } from 'vitest'
import { getDosHtml } from './dos-html'
import { getFlashHtml } from './flash-html'
import { getJ2meHtml } from './j2me-html'

const cases = [
  ['dos', getDosHtml],
  ['flash', getFlashHtml],
  ['j2me', getJ2meHtml]
] as const

describe('runtime iframe html', () => {
  it('生成可解析的启动脚本并允许本地 Blob / WASM 运行', () => {
    for (const [name, getHtml] of cases) {
      const html = getHtml()
      expect(getHtml()).toBe(html)
      expect(html).toContain("connect-src blob: data:")
      expect(html).toContain("script-src 'unsafe-inline' 'unsafe-eval' blob:")
      const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
      expect(scripts, name).toHaveLength(1)
      expect(() => new Script(scripts[0]![1]), name).not.toThrow()
    }
  })

  it('J2ME 保留运行时依赖的界面骨架与虚拟按键', () => {
    const html = getJ2meHtml()
    for (const id of ['display-container', 'display', 'canvas', 'download-screen', 'lcdui-alert', 'lcdui-textbox', 'lcdui-overlay-container', 'java-keys']) {
      expect(html).toContain(`id="${id}"`)
    }
  })
})
