/**
 * 防回归：会话文件面板的文件夹右键 / 空白处要有「在终端中打开」，
 * 且容器型项目与虚拟工作区不能露出这个入口（容器内终端固定在 /workspace，开子目录会落错地方）。
 * 终端标签创建在 web/desktop 与手机壳各有一份实现，`cwd` 覆盖必须两边都认。
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('文件面板在终端中打开', () => {
  const panel = source('./FilesPanel.tsx')
  const tab = source('../chat/ConversationTab.tsx')

  it('文件夹菜单与空白处（根目录）菜单都通过 onOpenInTerminal 打开终端', () => {
    expect(panel).toContain('onOpenInTerminal?: (absoluteDir: string) => void')
    expect(panel).toContain("entry.type === 'dir' && onOpenInTerminal && fsSource?.absolutePath")
    expect(panel).toContain("label: t('在终端中打开')")
    expect(panel).toContain("handleOpenInTerminal('')")
  })

  it('会话接入按绝对路径新开终端，容器项目 / 虚拟工作区不传回调', () => {
    expect(tab).toContain('workspace?.container || !workspace?.path')
    expect(tab).toContain('openTerminalTabOf(key, undefined, undefined, undefined, { cwd: dir })')
  })

  it('web/desktop 与手机壳的终端创建都支持 cwd 覆盖', () => {
    const desktop = source('../../shell/app-provider.tsx')
    const mobile = source('../../../../../apps/mobile/src/app/app-provider.tsx')
    for (const provider of [desktop, mobile]) {
      expect(provider).toContain('options?: { cwd?: string }')
      expect(provider).toContain('cwd: options?.cwd || resolved.cwd')
    }
  })
})

/**
 * 防回归：文件面板的文件 / diff 标签条要和主区域标签条是同一套控件 ——
 * 主题化悬停 / 选中视觉、行尾刷新与关闭图标 + 渐变遮罩、溢出时的左右滚动箭头。
 * 两边各写一份迟早会漂，溢出检测与滚动统一走 `use-tab-scroll`。
 */
describe('文件标签条与主区域标签条对齐', () => {
  const panel = source('./FilesPanel.tsx')
  const header = source('../../shell/layout/panel-view/PanelGroupHeader.tsx')
  const tab = source('../../shared/components/PanelTab.tsx')

  it('文件标签沿用主区域的 workspace-tab 视觉与选中标记', () => {
    expect(panel).toContain('variant="tab"')
    expect(panel).toContain('workspace-tab app-no-drag')
    expect(panel).toContain('data-active={')
    expect(panel).toContain('data-focused={visible || undefined}')
    expect(tab).toContain("freeze && (showActions ? 'pe-14' : 'pe-7')")
    expect(tab).toContain('measureTrailingRoom')
    expect(tab).toContain('setFrozenWidth')
    expect(tab).toContain('var(--tab-bg')
  })

  it('溢出检测与左右滚动箭头和主区域共用同一份 hook', () => {
    expect(panel).toContain("from '@fizz/agent-kit/shared/hooks/use-tab-scroll'")
    expect(panel).toContain('useTabScroll(activeStripKey)')
    expect(panel).toContain('data-tab-scroll={direction}')
    expect(panel).toContain('data-tab-key={')
    expect(header).toContain("from '@fizz/agent-kit/shared/hooks/use-tab-scroll'")
  })
})
