/** 防回归：消息下方的用量卡片仅按需点击打开，不再悬停即弹；保留按钮与估算 / 真值内容。 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = readFileSync(new URL('./UsageRow.tsx', import.meta.url), 'utf8')

describe('消息用量卡片触发方式', () => {
  it('使用点击 Popover，不使用 HoverCard 或悬停打开属性', () => {
    expect(source).toContain('from "@fizz/ui/popover"')
    expect(source).toContain('<Popover>')
    expect(source).toContain('<PopoverTrigger asChild>')
    expect(source).toContain('<PopoverContent side="top"')
    expect(source).not.toMatch(/HoverCard|openOnHover|onMouseEnter|onPointerEnter|openDelay/)
  })

  it('保留原生触发按钮的可访问名称和两种统计内容', () => {
    expect(source).toMatch(/<PopoverTrigger asChild>[\s\S]*?<button\s+type="button"/)
    expect(source).toContain('aria-label={estimating ? t("本轮用量（估算）") : t("本轮用量")}')
    expect(source).toContain('usage ? Math.round(usage.tps)')
    expect(source).toContain('estimated?.outputTokens')
  })
})
