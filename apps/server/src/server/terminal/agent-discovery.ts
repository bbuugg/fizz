/** 只检查候选文件，不启动 shell、不递归扫描用户目录。PTY 创建回调是同步的。 */
import { accessSync, constants, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, isAbsolute, join } from 'node:path'

const windows = process.platform === 'win32'
const cache = new Map<string, { path?: string; until: number }>()
let defaults: string[] | undefined

export function clearDiscovery(): void {
  cache.clear()
  defaults = undefined
}

export function expandHome(path: string): string {
  return /^~[/\\]/.test(path) ? join(homedir(), path.slice(2)) : path
}

function versionDirs(root: string, suffix: string): string[] {
  try {
    return readdirSync(root)
      .filter((name) => /^v?\d+\./.test(name))
      .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))
      .slice(0, 8)
      .map((name) => join(root, name, suffix))
  } catch {
    return []
  }
}

function searchPath(): string[] {
  const env = process.env
  const home = homedir()
  const local = env.LOCALAPPDATA || join(home, 'AppData', 'Local')
  const fnm = env.FNM_DIR || (windows ? join(env.APPDATA || local, 'fnm') : join(home, '.local/share/fnm'))
  const dirs = [
    ...(env.PATH ?? '').split(delimiter).map((dir) => dir.replace(/^"(.*)"$/, '$1')),
    env.PNPM_HOME,
    env.NVM_SYMLINK,
    env.FNM_MULTISHELL_PATH,
    join(env.VOLTA_HOME || join(home, '.volta'), 'bin'),
    ...[
      '.local/bin',
      '.npm-global/bin',
      '.bun/bin',
      '.cargo/bin',
      '.local/share/pnpm',
      '.claude/bin',
      '.opencode/bin'
    ].map((dir) => join(home, dir)),
    ...(windows
      ? [
          join(env.APPDATA || join(home, 'AppData/Roaming'), 'npm'),
          join(local, 'pnpm'),
          join(local, 'Programs'),
          join(env.ProgramFiles || 'C:\\Program Files', 'nodejs'),
          ...versionDirs(env.NVM_HOME || join(local, 'nvm'), '')
        ]
      : [
          '/opt/homebrew/bin',
          '/usr/local/bin',
          '/usr/bin',
          '/bin',
          ...versionDirs(join(env.NVM_DIR || join(home, '.nvm'), 'versions/node'), 'bin')
        ]),
    ...versionDirs(join(fnm, 'node-versions'), windows ? 'installation' : 'installation/bin')
  ]
  return [...new Set(dirs.filter((d): d is string => !!d && isAbsolute(d)))]
}

export function executable(path: string): boolean {
  if (windows && !/\.(exe|cmd|bat|com)$/i.test(path)) return false
  try {
    if (!statSync(path, { throwIfNoEntry: false })?.isFile()) return false
    accessSync(path, constants.X_OK)
    return true
  } catch {
    return false
  }
}

export function findExecutable(raw: string, extra: string[] = [], fresh = false): string | undefined {
  const command = expandHome(raw)
  // 路径永远精确匹配，不允许退回到 PATH 中的同名程序。
  if (isAbsolute(command)) return executable(command) ? command : undefined
  if (!command || /[/\\]/.test(command)) return undefined
  const key = JSON.stringify([command, extra])
  const hit = cache.get(key)
  if (!fresh && hit && hit.until > Date.now()) return hit.path
  const names =
    windows && !/\.(exe|cmd|bat|com)$/i.test(command)
      ? ['.exe', '.cmd', '.bat', '.com'].map((ext) => command + ext)
      : [command]
  defaults ??= searchPath()
  let path: string | undefined
  for (const dir of [...defaults, ...extra.map(expandHome)]) {
    if (!isAbsolute(dir)) continue
    path = names.map((name) => join(dir, name)).find(executable)
    if (path) break
  }
  if (cache.size >= 256) cache.clear()
  cache.set(key, { path, until: Date.now() + 30_000 })
  return path
}
