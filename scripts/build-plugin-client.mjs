/** 批量构建内置插件。普通插件和自定义 Vite 配置共用 SDK 的公开入口。 */
import { execSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { build } from 'vite'
import { fizzPluginPreset, validateBundle } from '@fizz/plugin-sdk/vite'

async function buildOne(dir) {
  const root = resolve(dir)
  const file = join(root, 'package.json')
  const pkg = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null
  if (pkg?.scripts?.build) {
    // 如 pdf-viewer：在 SDK preset 上追加插件自己的资源处理。
    execSync('npm run build', { cwd: root, stdio: 'inherit' })
    validateBundle(join(root, 'client.js'), dir)
    return
  }
  if (!['client.tsx', 'client.ts', 'client.jsx'].some(name => existsSync(join(root, name)))) return
  await build({ ...await fizzPluginPreset({ root }), configFile: false })
}

const dirs = process.argv.slice(2)
const targets = dirs.length ? dirs : readdirSync('plugins', { withFileTypes: true })
  .filter(item => item.isDirectory())
  .map(item => join('plugins', item.name))
for (const dir of targets) {
  try {
    await buildOne(dir)
  } catch (err) {
    console.error(`${dir} 构建失败：${err instanceof Error ? err.message : String(err)}`)
    process.exitCode = 1
  }
}
