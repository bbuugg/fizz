/** 防回归：消息下方的用量卡片悬停即开、移开即关；保留触屏 / 键盘点击与估算 / 真值内容。 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = readFileSync(new URL('./UsageRow.tsx', import.meta.url), 'utf8')

describe('消息用量卡片触发方式', () => {
  it('复用 Popover 的悬停交互，打开与关闭均无延迟', () => {
    expect(source).toContain('from "@fizz/ui/popover"')
    expect(source).toContain('<Popover>')
    expect(source).toContain('<PopoverTrigger asChild openOnHover delay={0} closeDelay={0}>')
    expect(source).toContain('<PopoverContent side="top"')
    expect(source).not.toMatch(/HoverCard|onMouseEnter|onPointerEnter|setTimeout/)
    expect(source).toContain('initialFocus={false}')
  })

  it('保留原生触发按钮的可访问名称和两种统计内容', () => {
    expect(source).toMatch(/<PopoverTrigger\b[^>]*>[\s\S]*?<button\s+type="button"/)
    expect(source).toContain('aria-label={estimating ? t("本轮用量（估算）") : t("本轮用量")}')
    expect(source).toContain('usage ? Math.round(usage.tps)')
    expect(source).toContain('estimated?.outputTokens')
  })
})
