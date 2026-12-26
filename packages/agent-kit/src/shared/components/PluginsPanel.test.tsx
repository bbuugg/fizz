/** 防回归：插件设置字段使用和系统设置相同的卡片行、控件与移动端触控尺寸。 */
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { PluginSettingView } from '@fizz/plugin'
import { PluginSettingsForm } from './PluginsPanel'

vi.mock('react', async (importOriginal) => {
  const react = await importOriginal<typeof import('react')>()
  return { ...react, useLayoutEffect: react.useEffect }
})

const settings: PluginSettingView[] = [
  { id: 'endpoint', type: 'string', title: '服务地址', description: '插件服务的地址', value: 'https://example.test' },
  { id: 'mode', type: 'select', title: '模式', description: '选择运行模式', value: 'auto', options: [{ value: 'auto', label: '自动' }] },
  { id: 'limit', type: 'number', title: '上限', value: 3, min: 0, max: 10, integer: true },
  { id: 'enabled', type: 'boolean', title: '启用', value: true },
  { id: 'token', type: 'string', title: '密钥', secret: true, hasValue: true }
]
const onSave = async (): Promise<void> => {}

describe('PluginSettingsForm', () => {
  it('使用设置页行布局：标题说明在左，控件在右，间距和触控尺寸一致', () => {
    const html = renderToStaticMarkup(<PluginSettingsForm settings={settings} onSave={onSave} />)
    expect(html).toContain('min-h-11')
    expect(html).toContain('text-sm')
    expect(html).toContain('text-xs leading-4 text-muted-foreground')
    expect(html).toContain('服务地址')
    expect(html).toContain('插件服务的地址')
    expect(html).toContain('模式')
    expect(html).toContain('role="switch"')
    expect(html).toContain('aria-haspopup="listbox"')
    expect(html).toContain('type="number"')
    expect(html).toContain('data-variant="muted"')
    expect(html).not.toMatch(/(?:^|\s)text-\[0\.625rem\](?:\s|")/)
  })

  it('密钥仍从空开始，保留清除入口和无障碍名称', () => {
    const html = renderToStaticMarkup(<PluginSettingsForm settings={settings} onSave={onSave} />)
    expect(html).toMatch(/<input(?=[^>]*type="password")(?=[^>]*aria-label="密钥")(?=[^>]*value="")[^>]*>/)
    expect(html).toContain('清除')
    expect(html).toContain('已设置（留空不改）')
  })

  it('所有扩展字段仍渲染在统一行卡片中，复杂值纵向展开', () => {
    const extended: PluginSettingView[] = [
      { id: 'multi', title: '多选', type: 'multiselect', options: [{ label: '甲', value: 'a' }], value: ['a'] },
      { id: 'percent', title: '比例', type: 'range', min: 0, max: 10, value: 4 },
      { id: 'paint', title: '颜色', type: 'color', value: '#112233' },
      { id: 'dir', title: '目录', type: 'path', pathKind: 'directory', value: '/tmp' },
      { id: 'plan', title: '计划', type: 'datetime', value: '2026-01-01T00:00:00.000Z' },
      { id: 'extra', title: 'JSON', type: 'json', value: { a: 1 } },
      { id: 'headers', title: '请求头', type: 'keyvalue', value: { X: '1' } },
      { id: 'long', title: '长文本', type: 'string', multiline: true, value: 'abc' },
      { id: 'ping', title: '测试连接', type: 'action', action: 'test' }
    ]
    const html = renderToStaticMarkup(<PluginSettingsForm settings={extended} onSave={onSave} />)
    for (const title of ['多选', '甲', '比例', '颜色', '#112233', '目录', '计划', 'JSON', '请求头', '长文本', '测试连接']) {
      expect(html).toContain(title)
    }
    expect(html).toContain('min-h-8')
    // 多行文本固定高度 + 内部滚动 + 可纵向拉伸（不被 field-sizing-content 撑开）
    expect(html).toContain('h-32')
    expect(html).toContain('overflow-y-auto')
    expect(html).toContain('resize-y')
    expect(html).toContain('field-sizing:fixed')
  })

  it('dependsOn 不满足时整行隐藏', () => {
    const withDependency: PluginSettingView[] = [
      { id: 'enabled', title: '开关', type: 'boolean', value: false },
      { id: 'detail', title: '仅开启时显示', type: 'string', dependsOn: { id: 'enabled', equals: true } }
    ]
    const hidden = renderToStaticMarkup(<PluginSettingsForm settings={withDependency} onSave={onSave} />)
    expect(hidden).not.toContain('仅开启时显示')
    const shown = renderToStaticMarkup(
      <PluginSettingsForm settings={[{ ...withDependency[0]!, value: true }, withDependency[1]!]} onSave={onSave} />
    )
    expect(shown).toContain('仅开启时显示')
  })
})
