/** 防回归：两类设置复用导航语义、焦点样式与禁用态，动作项不能伪装成详情入口。 */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Settings2, Trash2 } from 'lucide-react'
import { describe, expect, it } from 'vitest'
import { SettingsDetailHeader, SettingsNavList } from './settings-navigation'

const groups = [{ title: '项目', items: [
  { id: 'general', label: '常规', icon: Settings2 },
  { id: 'remove', label: '移除', icon: Trash2, tone: 'destructive' as const, action: () => {} }
] }]

describe('SettingsNavList', () => {
  it('分组使用列表与原生按钮，选中项提供当前页语义和共享焦点样式', () => {
    const html = renderToStaticMarkup(createElement(SettingsNavList, { groups, value: 'general', onSelect: () => {} }))
    expect(html).toContain('<ul>')
    expect(html).toContain('<li>')
    expect(html).toContain('aria-current="page"')
    expect(html).toContain('bg-primary-subtle')
    expect(html).toContain('focus-visible:outline-2')
    expect(html).not.toContain('role="tab')
    expect(html).not.toContain('lucide-chevron-right')
  })

  it('两级入口显示箭头，直接执行的动作不显示箭头也不占用选中态', () => {
    const html = renderToStaticMarkup(createElement(SettingsNavList, { groups, value: 'remove', drillDown: true, onSelect: () => {} }))
    expect(html.match(/lucide-chevron-right/g)).toHaveLength(1)
    expect(html).not.toContain('aria-current')
    expect(html).toContain('text-destructive')
  })

  it('分组卡片模式无边框，行间不画分隔线', () => {
    const html = renderToStaticMarkup(createElement(SettingsNavList, { groups, grouped: true, drillDown: true, onSelect: () => {} }))
    expect(html).toContain('rounded-xl bg-card')
    expect(html).not.toContain('border-border/60')
    expect(html).not.toContain('divide-y')
    expect(html).toContain('<section')
    expect(html).toContain('min-h-12')
    expect(html).toContain('data-settings-item="general"')
  })

  it('保存期间所有导航入口原生禁用', () => {
    const html = renderToStaticMarkup(createElement(SettingsNavList, { groups, disabled: true, onSelect: () => {} }))
    expect(html.match(/disabled=""/g)).toHaveLength(2)
  })
})

describe('SettingsDetailHeader', () => {
  it('返回按钮有名称且支持禁用；标题可程序化接收焦点，不增加 Tab 停靠', () => {
    const html = renderToStaticMarkup(createElement(SettingsDetailHeader, { title: '常规', backLabel: '返回项目设置', onBack: () => {}, disabled: true }))
    expect(html).toContain('aria-label="返回项目设置"')
    expect(html).toContain('disabled=""')
    expect(html).toMatch(/<h2[^>]*tabindex="-1"/)
    expect(html).toContain('hover:bg-transparent')
    expect(html).toContain('hover:text-foreground')
  })
})
