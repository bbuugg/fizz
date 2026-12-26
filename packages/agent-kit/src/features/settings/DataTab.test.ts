/** 防回归：目录与导入 / 导出共用「数据与存储」入口，数据传输不再由壳层单独维护。 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')

describe('数据设置入口统一', () => {
  it('设置分组只注册数据与存储入口，并在同一页显示目录与数据传输设置', () => {
    const sections = read('./sections.ts')
    const content = read('./SettingsContent.tsx')
    const dataTab = read('./DataTab.tsx')
    expect(sections).toContain("id: 'data'")
    expect(sections).toContain("label: t('数据与存储')")
    expect(sections).not.toContain("id: 'storage'")
    expect(content).toContain("tab === 'data' && <DataTab app={app} />")
    expect(dataTab).toContain('<StorageSettingsGroup app={app} />')
  })

  it('web 左下角菜单不再包含导入导出入口', () => {
    const menu = read('../../shell/layout/SidebarMenu.tsx')
    expect(menu).not.toContain('DataTransferDialog')
    expect(menu).not.toContain("tr('导入 / 导出')")
    expect(menu).not.toContain("tr('导出数据…')")
    expect(menu).not.toContain('setTransfer')
  })

  it('手机壳与扩展壳不再各自维护数据设置或对话框', () => {
    for (const file of ['../../../../../apps/mobile/src/app/SettingsPage.tsx', '../../../../../apps/extension/src/app/SettingsPage.tsx']) {
      const source = read(file)
      expect(source).not.toContain('DataTransferDialog')
      expect(source).not.toContain("title: tr('数据')")
    }
  })
})
