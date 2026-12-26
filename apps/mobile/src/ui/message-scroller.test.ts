/**
 * 防回归：手机消息列表的「回到底部」圆钮走液态玻璃材质（与顶栏返回键一致），
 * 不能再退回实底/灰底按钮（`bg-background`、`hover:bg-muted` 会盖住玻璃层）。
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const scroller = readFileSync(new URL('./message-scroller.tsx', import.meta.url), 'utf8')
const conversation = readFileSync(
  new URL('../../../../packages/agent-kit/src/shared/ai-elements/conversation.tsx', import.meta.url),
  'utf8'
)

describe('手机消息列表滚动钮', () => {
  it('使用液态玻璃按钮且不带实色底 / 灰色 hover', () => {
    expect(scroller).toContain("import { LiquidGlassButton } from \"./liquid-glass\"")
    expect(scroller).toContain('<LiquidGlassButton')
    expect(scroller).toContain('tone="contrast"')
    expect(scroller).toContain('size-9 shrink-0 [&_svg]:size-[18px]')
    expect(scroller).not.toContain('size-10 shrink-0 [&_svg]:size-5')
    expect(scroller).not.toContain('border-border bg-background')
    expect(scroller).not.toContain('hover:bg-muted hover:text-foreground')
  })

  it('共享的滚动到底部按钮不再叠加旧的描边投影类', () => {
    expect(conversation).toContain('className="z-10 rounded-full"')
    expect(conversation).not.toContain('className="z-10 rounded-full border shadow-sm"')
  })
})
