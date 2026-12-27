/** 防回归：窄屏 Web 仍是 Web 宿主，不能因两级布局冒充手机宿主；保留跨端接线约束。 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = (file: string) => readFileSync(new URL(`./${file}.tsx`, import.meta.url), 'utf8')

describe('设置导航宿主身份', () => {
  it('两级布局把宿主 platform 原样带进导航上下文，窄屏 web 不能冒充手机宿主', () => {
    // `stacked` 只表示两级导航形态，窄屏 web 也会走它；手机专属按钮 / 布局看 platform。
    for (const file of ['MobileSettingsPanel', 'DesktopSettingsPanel']) {
      const content = source(file)
      expect(content).toContain('platform\n  }), [platform, selectTab, stackTab, tab, rememberScroll])')
    }
  })
})
