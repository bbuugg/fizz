/** 防回归：入队时旧草稿不再占高、建议浮层的布局边界、发送关闭语音输入。源码约束不代替浏览器验收。 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * 读源码比对代码片段：**先归一化换行**。仓库在 Windows 上检出是 CRLF，直接按 `\n`
 * 断言会在本机全红（Linux CI 反而绿），与代码本身无关。
 */
const readSource = (file: URL): string => readFileSync(file, 'utf8').replace(/\r\n/g, '\n')

const source = readSource(new URL('./composer.tsx', import.meta.url))
const panelStart = source.indexOf('<PopoverContent', source.indexOf('</PopoverAnchor>'))
const panel = source.slice(panelStart, source.indexOf('</PopoverContent>', panelStart))
const files = readSource(new URL('./file-mentions.tsx', import.meta.url))

describe('入队时旧草稿与新队列不叠加占高', () => {
  it('在绘制前把清空后的草稿同步到 Tiptap，编辑器自身输入仍跳过回灌', () => {
    const sync = source.slice(0, source.indexOf('editor.commands.setContent(parseComposerDoc(value)'))
    const effect = sync.slice(sync.lastIndexOf('use', sync.lastIndexOf('if (!editor) return')))
    expect(effect).toContain('useLayoutEffect(')
    expect(effect).toContain('if (value === lastEmitted.current) return')
  })

  it('附件清空后立即卸载预览行，手动移除最后一张仍由 onLeave 启动折叠', () => {
    const tray = readSource(new URL('./dissolve/UploadTray.tsx', import.meta.url))
    expect(tray).toMatch(/if \(!hasItems\) return null/)
    expect(tray).not.toContain('prevCountRef')
    expect(tray.slice(tray.indexOf('onLeave={() =>'))).toContain("'pinned'")
  })
})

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

describe('输入卡片的底色跟随主题透明度', () => {
  it('用 surface-2 的玻璃面板外框，不钉死实色 --popover', () => {
    expect(source).toContain('GLASS_SURFACE_PANEL_CLASS')
    expect(source).not.toContain('GLASS_PANEL_CLASS')
    const card = source.slice(source.indexOf('{...lens}'), source.indexOf('onDragEnter'))
    expect(card).toContain('GLASS_SURFACE_PANEL_CLASS')
    expect(card).not.toContain('bg-popover')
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
    expect(panel).toContain('finalFocus={false}')
    expect(panel).toContain('flex-col gap-0 overflow-hidden')
    expect(panel).toContain('min-h-0 flex-1 overflow-y-auto overscroll-contain')
    expect(panel).toContain('<FileMentionList')
    expect(files).toContain('relative min-h-0 flex-1 overflow-y-auto overscroll-contain')
  })
})
