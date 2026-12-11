/** 防回归：@ 文件与 / 命令共用浮层须按锚点可用空间收缩并让出标题栏，只在列表内部滚动。源码约束不代替浏览器布局验收。 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = readFileSync(new URL('./composer.tsx', import.meta.url), 'utf8')
const panel = source.slice(source.indexOf('{(paletteVisible || mentionOpen) && ('), source.indexOf('</PopoverContent>', source.indexOf('{(paletteVisible || mentionOpen) && (')))
const files = readFileSync(new URL('./file-mentions.tsx', import.meta.url), 'utf8')

describe('composer suggestion panel bounds', () => {
  it('limits the shared popup to available space below the titlebar', () => {
    expect(panel).toContain('max-h-[min(16rem,max(0px,calc(var(--available-height,calc(100dvh_-_1rem))_-_var(--app-titlebar-height,0px))))]')
    expect(panel).not.toContain('max-h-64')
    expect(panel).toContain('side="top"')
  })

  it('preserves editor focus and scrolls only the shrinking inner lists', () => {
    expect(panel).toContain('initialFocus={false}')
    expect(panel).toContain('flex-col gap-0 overflow-hidden')
    expect(panel).toContain('min-h-0 flex-1 overflow-y-auto overscroll-contain')
    expect(panel).toContain('<FileMentionList')
    expect(files).toContain('relative min-h-0 flex-1 overflow-y-auto overscroll-contain')
  })
})
