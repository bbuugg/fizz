/**
 * 插件工具渲染扩展注册表：宿主只按 `toolPluginId` 查视图，不做工具名硬编码。
 *
 * 防的是：注册的 summary / title 不生效、插件卸载后残留、standalone 判定失效。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { setLanguage } from '@fizz/i18n'
import {
  isStandalonePluginTool,
  pluginToolSummaryOf,
  pluginToolTitleOf,
  registerPluginToolViews,
  unregisterPluginToolViews
} from './plugin-tool-views'
import { toolCardHead } from './parts'

const messages = {
  zh: { '执行计划': '执行计划' },
  en: { '执行计划': 'Plan' }
}

afterEach(() => {
  unregisterPluginToolViews('demo-plugin')
})

describe('plugin-tool-views · 注册与查询', () => {
  it('按 toolPluginId + 工具名命中标题 / 摘要 / 独立展示', () => {
    setLanguage('zh')
    registerPluginToolViews(
      'demo-plugin',
      {
        todowrite: {
          standalone: true,
          title: (ctx) => ctx.i18n.t('执行计划'),
          summary: (ctx) => `${Array.isArray(ctx.output) ? ctx.output.length : 0} items`,
          render: () => null
        }
      },
      messages
    )
    const part = {
      toolPluginId: 'demo-plugin',
      toolName: 'todowrite',
      input: {},
      output: [{ content: 'a', status: 'pending' }]
    }
    expect(pluginToolSummaryOf(part)).toBe('1 items')
    expect(pluginToolTitleOf(part)).toBe('执行计划')
    expect(isStandalonePluginTool(part)).toBe(true)
    const head = toolCardHead({
      type: 'tool-call',
      toolCallId: 't1',
      toolName: 'todowrite',
      input: {},
      output: part.output,
      toolPluginId: 'demo-plugin'
    })
    expect(head.title).toBe('执行计划')
    expect(head.detail).toBe('1 items')
  })

  it('没有 toolPluginId / 插件已卸载时一律回落为空，不按工具名猜', () => {
    registerPluginToolViews('demo-plugin', {
      todowrite: { standalone: true, summary: () => '1 items' }
    })
    expect(pluginToolSummaryOf({ toolName: 'todowrite', input: {}, output: [] })).toBeUndefined()
    expect(isStandalonePluginTool({ toolName: 'todowrite' })).toBe(false)

    unregisterPluginToolViews('demo-plugin')
    const part = { toolPluginId: 'demo-plugin', toolName: 'todowrite', input: {}, output: [] }
    expect(pluginToolSummaryOf(part)).toBeUndefined()
    expect(isStandalonePluginTool(part)).toBe(false)
  })
})
