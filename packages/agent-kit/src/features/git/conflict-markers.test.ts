/** 冲突标记解析与逐块采用的回归：行号 / diff3 base 段 / 换行风格错了都会把结果改坏 */
import { describe, expect, it } from 'vitest'
import { applyConflictChoice, parseConflictBlocks } from './conflict-markers'

const TEXT = ['a', '<<<<<<< HEAD', 'x', '=======', 'y', '>>>>>>> feature', 'b'].join('\n')

describe('conflict-markers', () => {
  it('解析出冲突块的范围与两侧内容', () => {
    expect(parseConflictBlocks(TEXT)).toEqual([
      { startLine: 2, endLine: 6, ours: ['x'], theirs: ['y'] }
    ])
  })

  it('按选择替换整块且保留前后文', () => {
    const [block] = parseConflictBlocks(TEXT)
    expect(applyConflictChoice(TEXT, block, 'ours')).toBe(['a', 'x', 'b'].join('\n'))
    expect(applyConflictChoice(TEXT, block, 'theirs')).toBe(['a', 'y', 'b'].join('\n'))
    expect(applyConflictChoice(TEXT, block, 'both')).toBe(['a', 'x', 'y', 'b'].join('\n'))
  })

  it('忽略 diff3 风格的共同祖先段', () => {
    const text = ['<<<<<<< ours', 'x', '||||||| base', 'old', '=======', 'y', '>>>>>>> theirs'].join('\n')
    expect(parseConflictBlocks(text)).toEqual([{ startLine: 1, endLine: 7, ours: ['x'], theirs: ['y'] }])
  })

  it('多个冲突块各自独立、未闭合的标记不算块', () => {
    const second = ['<<<<<<< HEAD', 'p', '=======', 'q', '>>>>>>> other'].join('\n')
    const text = `${TEXT}\n${second}\n<<<<<<< broken\nstill open`
    const blocks = parseConflictBlocks(text)
    expect(blocks).toHaveLength(2)
    expect(blocks[1]).toEqual({ startLine: 8, endLine: 12, ours: ['p'], theirs: ['q'] })
    const fixed = applyConflictChoice(text, blocks[1], 'theirs')
    expect(fixed).toContain('q')
    expect(fixed).toContain('<<<<<<< broken')
  })

  it('保留 CRLF 换行', () => {
    const text = 'a\r\n<<<<<<< HEAD\r\nx\r\n=======\r\ny\r\n>>>>>>> feature\r\nb'
    const [block] = parseConflictBlocks(text)
    expect(applyConflictChoice(text, block, 'ours')).toBe('a\r\nx\r\nb')
  })

  it('没有冲突标记时返回空数组', () => {
    expect(parseConflictBlocks('plain text')).toEqual([])
  })
})
