/** 防回归：项目设置内的插件配置在宽视口也保持单列；全局配置保留原有响应式排版与密钥保护。 */
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { PluginSettingView } from '@fizz/plugin'
import { PluginSettingsForm } from './PluginsPanel'

vi.mock('react', async (importOriginal) => {
  const react = await importOriginal<typeof import('react')>()
  return { ...react, useLayoutEffect: react.useEffect }
})

const settings: PluginSettingView[] = [
  { id: 'endpoint', type: 'string', title: '服务地址', value: 'https://example.test' },
  { id: 'mode', type: 'select', title: '模式', value: 'auto', options: [{ value: 'auto', label: '自动' }] },
  { id: 'enabled', type: 'boolean', title: '启用', value: true },
  { id: 'token', type: 'string', title: '密钥', secret: true, hasValue: true }
]
const onSave = async (): Promise<void> => {}

describe('PluginSettingsForm', () => {
  it('项目设置的单列表单不随视口变宽变成左右两列', () => {
    const html = renderToStaticMarkup(<PluginSettingsForm stacked settings={settings} onSave={onSave} />)
    expect(html).not.toContain('sm:flex-row')
    expect(html).not.toContain('sm:w-52')
    expect(html).not.toContain('sm:w-40')
    expect(html).toContain('服务地址')
    expect(html).toContain('模式')
  })
  it('独立配置弹窗保留原来的响应式宽度', () => {
    const html = renderToStaticMarkup(<PluginSettingsForm settings={settings} onSave={onSave} />)
    expect(html).toContain('sm:flex-row')
    expect(html).toContain('sm:w-52')
    expect(html).toContain('sm:w-40')
  })
  it('密钥输入从空开始，并保留清除入口和无障碍名称', () => {
    const html = renderToStaticMarkup(<PluginSettingsForm stacked settings={settings} onSave={onSave} />)
    expect(html).toMatch(/<input(?=[^>]*type="password")(?=[^>]*aria-label="密钥")(?=[^>]*value="")[^>]*>/)
    expect(html).toContain('清除')
    expect(html).toContain('已设置（留空不改）')
  })
})
