/** 随 bundle 保留直接依赖及传递依赖的许可证；原始文本不改写。 */
import { existsSync, mkdirSync, readFileSync, readdirSync, copyFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
const root = fileURLToPath(new URL('../', import.meta.url))
const output = join(root, 'licenses')
mkdirSync(output, { recursive: true })
const visited = new Set()
const notices = []
function collect(name, from) {
  let directory
  try { directory = dirname(createRequire(join(from, 'package.json')).resolve(`${name}/package.json`)) }
  catch {
    try {
      directory = dirname(createRequire(join(from, 'package.json')).resolve(name))
      while (!existsSync(join(directory, 'package.json')) && dirname(directory) !== directory) directory = dirname(directory)
    } catch { return }
  }
  if (!existsSync(join(directory, 'package.json'))) return
  let pkg = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'))
  while (!pkg.name && dirname(directory) !== directory) {
    directory = dirname(directory)
    if (existsSync(join(directory, 'package.json'))) pkg = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'))
  }
  if (!pkg.name) return
  const key = `${pkg.name}@${pkg.version}`
  if (visited.has(key)) return
  visited.add(key)
  const names = readdirSync(directory).filter(file => /^(licen[sc]e|copying|notice)(\.|$)/i.test(file))
  const prefix = key.replace(/[^a-z0-9._@-]/gi, '_')
  const copied = []
  for (const file of names) {
    const target = `${prefix}-${file}`
    try { copyFileSync(join(directory, file), join(output, target)); copied.push(target) } catch { /* directories are not license files */ }
  }
  notices.push({ name: pkg.name, version: pkg.version, license: pkg.license ?? 'See upstream', files: copied })
  for (const dependency of Object.keys(pkg.dependencies ?? {})) collect(dependency, directory)
}
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
for (const name of Object.keys(pkg.devDependencies).filter(name => !name.startsWith('@types/'))) collect(name, root)
writeFileSync(join(output, 'index.json'), `${JSON.stringify(notices.sort((a, b) => a.name.localeCompare(b.name)), null, 2)}\n`)
console.log(`toolbox: collected notices for ${notices.length} dependencies`)
