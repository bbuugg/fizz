/**
 * 粘贴折叠的判据与预览（见 `paste-block.ts`）。
 *
 * 防的回归：
 * - 短粘贴也被折成卡片（用户把正文打进去，却要先展开才能改一个字）；
 * - CRLF / 末尾空行原样进围栏（草稿往返后块里凭空多一行）；
 * - 卡片标题取到空行（贴进来的是空行开头的日志，标题整行空白）。
 */
import { describe, expect, it } from 'vitest'
import {
  PASTE_BLOCK_MIN_CHARS,
  PASTE_BLOCK_MIN_LINES,
  normalizePasteText,
  pasteBlockOf,
  pastePreviewOf,
  pasteStatsOf,
  shouldCollapsePaste
} from './paste-block'

describe('shouldCollapsePaste', () => {
  it('短文本不折（含空行也不折）', () => {
    expect(shouldCollapsePaste('你好')).toBe(false)
    expect(shouldCollapsePaste('a\n\nb')).toBe(false)
    // 纯空白压根不算内容
    expect(shouldCollapsePaste('\n\n  \n')).toBe(false)
  })

  it('正好到字符阈值就折（含单行长文本）', () => {
    expect(shouldCollapsePaste('x'.repeat(PASTE_BLOCK_MIN_CHARS - 1))).toBe(false)
    expect(shouldCollapsePaste('x'.repeat(PASTE_BLOCK_MIN_CHARS))).toBe(true)
    expect(shouldCollapsePaste('{"a":1}'.repeat(200))).toBe(true)
  })

  it('行数到阈值也折（每行都很短）', () => {
    const text = Array.from({ length: PASTE_BLOCK_MIN_LINES }, (_, i) => `${i}`).join('\n')
    expect(shouldCollapsePaste(text)).toBe(true)
    expect(shouldCollapsePaste(text.replace(/\n\d+$/, ''))).toBe(false)
  })

  it('CRLF 不影响行数统计', () => {
    const text = Array.from({ length: PASTE_BLOCK_MIN_LINES }, () => 'ab').join('\r\n')
    expect(shouldCollapsePaste(text)).toBe(true)
  })
})

describe('normalizePasteText', () => {
  it('CRLF → LF，末尾空行去掉，段内缩进与空行保留', () => {
    expect(normalizePasteText('  a\r\n\r\n\tb\r\n\r\n')).toBe('  a\n\n\tb')
  })
})

describe('pasteBlockOf', () => {
  it('够长才成块，文本已归一', () => {
    expect(pasteBlockOf('短')).toBeNull()
    const block = pasteBlockOf('x'.repeat(PASTE_BLOCK_MIN_CHARS) + '\r\n')
    expect(block).toEqual({
      type: 'paste',
      attrs: { text: 'x'.repeat(PASTE_BLOCK_MIN_CHARS) }
    })
  })
})

describe('pastePreviewOf', () => {
  it('取第一个非空行、压成一行、超长省略', () => {
    expect(pastePreviewOf('\n\n  这是   第一行\n第二行')).toBe('这是 第一行')
    expect(pastePreviewOf('a'.repeat(200))).toHaveLength(81)
    expect(pastePreviewOf('a'.repeat(200000))).toHaveLength(81)
    expect(pasteStatsOf('a\n'.repeat(200000))).toEqual({ lines: 200001, chars: 400000 })
    expect(pastePreviewOf('')).toBe('')
  })
})

describe('pasteStatsOf', () => {
  it('行数从 1 起，空文本是 0', () => {
    expect(pasteStatsOf('a\nb')).toEqual({ lines: 2, chars: 3 })
    expect(pasteStatsOf('')).toEqual({ lines: 0, chars: 0 })
  })
})
