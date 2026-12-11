/** 防回归：消息中的长文件点名不能作为原子按钮整块换行，改为可拆行文字时仍须支持键盘打开。 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = readFileSync(new URL('./file-mentions.tsx', import.meta.url), 'utf8')
const chip = source.slice(source.indexOf('export function FileMentionChip('), source.indexOf('export function MentionChipElement('))

describe('消息正文文件点名行内排版', () => {
  it('有无打开通道都可在长文件名内部断行，不使用不可拆分的按钮', () => {
    expect(chip).not.toContain('<button')
    /**
     * 只扫**文字外壳**那两处（有 / 无打开通道各一支）。chip 前面还包了一层文件类型图标，
     * 它本来就该是 `inline-block`（`size-[1em]` 需要真实盒子），拿它当「外壳退化成原子
     * 盒子」会误伤 —— 所以按 `break-all` 认出文字外壳，再看它们的排版类。
     */
    const chipClasses = [...chip.matchAll(/className="([^"]+)"/g)]
      .map((match) => match[1]!.split(/\s+/))
      .filter((tokens) => tokens.includes('break-all'))
    expect(chipClasses).toHaveLength(2)
    for (const tokens of chipClasses) {
      expect(tokens).toEqual(expect.arrayContaining(['inline', 'whitespace-normal', 'break-all']))
      expect(tokens).not.toContain('inline-flex')
      expect(tokens).not.toContain('inline-block')
    }
    // 图标是用户要的那一半：图标 + 文件名，且对读屏隐藏（文字里已经有文件名）
    expect(chip).toContain('aria-hidden="true"')
  })

  it('可点击的文字仍支持 Tab 聚焦、Enter 和空格打开', () => {
    expect(chip).toContain('role="button"')
    expect(chip).toContain('tabIndex={0}')
    expect(chip).toContain("event.key === 'Enter' || event.key === ' '")
    expect(chip).toContain('event.preventDefault()')
    expect(chip).toContain('open.open(path)')
  })
})
