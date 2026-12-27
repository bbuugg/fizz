// 防回归：目录新增工具后不能漏注册命令；动作必须指向本插件有效页面且能直接搜索到。
import { readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import { parsePluginPalette } from '../../../packages/contracts/src/plugin-palette'
import { searchPaletteTree } from '../../../packages/agent-kit/src/shared/lib/palette-data'
import manifest from '../plugin.json'
import pkg from '../package.json'
import { categories, tools, toolById, searchTools, titleOf } from './catalog'
const hostRequire = createRequire(new URL('../../../package.json', import.meta.url))
const { createElement } = hostRequire('react') as typeof import('react')
const { renderToStaticMarkup } = hostRequire('react-dom/server') as typeof import('react-dom/server')
const icons = hostRequire('lucide-react') as typeof import('lucide-react')

describe('toolbox catalogue and commands', () => {
  const providers = parsePluginPalette(manifest.client.palette, manifest.client.surfaces.map(surface => ({ ...surface, kind: 'view' as const, placement: 'tab' as const })))
  it('清单通过宿主协议校验且版本一致', () => {
    expect(providers).toHaveLength(1)
    expect(manifest.version).toBe(pkg.version)
  })
  it('实际页面、目录和命令一一对应，无重复或遗漏', () => {
    const pageIds = readdirSync(new URL('./pages/tools', import.meta.url), { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name).sort()
    const actions = providers[0]!.items!.flatMap(group => group.children ?? [])
    expect(tools).toHaveLength(56)
    expect(new Set(tools.map(tool => tool.id)).size).toBe(tools.length)
    expect(tools.map(tool => tool.id).sort()).toEqual(pageIds)
    expect(actions.map(action => action.id).sort()).toEqual(pageIds)
    expect(actions.every(action => action.kind === 'action' && action.action?.type === 'surface' && action.action.surfaceId === 'tool' && action.action.params?.tool === action.id)).toBe(true)
    expect(providers[0]!.items!.map(group => group.id)).toEqual(categories.map(category => category.id))
  })
  it('每项命令携带与工具标签同源的图标，搜索后仍保留', () => {
    const actions = providers[0]!.items!.flatMap(group => group.children ?? [])
    for (const tool of tools) {
      const Icon = (icons as unknown as Record<string, typeof icons.Wrench>)[tool.icon]!
      const svg = renderToStaticMarkup(createElement(Icon, { color: '#3b82f6', size: 24 }))
      const icon = `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`
      expect(actions.find(action => action.id === tool.id)?.icon).toBe(icon)
    }
    const result = searchPaletteTree(providers[0]!, { providerId: 'tools', query: 'JSON 格式化', path: [], limit: 50 })
    expect(result.items.find(item => item.id === 'json-formatter')?.icon).toBe(actions.find(action => action.id === 'json-formatter')?.icon)
  })
  it('根搜索可直达分类下的 JSON 工具，无需打开目录', () => {
    const result = searchPaletteTree(providers[0]!, { providerId: 'tools', query: 'JSON 格式化', path: [], limit: 50 })
    expect(result.items.some(item => item.id === 'json-formatter' && item.kind === 'action' && item.path.join('/') === 'development/json-formatter')).toBe(true)
  })
  it('在分类内只列对应工具', () => {
    const result = searchPaletteTree(providers[0]!, { providerId: 'tools', query: '', path: ['audio'], limit: 50 })
    expect(result.items.map(item => item.id)).toEqual(['audio-studio'])
  })
  it('中英文和 NFKC 规范化查询使用同一目录', () => {
    expect(searchTools('ＪＳＯＮ formatter').map(tool => tool.id)).toContain('json-formatter')
    expect(searchTools('图像 压缩').map(tool => tool.id)).toContain('image-compressor')
    expect(searchTools('JSON', 'audio')).toEqual([])
  })
  it('不接受路径穿越、未知 ID 或非字符串参数', () => {
    expect(toolById('../json-formatter')).toBeUndefined()
    expect(toolById('missing')).toBeUndefined()
    expect(toolById({ tool: 'json-formatter' })).toBeUndefined()
    expect(titleOf(toolById('json-formatter')!, 'en')).toBe('JSON Formatter')
  })
})
