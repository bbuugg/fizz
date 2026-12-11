/**
 * 防回归：三端默认允许选择界面文字，不再依靠 data-selectable / 正文容器白名单。
 * 只静态检查自有样式和文字组件，不覆盖 xterm / Monaco 自己的选区模型、拖拽手柄与终端虚拟按键。
 * diff 正文可选、行号 / 增删号不可选的细粒度规则由 DiffRows.test.tsx 静态渲染覆盖。
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('全局文字选择', () => {
  it.each(['./styles.css', '../../desktop/src/renderer/styles.css', '../../mobile/src/styles.css'])('%s 默认允许选中，不保留内容白名单', (path) => {
    const css = source(path).replace(/\/\*[\s\S]*?\*\//g, '')
    expect(css).toMatch(/\bbody\s*\{[^}]*\buser-select:\s*text\s*;/)
    expect(css).not.toMatch(/\buser-select:\s*none\s*;/)
    expect(css).not.toContain('[data-selectable]')
    expect(css).not.toMatch(/\*\s*\{[^}]*\buser-select:/)
  })

  it.each([
    'label', 'context-menu', 'dropdown-menu', 'menubar', 'command', 'select', 'combobox',
    'input-group', 'native-select', 'avatar', 'sidebar', 'kbd', 'calendar', 'questionnaire', 'picker-panel',
  ])('%s 不再单独禁止选择文字', (name) => {
    expect(source(`../../../packages/ui/src/${name}.tsx`).includes('select-none')).toBe(false)
  })

  it.each([
    'features/file-manager/FileManagerPanel.tsx', 'features/chat/ModelPicker.tsx',
    'shared/ai-elements/code-block.tsx', 'shared/ai-elements/prompt-input.tsx',
  ])('%s 的可见内容不再禁选', (path) => {
    expect(source(`../../../packages/agent-kit/src/${path}`).includes('select-none')).toBe(false)
  })

  it('可拖拽分组标题只在实际拖动期间禁选，不在空闲时禁选文字', () => {
    const header = source('../../../packages/agent-kit/src/shared/components/StackedSections.tsx')
    expect(header).not.toContain('draggable && "touch-none select-none')
    expect(header).toContain('dragging && "cursor-grab select-none')
  })
})
