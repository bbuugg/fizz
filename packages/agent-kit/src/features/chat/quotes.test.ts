/** 防回归：选区浮层只服务于助手输出正文，不应作用于用户消息、思考或工具过程。 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { isQuoteSelectionAllowed } from './quotes'

const messagePartsSource = readFileSync(new URL('./message-parts.tsx', import.meta.url), 'utf8')
const partViewSource = readFileSync(new URL('./PartView.tsx', import.meta.url), 'utf8')

describe('消息选区浮层范围', () => {
  it('仅接受助手普通文本中、起止点位于同一文本块内的选区', () => {
    const commonAncestor = {}
    const otherNode = {}
    const root = {
      contains: (node: unknown) => node === commonAncestor
    } as unknown as Element

    expect(isQuoteSelectionAllowed('assistant', root, root, commonAncestor as Node)).toBe(true)
    expect(isQuoteSelectionAllowed('user', root, root, commonAncestor as Node)).toBe(false)
    expect(isQuoteSelectionAllowed('assistant', root, null, commonAncestor as Node)).toBe(false)
    expect(isQuoteSelectionAllowed('assistant', root, {} as Element, commonAncestor as Node)).toBe(false)
    expect(isQuoteSelectionAllowed('assistant', root, root, otherNode as Node)).toBe(false)
  })

  it('仅给助手文本 part 的普通输出正文加标记，错误、思考与工具没有该标记', () => {
    expect(messagePartsSource).toContain("quoteSelectable={message.role === 'assistant'}")

    const textPart = partViewSource.slice(
      partViewSource.indexOf("if (part.type === 'text')"),
      partViewSource.indexOf("if (part.type === 'reasoning')")
    )
    expect(textPart.indexOf('if (isErrorText(part.text))')).toBeLessThan(
      textPart.indexOf('data-quote-selectable={quoteSelectable ? \'\' : undefined}')
    )
    expect(textPart).toContain('return <ErrorTextBlock')
  })
})
