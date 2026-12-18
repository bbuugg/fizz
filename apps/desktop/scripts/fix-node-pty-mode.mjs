// node-pty@1.1.0 的 npm 包里 prebuilds/darwin-*/spawn-helper 权限是 0644，
// 而 macOS 上 pty.fork 需要直接 exec 这个 helper，没有可执行位会 EACCES。
// electron-builder 解包时按源文件权限复制，所以打包前先把可执行位补上。
import { chmodSync, existsSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const roots = [
  resolve(here, '../../../node_modules/node-pty'),
  resolve(here, '../node_modules/node-pty')
]

for (const root of roots) {
  if (!existsSync(root)) continue
  const prebuilds = join(root, 'prebuilds')
  if (existsSync(prebuilds)) {
    for (const name of readdirSync(prebuilds)) {
      if (!name.startsWith('darwin-')) continue
      const helper = join(prebuilds, name, 'spawn-helper')
      if (existsSync(helper)) chmodSync(helper, 0o755)
    }
  }
  const builtHelper = join(root, 'build', 'Release', 'spawn-helper')
  if (existsSync(builtHelper)) chmodSync(builtHelper, 0o755)
}
