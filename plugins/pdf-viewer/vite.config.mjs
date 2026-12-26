/**
 * 自定义构建配置：复用宿主 preset，并额外注入内联字体 / CMap 的虚拟模块。
 * `package.json` 的 `scripts.build` 触发这条路径（见 scripts/build-plugin-client.mjs 自定义构建）。
 */
import { defineConfig } from 'vite'
import { fizzPluginPreset } from '../../scripts/plugin-vite-preset.mjs'
import { pdfAssetsPlugin } from './scripts/pdf-assets-plugin.mjs'

export default defineConfig(async () => {
  const preset = await fizzPluginPreset({ root: import.meta.dirname })
  return {
    ...preset,
    plugins: [...preset.plugins, pdfAssetsPlugin()]
  }
})
