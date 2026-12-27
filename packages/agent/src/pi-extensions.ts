/** 只发现宿主安装目录中的本地入口。绝不把 URL、包名或目录交给 SDK 自动安装/扫描。 */
import { lstat, readdir, readFile, realpath } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'

function missing(err: unknown) {
  return (err as NodeJS.ErrnoException)?.code === 'ENOENT'
}

async function regularFile(path: string) {
  try { return (await lstat(path)).isFile() } catch (err) {
    if (missing(err)) return false
    throw err
  }
}

const moduleFile = (name: string) => /\.(?:[cm]?js|[cm]?ts)$/.test(name) && !/\.d\.[cm]?ts$/.test(name)

async function packageEntries(dir: string) {
  const manifest = join(dir, 'package.json')
  if (await regularFile(manifest)) {
    let parsed: unknown
    try {
      parsed = JSON.parse(await readFile(manifest, 'utf8'))
    } catch (err) {
      throw new Error(`Pi: invalid package manifest ${manifest}: ${err instanceof Error ? err.message : String(err)}`)
    }
    const declared = (parsed as { pi?: { extensions?: unknown } } | null)?.pi?.extensions
    if (declared !== undefined) {
      if (!Array.isArray(declared)) throw new Error(`Pi: invalid pi.extensions in ${manifest}`)
      const entries: string[] = []
      for (const name of declared) {
        if (typeof name !== 'string' || !name.trim() || name.includes('\0') || isAbsolute(name) || !moduleFile(name)) {
          throw new Error(`Pi: invalid extension entry in ${manifest}`)
        }
        const file = resolve(dir, name)
        const rel = relative(dir, file)
        if (rel.startsWith(`..${sep}`) || isAbsolute(rel) || !await regularFile(file) || await realpath(file) !== file) {
          throw new Error(`Pi: missing or unsafe extension entry in ${manifest}: ${name}`)
        }
        entries.push(file)
      }
      return entries
    }
  }
  for (const name of ['index.ts', 'index.js', 'index.mjs', 'index.cjs']) {
    const entry = join(dir, name)
    if (await regularFile(entry)) return [entry]
  }
  return []
}

export async function installedPiExtensions(root: string): Promise<string[]> {
  try {
    if (!(await lstat(root)).isDirectory()) return []
  } catch (err) {
    if (missing(err)) return []
    throw err
  }
  const dir = await realpath(root)
  const entries = await readdir(dir, { withFileTypes: true })
  const paths = new Set<string>()
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue
    const path = join(dir, entry.name)
    if (entry.isFile() && moduleFile(entry.name)) paths.add(path)
    if (entry.isDirectory()) for (const file of await packageEntries(path)) paths.add(file)
  }
  return [...paths]
}
