/**
 * 自定义构建配置：复用宿主 preset，额外注入 EmulatorJS（WASM 核心）的虚拟模块。
 *
 * 为什么把 EmulatorJS 的脚本 / 样式 / 核心全部内联进单文件 `client.js`：
 * 插件前端 bundle 由 `new Function` 执行，没有可用的相对 URL 去 fetch 资源；
 * 而玩法又要求离线可运行，不能依赖 `cdn.emulatorjs.org`。核心只有 1MB 左右，
 * base64 之后仍在客户端 bundle 的 10MB 上限内。
 *
 * 第三方资产固定在 `vendor/emulatorjs/`（版本 4.2.3，GPL-3.0，见同目录 LICENSE），
 * 不从 npm 安装是为了避开 `@emulatorjs/emulatorjs` 的 `optionalDependencies` 会把
 * 全部 40 多个模拟器核心一起拖下来。
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { defineConfig } from 'vite'
import { fizzPluginPreset } from '@fizz/plugin-sdk/vite'

const root = import.meta.dirname
const vendorRoot = join(root, 'vendor/emulatorjs')

function readText(rel) {
  return readFileSync(join(vendorRoot, rel), 'utf8')
}

function readBase64(path) {
  return readFileSync(path).toString('base64')
}

/** 与 EmulatorJS 的 `data/loader.js` 保持一致的加载顺序（不走 loader，避免相对路径请求）。 */
const EJS_SCRIPTS = [
  'src/emulator.js',
  'src/nipplejs.js',
  'src/shaders.js',
  'src/storage.js',
  'src/gamepad.js',
  'src/GameManager.js',
  'src/socket.io.min.js',
  'src/compression.js'
]

export function nesEmulatorAssetsPlugin() {
  const virtualId = 'virtual:nes-emulator-assets'
  const resolvedId = '\0' + virtualId
  return {
    name: 'fizz-nes-emulator-assets',
    resolveId(id) {
      if (id === virtualId) return resolvedId
      return null
    },
    load(id) {
      if (id !== resolvedId) return null
      const assets = {
        scripts: EJS_SCRIPTS.map(readText),
        css: readText('emulator.css'),
        locale: readText('zh-CN.json'),
        extract7z: readText('extract7z.js'),
        extractzip: readText('extractzip.js'),
        // fceumm 核心是 7z 压缩包，运行时由 EmulatorJS 自带 worker 解压；
        // 没有 WebGL2 报告时 EmulatorJS 固定选 legacy 版，这里两个文件名都指向它。
        coreBase64: readBase64(join(vendorRoot, 'fceumm-legacy-wasm.data')),
        report: readText('reports/fceumm.json')
      }
      return `export const emulatorAssets = ${JSON.stringify(assets)};`
    }
  }
}

export default defineConfig(async () => {
  const preset = await fizzPluginPreset({ root })
  return {
    ...preset,
    plugins: [...preset.plugins, nesEmulatorAssetsPlugin()]
  }
})
