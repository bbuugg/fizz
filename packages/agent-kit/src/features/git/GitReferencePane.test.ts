/** 防回归：工作台里实际显示的「提交历史」列表必须挂上悬停详情卡，同时保留原右键菜单。 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = readFileSync(new URL('./GitReferencePane.tsx', import.meta.url), 'utf8')
const history = source.slice(
  source.indexOf('export function GitHistorySection'),
  source.indexOf('export function GitStashesSection')
)
const stashes = source.slice(source.indexOf('export function GitStashesSection'))

describe('GitHistorySection hover card', () => {
  it('每个提交行都用 HoverCard 包住并保留右键菜单', () => {
    expect(history).toContain('<HoverCard')
    expect(history).toContain('openDelay={hoverCardWarm ? 0 : HOVER_CARD_OPEN_DELAY}')
    expect(history).toContain('<HoverCardTrigger asChild>')
    expect(history).toContain('<ContextMenuTrigger asChild>')
    expect(history).toContain('<CommitHoverCard commit={commit} detail={null} />')
    expect(history).toContain('side="right"')
    expect(history).toContain('<ContextMenuContent')
  })

  it('列表行保持两行：标题 + 日期时间与图谱 refs，哈希、作者和秒级时间收进悬停卡', () => {
    expect(history).toContain('<span className="min-w-0 truncate">{commit.subject}</span>')
    expect(history).toContain('commitListDateTime(commit)')
    expect(history).toContain('{rowDateTime}')
    expect(history).toContain('commit.refs.join')
    expect(history).toContain('estimateSize={40}')
    expect(history).not.toContain('commit.short')
    expect(history).not.toContain('commit.author')
    expect(history).not.toContain('commitListTime')
  })
})

describe('GitStashesSection selection', () => {
  it('点击贮藏交给外层右侧详情展示变更文件，不在贮藏列表下方内联文件列表', () => {
    expect(stashes).toContain('onSelectStash(stash)')
    expect(stashes).not.toContain('变更文件')
    expect(stashes).not.toContain('VirtualList')
  })
})
