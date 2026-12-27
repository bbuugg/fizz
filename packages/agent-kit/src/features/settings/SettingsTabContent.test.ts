/** 防止 PC 设置滚到底时，最后一行距底边只剩左右留白的一半。 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = (file: string) => readFileSync(new URL(`./${file}.tsx`, import.meta.url), 'utf8')

describe('PC 设置内容区留白', () => {
  it('两级布局由标签外壳和详情页各提供 8px 的左右及底部留白', () => {
    expect(source('SettingsTabContent')).toContain("form === 'two-level' && 'p-2 pt-0'")
    expect(source('MobileSettingsPanel')).toContain('flex min-w-0 flex-col p-2')
  })

  it('两栏布局的内容卡左右和底部留 16px，顶部保持 8px', () => {
    expect(source('DesktopSettingsPanel')).toContain('rounded-lg bg-background p-4 pt-2')
  })

  it('两级布局把宿主 platform 原样带进导航上下文，窄屏 web 不能冒充手机宿主', () => {
    // `stacked` 只表示两级导航形态，窄屏 web 也会走它；手机专属按钮 / 布局看 platform。
    for (const file of ['MobileSettingsPanel', 'DesktopSettingsPanel']) {
      const content = source(file)
      expect(content).toContain('platform\n  }), [platform, selectTab, stackTab, tab])')
    }
  })
})
