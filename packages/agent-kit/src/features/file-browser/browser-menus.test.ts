/**
 * 防回归：独立文件管理器的文件夹右键 / 空白处要能「在终端中打开」，
 * 目录路径由 FileBrowser 透传，由 FileManagerPanel 开主区域本机终端。
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('文件管理器在终端中打开', () => {
  const menus = source('./browser-menus.tsx')
  const browser = source('./file-browser.tsx')
  const manager = source('../file-manager/FileManagerPanel.tsx')

  it('文件夹菜单与空白处菜单都提供入口', () => {
    expect(menus).toContain('entry.isDir && onOpenInTerminal')
    expect(menus).toContain("t('在终端中打开')")
    expect(menus).toContain('onOpenInTerminal?: () => void')
  })

  it('FileBrowser 把目录绝对路径传给宿主', () => {
    expect(browser).toContain('onOpenInTerminal?: (dirPath: string) => void')
    expect(browser).toContain('onOpenInTerminal(entry.path)')
    expect(browser).toContain('onOpenInTerminal(browser.path)')
  })

  it('文件管理器用本机终端标签打开所选目录', () => {
    expect(manager).toContain('openLocalTerminalTab({ cwd: dir, shellId: terminalShellId })')
  })
})
