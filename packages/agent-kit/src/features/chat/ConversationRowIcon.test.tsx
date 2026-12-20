/** 防回归：内置 Agent 不画身份图标，运行提示可移到时间位；等待 / 后台处理状态仍必须显示。 */
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@fizz/ui/tooltip'
import { ConversationRowIcon } from './ConversationRowIcon'

vi.mock('@fizz/agent-kit/shared/lib/language', () => ({
  useT: () => (key: string) => key
}))

describe('ConversationRowIcon', () => {
  it.each([undefined, 'builtin'] as const)(
    '内置会话（backend=%s）空闲时图标槽为空',
    (backend) => {
      const html = renderToStaticMarkup(<ConversationRowIcon backend={backend} />)
      expect(html).toBe('')
    }
  )

  it('ACP 预设仍显示自己的品牌', () => {
    const html = renderToStaticMarkup(<ConversationRowIcon backend="acp" acpPreset="codex" />)
    expect(html).toContain('<title>Codex</title>')
  })

  it('没有预设或命令的 ACP 会话保留通用 Bot 回落', () => {
    const html = renderToStaticMarkup(<ConversationRowIcon backend="acp" />)
    expect(html).toContain('lucide-bot')
  })

  it('运行状态仍然显示，不受内置会话不画 logo 的影响', () => {
    const html = renderToStaticMarkup(<ConversationRowIcon backend="builtin" running />)
    expect(html).toContain('aria-label="正在运行"')
  })

  it('调用方的布局类会透传到状态图标上', () => {
    const html = renderToStaticMarkup(<ConversationRowIcon backend="builtin" running className="ml-1" />)
    expect(html).toContain('ml-1')
  })

  it('侧栏把运行态移到时间位时不再显示气泡图标', () => {
    const builtinHtml = renderToStaticMarkup(
      <ConversationRowIcon backend="builtin" running showRunningIndicator={false} />
    )
    expect(builtinHtml).toBe('')

    const acpHtml = renderToStaticMarkup(
      <ConversationRowIcon backend="acp" running showRunningIndicator={false} />
    )
    expect(acpHtml).toContain('lucide-bot')
    expect(acpHtml).not.toContain('正在运行')

    const brandedHtml = renderToStaticMarkup(
      <ConversationRowIcon backend="acp" acpPreset="codex" running showRunningIndicator={false} />
    )
    expect(brandedHtml).toContain('<title>Codex</title>')
    expect(brandedHtml).not.toContain('正在运行')
  })

  it.each(['confirm', 'followup'] as const)('等待状态（%s）优先于运行状态', (kind) => {
    const html = renderToStaticMarkup(<ConversationRowIcon running waiting={{ kind, label: 'test', at: 0 }} />)
    expect(html).toContain(`aria-label="${kind === 'confirm' ? '等待确认' : '等待回答'}"`)
    expect(html).not.toContain('aria-label="正在运行"')
  })

  it.each(['confirm', 'followup'] as const)('隐藏运行图标时仍显示等待状态（%s）', (kind) => {
    const html = renderToStaticMarkup(
      <ConversationRowIcon running showRunningIndicator={false} waiting={{ kind, label: 'test', at: 0 }} />
    )
    expect(html).toContain(`aria-label="${kind === 'confirm' ? '等待确认' : '等待回答'}"`)
  })

  it('后台处理优先于等待 / 运行状态，并保留具体说明', () => {
    const html = renderToStaticMarkup(
      <TooltipProvider>
        <ConversationRowIcon loading loadingLabel="正在重新加载会话" running waiting={{ kind: 'confirm', label: 'test', at: 0 }} />
      </TooltipProvider>
    )
    expect(html).toContain('aria-label="正在重新加载会话"')
    expect(html).not.toContain('aria-label="等待确认"')
  })

  it('层叠图标接管身份展示后不再重复画 ACP 身份，但等待 / 运行状态照旧', () => {
    expect(renderToStaticMarkup(
      <ConversationRowIcon backend="acp" acpPreset="codex" showAcpIdentity={false} />
    )).toBe('')
    const runningHtml = renderToStaticMarkup(
      <ConversationRowIcon backend="acp" acpPreset="codex" running showAcpIdentity={false} />
    )
    expect(runningHtml).toContain('aria-label="正在运行"')
    expect(runningHtml).not.toContain('<title>Codex</title>')
  })
})
