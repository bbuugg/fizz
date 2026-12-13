/** 防回归：建议浮层的布局边界，以及所有发送入口都必须关闭语音输入。源码约束不代替浏览器验收。 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = readFileSync(new URL('./composer.tsx', import.meta.url), 'utf8')
const panel = source.slice(source.indexOf('{(paletteVisible || mentionOpen) && ('), source.indexOf('</PopoverContent>', source.indexOf('{(paletteVisible || mentionOpen) && (')))
const files = readFileSync(new URL('./file-mentions.tsx', import.meta.url), 'utf8')

describe('composer stops voice input on send', () => {
  it('回车、发送按钮与发送菜单共用关麦后的提交入口', () => {
    expect(source).toContain('const submit = (): void => {\n    voiceStartedByShortcutRef.current = false\n    voice.cancel()\n    onSubmit()\n  }')
    expect(source).toContain('event.preventDefault()\n        submit()')
    expect(source).toContain('onClick={showStop ? onCancel : submit}')
    expect(source).toContain('onSelect={submit}')
  })

  it('放入队列也关闭麦克风，但不改停止本轮的行为', () => {
    expect(source).toContain('const enqueue = (): void => {\n    voiceStartedByShortcutRef.current = false\n    voice.cancel()\n    onEnqueue?.()\n  }')
    expect(source).toContain('onSelect={enqueue}')
    expect(source).toContain('onClick={showStop ? onCancel : submit}')
  })
})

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
