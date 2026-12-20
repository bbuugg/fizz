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
