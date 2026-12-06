/** 防回归：消息中的长文件点名不能作为原子按钮整块换行，改为可拆行文字时仍须支持键盘打开。 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = readFileSync(new URL('./file-mentions.tsx', import.meta.url), 'utf8')
const chip = source.slice(source.indexOf('export function FileMentionChip('), source.indexOf('export function MentionChipElement('))

describe('消息正文文件点名行内排版', () => {
  it('有无打开通道都可在长文件名内部断行，不使用不可拆分的按钮', () => {
    expect(chip).not.toContain('<button')
    const classes = [...chip.matchAll(/className="([^"]+)"/g)].map((match) => match[1]!.split(/\s+/))
    expect(classes).toHaveLength(2)
    for (const tokens of classes) {
      expect(tokens).toEqual(expect.arrayContaining(['inline', 'whitespace-normal', 'break-all']))
      expect(tokens).not.toContain('inline-flex')
      expect(tokens).not.toContain('inline-block')
    }
  })

  it('可点击的文字仍支持 Tab 聚焦、Enter 和空格打开', () => {
    expect(chip).toContain('role="button"')
    expect(chip).toContain('tabIndex={0}')
    expect(chip).toContain("event.key === 'Enter' || event.key === ' '")
    expect(chip).toContain('event.preventDefault()')
    expect(chip).toContain('opener.open(path)')
  })
})
