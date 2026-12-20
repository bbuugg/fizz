/**
 * 防回归：会话行右下角的「用过的外部 ACP agent」层叠图标。
 *
 * - 每个用过的 agent 一颗品牌图标，顺序 = 首次使用顺序；已删除的回落 Bot，不崩；
 * - 除第一颗外都叠在左邻图标上（`-ml-2`），悬停整行时按 `--agent-spread` 向左错开
 *   （最右一颗不动 = 右对齐）；展开靠 translate，不占布局宽度。
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@fizz/ui/tooltip'
import type { AcpAgentView } from '@fizz/contracts/agent-api'
import { ConversationAcpAgentStack } from './ConversationAcpAgentStack'

vi.mock('@fizz/agent-kit/shared/lib/language', () => ({
  useT: () => (key: string) => key
}))

const agent = (id: string, name: string, preset?: string): AcpAgentView =>
  ({ id, name, command: id, ...(preset ? { preset } : {}) }) as AcpAgentView

const render = (agentIds: string[], agents: AcpAgentView[]) =>
  renderToStaticMarkup(
    <TooltipProvider>
      <ConversationAcpAgentStack agentIds={agentIds} agents={agents} />
    </TooltipProvider>
  )

describe('ConversationAcpAgentStack', () => {
  it('没有用过的外部 agent 时不渲染', () => {
    expect(render([], [])).toBe('')
  })

  it('按首次使用顺序叠放图标，右对齐展开距离只向左伸', () => {
    const html = render(
      ['a', 'b', 'c'],
      [agent('a', 'Claude Code', 'claude_code'), agent('b', 'Codex', 'codex'), agent('c', 'Cursor', 'cursor')]
    )
    expect(html).toContain('data-slot="conversation-acp-agents"')
    expect(html).toContain('aria-label="Claude Code"')
    expect(html).toContain('aria-label="Codex"')
    expect(html).toContain('aria-label="Cursor"')
    // 三颗：最右不动（0px），中间 -10px，最左 -20px
    expect(html).toContain('--agent-spread:-20px')
    expect(html).toContain('--agent-spread:-10px')
    expect(html).toContain('--agent-spread:0px')
    // 悬停整条会话行时展开：translate + 过渡
    expect(html.match(/group-hover\/row:translate-x-\[var\(--agent-spread\)\]/g)).toHaveLength(3)
    expect(html).toContain('transition-transform')
    // 除第一颗外都叠在左邻图标上
    expect(html.match(/-ml-2/g)).toHaveLength(2)
    // 品牌图标在
    expect(html).toContain('<title>Codex</title>')
  })

  it('已被删除的 agent 回落通用 Bot，并用通用可读名', () => {
    const html = render(['gone'], [])
    expect(html).toContain('aria-label="已删除的 Agent"')
    expect(html).toContain('lucide-bot')
  })
})
