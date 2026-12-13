/** 防回归：手机侧栏设置与定时任务的触摸区、图标和 AI 助手入口同大；顺序、焦点和窄屏换行不变。源码约束不代替真机验收。 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = readFileSync(new URL('./Sidebar.tsx', import.meta.url), 'utf8')
const appBar = readFileSync(new URL('./MobileAppBar.tsx', import.meta.url), 'utf8')

describe('mobile sidebar footer', () => {
  it('places settings before scheduled tasks in DOM and keyboard order', () => {
    const settings = source.indexOf("aria-label={tr('设置')}")
    const tasks = source.indexOf("aria-label={tr('定时任务')}")
    const monitor = source.indexOf('<SystemMonitorBadge')
    expect(settings).toBeGreaterThan(-1)
    expect(tasks).toBeGreaterThan(settings)
    expect(monitor).toBeGreaterThan(tasks)
  })

  it('matches the AI assistant button and icon sizes without shrinking or losing focus indicators', () => {
    const targetSize = appBar.match(/const BAR_BUTTON = '([^']+)'/)?.[1].match(/\bsize-\d+/)?.[0]
    const iconSize = appBar.match(/<Sparkles className="(size-\d+)"/)?.[1]
    expect(targetSize).toBe('size-10')
    expect(iconSize).toBe('size-5')
    const buttons = [...source.matchAll(/<button\b[\s\S]*?<\/button>/g)].map(([button]) => button)
    expect(buttons).toHaveLength(2)
    for (const button of buttons) {
      expect(button).toContain(`${targetSize} shrink-0`)
      expect(button).not.toContain('min-h-[44px]')
      expect(button).not.toContain('min-w-[44px]')
      expect(button).toContain(`${iconSize} shrink-0`)
      expect(button).toContain('focus-visible:ring-2')
    }
  })

  it('lets the monitor wrap instead of shrinking controls in the narrow drawer', () => {
    expect(source).toContain('flex flex-wrap shrink-0 items-center')
    expect(source).not.toContain('[&>button]:min-h-[44px]')
  })
})
