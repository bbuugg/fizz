// 仅读取 npm 的打包清单与文件，不执行插件代码。
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { Script } from 'node:vm'

const manifest = JSON.parse(readFileSync('plugin.json', 'utf8'))
const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
if (manifest.apiVersion !== 1 || !manifest.id || pkg.version !== manifest.version) {
  throw new Error('请检查插件 ID、apiVersion 和两个清单的版本号')
}
const result = JSON.parse(execFileSync(process.execPath, [process.env.npm_execpath,
  'pack', '--dry-run', '--ignore-scripts', '--json'], { encoding: 'utf8' }))
const pack = Array.isArray(result) ? result[0] : result[pkg.name]
const paths = new Set(pack.files.map(file => file.path))
for (const file of ['plugin.json', manifest.icon, manifest.entry, manifest.client.entry, 'src/server/index.ts', 'src/shared/types.ts', 'src/locales/index.ts', 'src/locales/zh.ts', 'src/locales/en.ts']) {
  if (!paths.has(file)) throw new Error('发布包缺少文件：' + file)
}
const code = readFileSync(manifest.client.entry, 'utf8')
new Script(code, { filename: manifest.client.entry })
if (!code.includes('window.__FIZZ_PLUGIN__(' + JSON.stringify(manifest.id) + ',')) {
  throw new Error('前端产物注册 ID 不一致，请重新构建')
}
console.log(manifest.id, manifest.version, paths.size + ' files')
