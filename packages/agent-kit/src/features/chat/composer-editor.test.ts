/**
 * 防回归：引用先利用当前行剩余空间，再逐字折行；不能再被 flex / button 当成不可拆分盒子。
 * 检查共享 node view 的排版约束；Node 环境不做浏览器布局测量。
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = readFileSync(new URL('./composer-editor.tsx', import.meta.url), 'utf8')
const quoteView = source.slice(source.indexOf('function QuoteView('), source.indexOf('const QuoteNode ='))

describe('输入框文件点名行内排版', () => {
  it('可点击与不可点击的长文件名都先用当前行余量，再逐字拆行', () => {
    const mentionView = source.slice(source.indexOf('function MentionView('), source.indexOf('const MentionNode ='))
    const classes = [...mentionView.matchAll(/'([^']*text-primary[^']*)'/g)].map((match) => match[1]!.split(/\s+/))
    expect(classes).toHaveLength(2)
    for (const tokens of classes) {
      expect(tokens).toEqual(expect.arrayContaining(['inline', 'whitespace-normal', 'break-all']))
      expect(tokens).not.toContain('inline-flex')
      expect(tokens).not.toContain('whitespace-nowrap')
    }
  })
})

describe('输入框引用行内排版', () => {
  it('引用外壳是真正的 inline，不再整枚移到下一行', () => {
    const wrapper = quoteView.match(/<NodeViewWrapper\b[^>]*className="([^"]+)"/)?.[1].split(/\s+/)
    expect(wrapper).toContain('inline')
    expect(wrapper).not.toContain('inline-flex')
    expect(wrapper).not.toContain('inline-block')
  })

  it('有无出处的原文预览都可拆行，长英文也能紧接已有正文', () => {
    const label = quoteView.slice(quoteView.indexOf('<span'), quoteView.indexOf('{comment &&'))
    expect(label).not.toContain('<button')
    const classes = [...label.matchAll(/'([^']*text-primary[^']*)'/g)].map((match) => match[1]!.split(/\s+/))
    expect(classes).toHaveLength(2)
    for (const tokens of classes) {
      expect(tokens).toEqual(expect.arrayContaining(['inline', 'whitespace-normal', 'break-all']))
      for (const forbidden of ['truncate', 'whitespace-nowrap', 'inline-flex', 'inline-block']) {
        expect(tokens).not.toContain(forbidden)
      }
    }
  })

  it('批注排在原文之后而不是替换原文，完整原文可在批注弹层查看', () => {
    expect(quoteView).not.toContain('const label = comment || text')
    expect(quoteView.indexOf('{preview.text}')).toBeGreaterThan(-1)
    expect(quoteView.indexOf('{preview.text}')).toBeLessThan(quoteView.indexOf('{comment &&'))
    expect(quoteView.indexOf('{comment &&')).toBeLessThan(quoteView.indexOf('<Popover'))
    expect(quoteView).toMatch(/<PopoverContent\b[\s\S]*?\{attrs\.text\}[\s\S]*?<Textarea/)
  })

  it('完整文本留在 DOM，预览不参与复制；行内跳转仍支持键盘', () => {
    expect(quoteView).toContain('<span className="sr-only">{text || t(\'（空引用）\')}</span>')
    expect(quoteView).toContain('aria-hidden="true" className="select-none"')
    expect(quoteView).toContain("role={canJump ? 'button' : undefined}")
    expect(quoteView).toContain("event.key === 'Enter' || event.key === ' '")
  })

  it('只有铅笔本身是小型原子盒子，不把原文一起包进去', () => {
    const trigger = quoteView.match(/<PopoverTrigger\b[\s\S]*?<\/PopoverTrigger>/)?.[0]
    expect(trigger).toMatch(/className="[^"]*\binline-block\b/)
  })
})
