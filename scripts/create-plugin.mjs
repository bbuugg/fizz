// 旧命令始终生成到仓库的 plugins/ 目录。
import { resolve } from 'node:path'
import { createPlugin } from '../packages/create-plugin/index.mjs'

try {
  const name = process.argv[2]?.trim()
  if (!name) throw new Error('用法：npm run create:plugin -- <plugin-id>')
  await createPlugin(resolve(import.meta.dirname, '../plugins'), name)
  console.log(`已创建：plugins/${name}\n  cd plugins/${name}\n  npm run build`)
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
