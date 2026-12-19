/**
 * git 面板「Git 设置」读写：只处理白名单里的常用配置键。
 *
 * 为什么不开放任意键：`git config` 里有一批键能直接执行外部命令（如 `core.sshCommand`、
 * `credential.helper`），面板只让用户在界面上改身份 / 分支 / 拉取推送 / 换行符这些
 * 常用项；白名单同时是服务端校验与前端表单共用的口径（前端经类型 + 运行时列表各一份）。
 *
 * 读：`git config --local / --global / --list --null` 三次并行，解析后**只留白名单键**
 * 再回给前端 —— 原始配置里可能含远端地址凭据、HTTP 头等敏感值，不能整份透传。
 */
import { git, localGitExec, type GitExec } from './git-panel'

export const GIT_CONFIG_KEYS = [
  'user.name',
  'user.email',
  'init.defaultBranch',
  'commit.gpgsign',
  'user.signingkey',
  'pull.rebase',
  'pull.ff',
  'push.default',
  'push.autoSetupRemote',
  'fetch.prune',
  'core.autocrlf'
] as const

export type GitConfigKey = (typeof GIT_CONFIG_KEYS)[number]
export type GitConfigScope = 'local' | 'global'

/** 某个作用域里显式写了的白名单配置；键缺失 = 没设置 */
export type GitConfigValues = Partial<Record<GitConfigKey, string>>

/** `GET .../git/config` 应答 */
export interface GitConfigResult {
  /** 当前仓库 `.git/config` 里显式写的值 */
  local: GitConfigValues
  /** 全局（`~/.gitconfig`）里显式写的值 */
  global: GitConfigValues
  /** 合并后实际生效的值（仓库 > 全局 > 系统） */
  effective: GitConfigValues
}

/** 一次配置写入：`value: null` = 删掉该作用域里的显式值（回到继承 / 默认） */
export interface GitConfigUpdate {
  scope: GitConfigScope
  key: GitConfigKey
  value: string | null
}

/** `POST .../git/config` 请求体 */
export interface GitConfigSaveInput {
  updates: GitConfigUpdate[]
}

const KEY_SET: ReadonlySet<string> = new Set(GIT_CONFIG_KEYS)
/** `git config --list` 会把 section / variable 名统一输出成小写（如 `init.defaultbranch`），
 *  按小写映射回白名单里的规范写法，否则带大写字母的两个键永远匹配不上。 */
const KEY_BY_LOWER: ReadonlyMap<string, GitConfigKey> = new Map(
  GIT_CONFIG_KEYS.map((key) => [key.toLowerCase(), key])
)

export function canonicalGitConfigKey(value: unknown): GitConfigKey | null {
  if (typeof value !== 'string') return null
  return KEY_BY_LOWER.get(value.toLowerCase()) ?? null
}

export function isGitConfigKey(value: unknown): value is GitConfigKey {
  return typeof value === 'string' && KEY_SET.has(value)
}

export function isGitConfigScope(value: unknown): value is GitConfigScope {
  return value === 'local' || value === 'global'
}

/**
 * 解析 `git config --list --null`（`-z`）输出：每条是 `key\nvalue\0`。
 *
 * 同一键出现多次时后写覆盖前写（与 git 读取单值配置的口径一致）；不在白名单里的键直接丢。
 */
export function parseGitConfigList(stdout: string): GitConfigValues {
  const values: GitConfigValues = {}
  for (const record of stdout.split('\0')) {
    if (!record) continue
    const newline = record.indexOf('\n')
    const rawKey = newline < 0 ? record : record.slice(0, newline)
    const key = canonicalGitConfigKey(rawKey)
    if (!key) continue
    values[key] = newline < 0 ? '' : record.slice(newline + 1)
  }
  return values
}

async function readScope(
  cwd: string,
  args: string[],
  exec: GitExec
): Promise<GitConfigValues> {
  const res = await git(cwd, args, exec)
  // 全局配置文件不存在 / 仓库还没配置时 git 会以非 0 退出，按空配置处理
  return res.ok ? parseGitConfigList(res.stdout) : {}
}

/** 读取本地 / 全局 / 生效三层配置（只含白名单键） */
export async function readGitConfig(
  cwd: string,
  exec: GitExec = localGitExec
): Promise<GitConfigResult> {
  const [local, global, effective] = await Promise.all([
    readScope(cwd, ['config', '--local', '--list', '--null'], exec),
    readScope(cwd, ['config', '--global', '--list', '--null'], exec),
    readScope(cwd, ['config', '--list', '--null'], exec)
  ])
  return { local, global, effective }
}

/** 有限枚举值：布尔类与策略类只接受界面能产出的那几个字面量 */
const ENUM_VALUES: Partial<Record<GitConfigKey, readonly string[]>> = {
  'commit.gpgsign': ['true', 'false'],
  'pull.rebase': ['true', 'false'],
  'pull.ff': ['true', 'false', 'only'],
  'push.default': ['simple', 'current', 'upstream', 'nothing', 'matching'],
  'push.autoSetupRemote': ['true', 'false'],
  'fetch.prune': ['true', 'false'],
  'core.autocrlf': ['true', 'false', 'input']
}

const MAX_VALUE_LENGTH = 256

/** 校验一条更新；返回 null 表示合法，否则是给用户看的中文错误 */
export function validateGitConfigUpdate(update: {
  scope: unknown
  key: unknown
  value: unknown
}): string | null {
  if (!isGitConfigScope(update.scope)) return '未知的 Git 配置作用域'
  if (!isGitConfigKey(update.key)) return `不支持的 Git 配置项：${String(update.key ?? '')}`
  if (update.value === null) return null
  if (typeof update.value !== 'string') return `「${update.key}」的配置值格式不正确`
  const value = update.value
  if (value.length > MAX_VALUE_LENGTH) {
    return `「${update.key}」的值过长（最多 ${MAX_VALUE_LENGTH} 个字符）`
  }
  if (/[\0-\x1f\x7f]/.test(value)) {
    return `「${update.key}」的值不能包含换行或控制字符`
  }
  const allowed = ENUM_VALUES[update.key]
  if (allowed && !allowed.includes(value)) {
    return `「${update.key}」的值不合法：${value}`
  }
  if (update.key === 'init.defaultBranch' && /\s/.test(value)) {
    return '默认分支名不能包含空白字符'
  }
  return null
}

/**
 * 依次应用配置更新。写失败的键直接抛错（错误文本是 git 的原话）。
 *
 * `--unset-all` 在键本来就不存在时会以非 0 退出：这时再 `--get-all` 确认一下，
 * 确实读不到就当目标状态已经满足，不拿它报错。
 */
export async function applyGitConfigUpdates(
  cwd: string,
  updates: readonly GitConfigUpdate[],
  exec: GitExec = localGitExec
): Promise<void> {
  for (const update of updates) {
    const scope = `--${update.scope}`
    const res = update.value === null
      ? await git(cwd, ['config', scope, '--unset-all', update.key], exec)
      : await git(cwd, ['config', scope, '--replace-all', update.key, update.value], exec)
    if (res.ok) continue
    if (update.value === null) {
      const current = await git(cwd, ['config', scope, '--get-all', update.key], exec)
      if (!current.ok) continue
    }
    throw new Error(
      res.stderr.trim() || res.stdout.trim() || `git config ${update.key} 失败`
    )
  }
}
