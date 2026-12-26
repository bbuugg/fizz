/**
 * Vite 虚拟模块 `virtual:pdfjs-assets`：把 pdfjs-dist 的 CMap（CJK 等字符映射）与
 * 标准字体（Foxit / Liberation）以 base64 内联进插件单文件 bundle。
 *
 * 为什么必须内联：插件 `client.js` 是 `new Function` 执行的单文件，没有可用的相对 URL
 * 去 fetch 资源；Edge 等浏览器又可能禁用原生 PDF 查看器，所以字体 / CMap 不能依赖外部文件。
 * 运行时由 `client.tsx` 的自定义 CMapReaderFactory / StandardFontDataFactory 按需解码。
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)

export function pdfAssetsPlugin() {
  const virtualId = 'virtual:pdfjs-assets'
  const resolvedId = '\0' + virtualId
  return {
    name: 'fizz-pdf-viewer-assets',
    resolveId(id) {
      if (id === virtualId) return resolvedId
      return null
    },
    load(id) {
      if (id !== resolvedId) return null
      const pdfjsDir = dirname(require.resolve('pdfjs-dist/package.json'))
      const cmapsDir = join(pdfjsDir, 'cmaps')
      const fontsDir = join(pdfjsDir, 'standard_fonts')
      const cmaps = {}
      for (const name of readdirSync(cmapsDir).sort()) {
        if (!name.endsWith('.bcmap')) continue
        cmaps[name.slice(0, -'.bcmap'.length)] = readFileSync(join(cmapsDir, name)).toString('base64')
      }
      const standardFonts = {}
      for (const name of readdirSync(fontsDir).sort()) {
        const full = join(fontsDir, name)
        if (!statSync(full).isFile()) continue
        if (!/\.(pfb|ttf)$/i.test(name)) continue
        standardFonts[name] = readFileSync(full).toString('base64')
      }
      return [
        `export const cmaps = ${JSON.stringify(cmaps)};`,
        `export const standardFonts = ${JSON.stringify(standardFonts)};`
      ].join('\n')
    }
  }
}
