/**
 * GitHub 凭据解析（对齐 T3 Code 的 Source Control 机制）。
 *
 * 不要求用户自建 OAuth App / Client ID / Secret：按下面优先级取 token ——
 * 1. 设置页保存的 token（`SecretBox` 加密落盘，适合无 `gh` 的容器 / 远端部署）；
 * 2. 服务端环境变量 `GH_TOKEN`；
 * 3. 服务端机器上 `gh auth login` 产生的 token（`gh auth token --hostname github.com`）。
 *
 * 前两者优先，与 T3 Code 一致；`gh` 是本机开发者最省事的路径 —— 登录一次即可让
 * 在线插件目录等请求走认证额度（5000 次/小时/用户），不再吃匿名 60 次/小时/IP 限制。
 */
import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import {
  normalizeGithubToken,
  type GithubAuthStatus,
  type GithubCredentialSource
} from '@fizz/workspace/github-oauth'
import { store } from './state'
import { clearOnlinePluginCatalogCache } from './plugin-registry'

const GH_HOST = 'github.com'
const GH_TIMEOUT_MS = 5000
const API_TIMEOUT_MS = 4000
const USER_URL = 'https://api.github.com/user'

/** 只缓存展示信息（login / scope），键是 token 的 sha256，绝不缓存明文 token */
const identityCache = new Map<string, { login?: string; scope?: string }>()

// 只在内存中短时保留 CLI 结果（包括失败），合并并发探测；不落盘、不返回给浏览器。
const ghCache = new Map<string, { expiresAt: number; value: Promise<string | undefined> }>()
const GH_CACHE_TTL_MS = 30_000

function runGh(args: string[]): Promise<string | undefined> {
  const key = JSON.stringify(args)
  const cached = ghCache.get(key)
  if (cached && cached.expiresAt > Date.now()) return cached.value
  const value = new Promise<string | undefined>((resolve) => {
    try {
      execFile('gh', args, {
        encoding: 'utf8',
        timeout: GH_TIMEOUT_MS,
        windowsHide: true,
        env: { ...process.env, GH_PROMPT_DISABLED: '1' }
      }, (error, stdout) => { resolve(error ? undefined : stdout.trim() || undefined) })
    } catch {
      resolve(undefined)
    }
  })
  ghCache.set(key, { expiresAt: Date.now() + GH_CACHE_TTL_MS, value })
  return value
}

function ghToken(): Promise<string | undefined> {
  return runGh(['auth', 'token', '--hostname', GH_HOST])
}

async function ghAccount(): Promise<{ login?: string; scope?: string }> {
  const raw = await runGh(['auth', 'status', '--json', 'hosts'])
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw) as {
      hosts?: Record<string, Array<{ active?: boolean; login?: string; scopes?: string }>>
    }
    const entries = parsed.hosts?.[GH_HOST] ?? []
    const active = entries.find((entry) => entry.active) ?? entries[0]
    return {
      ...(active?.login ? { login: active.login } : {}),
      ...(active?.scopes ? { scope: active.scopes.replace(/,\s*/g, ' ') } : {})
    }
  } catch {
    return {}
  }
}

function savedToken(): string | undefined {
  try {
    return store.decryptSecret(store.snapshot().githubOAuth?.token)?.trim() || undefined
  } catch {
    return undefined
  }
}

function envToken(): string | undefined {
  return process.env.GH_TOKEN?.trim() || undefined
}

/** 给手填 token 取展示名与授予的 scope（x-oauth-scopes），失败不影响连接状态 */
async function resolveTokenIdentity(token: string): Promise<{ login?: string; scope?: string }> {
  const key = createHash('sha256').update(token).digest('hex')
  const cached = identityCache.get(key)
  if (cached) return cached
  try {
    const res = await fetch(USER_URL, {
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'User-Agent': 'Fizz'
      },
      signal: AbortSignal.timeout(API_TIMEOUT_MS)
    })
    if (!res.ok) return {}
    const user = await res.json() as { login?: unknown }
    const identity = {
      ...(typeof user.login === 'string' && user.login ? { login: user.login } : {}),
      ...(res.headers.get('x-oauth-scopes') ? { scope: res.headers.get('x-oauth-scopes')!.replace(/,\s*/g, ' ') } : {})
    }
    identityCache.set(key, identity)
    return identity
  } catch {
    return {}
  }
}

/** 服务端其它模块（在线插件目录等）用的 access token；永不外传 */
export async function getGithubAccessToken(): Promise<string | undefined> {
  return savedToken() || envToken() || ghToken()
}

/** 设置页展示用状态：只含来源与展示信息，绝不含明文 token */
export async function getGithubAuthStatus(): Promise<GithubAuthStatus> {
  const saved = savedToken()
  const env = envToken()
  const gh = await ghToken()
  const source: GithubCredentialSource | null = saved ? 'saved' : env ? 'env' : gh ? 'gh' : null
  const current = store.snapshot().githubOAuth ?? {}
  let login = current.login
  let scope = current.scopeGranted
  if (source === 'gh') {
    const account = await ghAccount()
    login = account.login ?? login
    scope = account.scope ?? scope
  } else if (source === 'saved' || source === 'env') {
    const identity = await resolveTokenIdentity(source === 'saved' ? saved! : env!)
    login = identity.login ?? login
    scope = identity.scope ?? scope
  }
  return {
    connected: Boolean(source),
    source,
    ...(login ? { login } : {}),
    ...(scope ? { scope } : {}),
    hasGh: Boolean(gh),
    hasEnv: Boolean(env),
    hasSaved: Boolean(saved)
  }
}

/** 保存手填 token（ SecretBox 加密），顺带把旧的 OAuth App 配置字段清掉 */
export async function saveGithubToken(raw: string): Promise<GithubAuthStatus> {
  const token = normalizeGithubToken(raw)
  if (!token) throw new Error('token 格式不正确（应为 GitHub 单行 token，长度 10–512）')
  const identity = await resolveTokenIdentity(token)
  const encrypted = store.encryptSecret(token)
  if (!encrypted) throw new Error('加密 token 失败')
  store.mutate((data) => {
    data.githubOAuth = {
      token: encrypted,
      ...(identity.login ? { login: identity.login } : {}),
      ...(identity.scope ? { scopeGranted: identity.scope } : {}),
      connectedAt: Date.now()
    }
  })
  clearOnlinePluginCatalogCache()
  return getGithubAuthStatus()
}

/** 清除手填 token；不影响 GH_TOKEN 与本机 gh 登录 */
export async function clearGithubToken(): Promise<GithubAuthStatus> {
  store.mutate((data) => {
    data.githubOAuth = {}
  })
  clearOnlinePluginCatalogCache()
  const env = envToken()
  const gh = await ghToken()
  return {
    connected: Boolean(env || gh),
    source: env ? 'env' : gh ? 'gh' : null,
    hasGh: Boolean(gh),
    hasEnv: Boolean(env),
    hasSaved: false
  }
}
