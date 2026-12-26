/** 防回归：手机版目录选择必须是底部抽屉，不能继续套命令面板外壳；桌面端保持命令面板式弹窗。 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = readFileSync(new URL('./ServerDirPicker.tsx', import.meta.url), 'utf8')

describe('ServerDirPicker mobile drawer', () => {
  it('手机宽度走 Drawer 而不是 CommandDialog', () => {
    expect(source).toContain("from '@fizz/ui/drawer'")
    expect(source).toContain('function MobileDirPickerDrawer')
    expect(source).toContain('<DrawerContent')
    expect(source).toMatch(/if \(isMobile\) \{\s*return \(\s*<MobileDirPickerDrawer/)
  })

  it('桌面端保留命令面板式目录浏览', () => {
    expect(source).toContain('<CommandDialog')
    expect(source).toContain('<DirectoryBrowser')
  })
})
