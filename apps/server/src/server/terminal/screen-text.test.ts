/**
 * 防回归：worker 结果通知里不能出现 CLI agent TUI 反复重绘留下的终端残影
 * （重复的分隔线、spinner 状态行），应取渲染后的最终屏幕文本。
 */
import { describe, expect, it } from 'vitest'
import { cleanTerminalResultText, readTerminalBufferText } from './screen-text'

function fakeTerminal(lines: Array<{ text: string; isWrapped?: boolean }>) {
  return {
    buffer: {
      active: {
        length: lines.length,
        getLine: (y: number) => {
          const line = lines[y]
          if (!line) return undefined
          return {
            isWrapped: line.isWrapped === true,
            translateToString: () => line.text
          }
        }
      }
    }
  }
}

describe('readTerminalBufferText', () => {
  it('读取渲染后的屏幕并折叠自动换行与首尾空白行', () => {
    const text = readTerminalBufferText(
      fakeTerminal([
        { text: '' },
        { text: '结果：' },
        { text: 'hello ' },
        { text: 'world', isWrapped: true },
        { text: '' },
        { text: '' }
      ])
    )
    expect(text).toBe('结果：\nhello world')
  })
})

describe('cleanTerminalResultText', () => {
  it('去掉 TUI 重绘残影行与进度行覆盖内容', () => {
    const raw = [
      '结果：',
      '────────────────────────────────────────',
      '─────  ⋮ Working',
      '进度 10%\r进度 100%',
      'king',
      '─────  ⋮ Working',
      ''
    ].join('\n')
    expect(cleanTerminalResultText(raw)).toBe('结果：\n进度 100%\nking')
  })

  it('压缩连续空行与控制字符', () => {
    const raw = '\u001b[32m好的\u001b[0m\r\n\r\n\r\n第二行\u0007'
    expect(cleanTerminalResultText(raw)).toBe('好的\n\n第二行')
  })
})
