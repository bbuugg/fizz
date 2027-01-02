/**
 * 统一 `@streamdown/code` 与项目其余代码的 Shiki 版本。
 *
 * `@streamdown/code@1.x` 声明 `shiki: ^3.19.0`，而项目直接用 `shiki@4.x`，
 * npm 因此在 `node_modules/@streamdown/code/node_modules/shiki` 装了第二份。
 * 两份 Shiki 各自 `import { bundledLanguages } from 'shiki'`，Rollup 会把
 * 300+ 个语言语法 chunk 完整打两遍，渲染产物凭空多出 ~9 MiB。
 *
 * 只在 `@streamdown/code` 作为 importer 时把它的 `shiki` / `shiki/*` 解析
 * 到仓库根（v4），不动依赖树、也不影响其他包的解析；v4 仍导出
 * `bundledLanguages` / `bundledLanguagesInfo` / `createHighlighter` /
 * `createJavaScriptRegexEngine`，与 `@streamdown/code` 的用法兼容。
 */
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT_PACKAGE = resolve(fileURLToPath(new URL('..', import.meta.url)), 'package.json')

export function dedupeShiki() {
  return {
    name: 'fizz-dedupe-shiki',
    enforce: 'pre',
    async resolveId(source, importer) {
      if (!importer?.includes('@streamdown/code')) return null
      if (source !== 'shiki' && !source.startsWith('shiki/')) return null
      return (await this.resolve(source, ROOT_PACKAGE, { skipSelf: true })) ?? null
    }
  }
}
