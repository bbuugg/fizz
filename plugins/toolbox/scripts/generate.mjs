/** 从唯一目录生成静态发现清单和懒初始化入口；构建不依赖原站路径或网络。 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
const root = fileURLToPath(new URL('../', import.meta.url))
// 与宿主 Lucide 共用同一 React，不能误用插件私有 node_modules 中的另一份 ReactDOM。
const hostRequire = createRequire(new URL('../../../package.json', import.meta.url))
const { createElement } = hostRequire('react')
const { renderToStaticMarkup } = hostRequire('react-dom/server')
const icons = hostRequire('lucide-react')
const { categories, tools } = JSON.parse(readFileSync(resolve(root, 'src/catalog.json'), 'utf8'))
const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'))
const ids = new Set()
for (const tool of tools) {
  if (!/^[a-z][a-z0-9-]*$/.test(tool.id) || ids.has(tool.id)) throw new Error(`无效或重复的工具 ID：${tool.id}`)
  ids.add(tool.id)
  if (!categories.some(category => category.id === tool.category)) throw new Error(`未知分类：${tool.category}`)
  if (!existsSync(resolve(root, `src/pages/tools/${tool.id}/index.tsx`))) throw new Error(`缺少页面：${tool.id}`)
}
const toolIcon = name => {
  const Icon = icons[name]
  if (!Icon) throw new Error(`未知工具图标：${name}`)
  // 独立图片不能继承宿主 currentColor；固定蓝色在浅 / 深色背景均可辨认。
  const svg = renderToStaticMarkup(createElement(Icon, { color: '#3b82f6', size: 24 }))
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`
}
const items = categories.map(category => ({
  id: category.id, title: category.title, kind: 'page', children: tools.filter(tool => tool.category === category.id).map(tool => ({
    id: tool.id, title: tool.title, icon: toolIcon(tool.icon), description: tool.description, keywords: [...new Set([tool.title, tool.enTitle, category.title, category.enTitle, ...tool.keywords])],
    kind: 'action', action: { type: 'surface', surfaceId: 'tool', params: { tool: tool.id } },
  })),
}))
const en = {
  name: 'Toolbox', description: '56 local browser utilities for development, text, images, audio and everyday calculations.',
  'surface.main.title': 'Toolbox', 'surface.tool.title': 'Tool',
  'palette.tools.title': 'Toolbox', 'palette.tools.description': 'Browse or search local utilities',
}
for (const category of categories) {
  en[`palette.tools.item.${category.id}.title`] = category.enTitle
  for (const tool of tools.filter(tool => tool.category === category.id)) {
    en[`palette.tools.item.${category.id}/${tool.id}.title`] = tool.enTitle
    en[`palette.tools.item.${category.id}/${tool.id}.description`] = `Open ${tool.enTitle}`
  }
}
const manifest = {
  id: 'toolbox', name: '工具箱', version: pkg.version, apiVersion: 1, entry: 'index.ts', runtime: 'host', activationEvents: [], icon: 'icon.svg',
  description: '56 个本地浏览器工具：开发调试、文本转换、图像、音视频与生活计算，支持命令面板搜索直达。',
  client: { entry: 'client.js', surfaces: [
    { kind: 'view', id: 'main', title: '工具箱', placement: 'tab', order: 0 },
    { kind: 'view', id: 'tool', title: '工具', placement: 'tab', order: 10 },
  ], palette: [{ id: 'tools', title: '工具箱', description: '浏览或搜索本地工具', keywords: ['toolbox', 'utilities', '工具'], items }] },
  i18n: { en },
}
writeFileSync(resolve(root, 'plugin.json'), `${JSON.stringify(manifest, null, 2)}\n`)
const imports = tools.map(tool => `  ${JSON.stringify(tool.id)}: () => import('./pages/tools/${tool.id}/index'),`).join('\n')
writeFileSync(resolve(root, 'src/pages.ts'), `/* 由 scripts/generate.mjs 从 catalog.json 生成，不手改。 */\nimport { lazy, type ComponentType } from 'react'\nexport const pageLoaders: Record<string, () => Promise<{ default: ComponentType }>> = {\n${imports}\n}\nexport const pages = Object.fromEntries(Object.entries(pageLoaders).map(([id, load]) => [id, lazy(load)]))\n`)
console.log(`toolbox: generated ${tools.length} commands in ${categories.length} categories`)
