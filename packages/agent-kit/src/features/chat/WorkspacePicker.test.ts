/** 防回归：工作区入口复用真实徽标；标题胶囊保留高于文字的白边贴纸与居中布局。源码约束不代替浏览器验证。 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = readFileSync(new URL('./WorkspacePicker.tsx', import.meta.url), 'utf8')
const inline = source.slice(source.indexOf('<span ref={iconRef}'), source.indexOf('{/* 文字层'))
const pill = source.slice(source.indexOf('/* 手写 button'), source.indexOf('</PopoverTrigger>'))
const list = source.slice(source.indexOf('<WorkspacePickerList'))

describe('workspace picker icon contracts', () => {
  it('renders list icons from the workspace name and uploaded icon', () => {
    expect(list).toContain('iconOf={(workspace) => <WorkspaceBadge name={workspace.name} iconData={workspace.iconData} />}')
  })

  it('renders the inline selection badge while retaining an empty folder state', () => {
    expect(inline).toContain('current ? (')
    expect(inline).toContain('<WorkspaceBadge name={current.name} iconData={current.iconData}')
    expect(inline).toContain('<Folder ')
  })

  it('frames the inline badge as a full-window sticker without enlarging the pill', () => {
    expect(inline).toContain('size-[1.354em]')
    expect(inline).toContain('bg-white')
    expect(inline).toContain("padding: '0.075em'")
    expect(inline).toContain('shadow-sm')
    expect(inline).toContain('rounded-[inherit] text-[0.62em]')
    expect(source).toContain("style={{ height: '1.333em' }}")
  })

  it('centers the icon and optically trimmed label in the same token height', () => {
    const text = source.slice(source.indexOf('{/* 文字层'), source.indexOf('/* 手写 button'))
    expect(text).toContain('inset-y-0 flex items-center')
    expect(text).toContain('[text-box:trim-both_cap_alphabetic]')
    expect(text).toContain('inline-block text-[0.85em]')
    expect(text.slice(text.indexOf('ref={textRef}'), text.indexOf("style={{ left:"))).not.toContain('text-[0.85em]')
  })

  it('手机宽度的工作区选择走底部抽屉，而不是 Popover', () => {
    expect(source).toContain('drawer={isMobile}')
    expect(source).toContain("drawerTitle={t('选择工作区')}")
  })

  it('renders the pill selection badge while retaining an empty folder state', () => {
    expect(pill).toContain('current ? (')
    expect(pill).toContain('<WorkspaceBadge name={current.name} iconData={current.iconData}')
    expect(pill).toContain('<FolderOpen ')
  })
})
