/** 防回归：手机版使用独立的 PluginsTab，必须把当前插件的自定义设置面传给共享详情页。 */
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { PluginsTab } from './PluginsTab'

vi.mock('@fizz/agent-kit/shared/lib/language', () => ({ useT: () => (key: string) => key }))
vi.mock('@fizz/agent-kit/features/settings/navigation', () => ({ useSettingsNavigation: () => ({}) }))
vi.mock('@fizz/agent-kit/shared/components/PluginsPanel', () => ({
  PluginsPanel: ({ settingsPanels }: { settingsPanels?: ReactNode }) => settingsPanels ?? null
}))
vi.mock('@fizz/agent-kit/shared/lib/plugin-surfaces', () => ({
  usePluginSurfaces: () => [
    { pluginId: 'speech-local', placement: 'settings', id: 'models' },
    { pluginId: 'speech-local', placement: 'tab', id: 'standalone' },
    { pluginId: 'tts-local', placement: 'settings', id: 'voices' }
  ]
}))
vi.mock('@fizz/agent-kit/features/plugins/PluginClientSurface', () => ({
  PluginClientSurface: ({ id }: { id: string }) => `surface:${id}`
}))

describe('手机版插件设置', () => {
  it('只在详情中显示本插件的 settings 面', () => {
    const render = (subpage: string) => renderToStaticMarkup(createElement(PluginsTab, {
      app: {} as AgentApp, subpage, params: { pluginId: 'speech-local', section: '配置' }
    }))
    const detail = render('plugin')
    expect(detail).toContain('surface:models')
    expect(detail).not.toContain('surface:standalone')
    expect(detail).not.toContain('surface:voices')
    expect(render('plugin-section')).not.toContain('surface:')
  })
})
