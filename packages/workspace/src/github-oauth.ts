/**
 * GitHub 凭据（T3 Code 同款）：只放零运行时依赖的纯数据与归一化。
 *
 * 不要求用户自建 OAuth App / Client ID / Secret：服务端按「设置页保存的 token →
 * `GH_TOKEN` → 本机 `gh auth login`」取 token（见 `apps/server/src/server/github-oauth.ts`）。
 * token 落盘经 `SecretBox` 加密，前端只拿 `GithubAuthStatus`，绝不回明文。
 */
import type { StoredGithubOAuth } from './store'

/** token 来源（便于界面提示用户在哪台机器 / 哪个入口配置的） */
export type GithubCredentialSource = 'saved' | 'env' | 'gh'

export interface GithubAuthStatus {
  connected: boolean
  source: GithubCredentialSource | null
  login?: string
  scope?: string
  /** 服务端机器上是否已能用 `gh auth token` 取到 token */
  hasGh: boolean
  /** 服务端环境变量里是否有 GH_TOKEN */
  hasEnv: boolean
  /** 是否已在设置页保存过 token */
  hasSaved: boolean
}

/** 读盘归一化：旧数据文件缺 `githubOAuth` 字段时按空表处理（不触发 DATA_VERSION 迁移） */
export function normalizeStoredGithubOAuth(raw: unknown): StoredGithubOAuth {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const value = raw as Record<string, unknown>
  const str = (key: string): string | undefined =>
    typeof value[key] === 'string' && value[key] ? (value[key] as string) : undefined
  const num = (key: string): number | undefined =>
    typeof value[key] === 'number' && Number.isFinite(value[key]) ? (value[key] as number) : undefined
  return {
    ...(str('token') ? { token: str('token') } : {}),
    ...(str('tokenType') ? { tokenType: str('tokenType') } : {}),
    ...(str('login') ? { login: str('login') } : {}),
    ...(str('scopeGranted') ? { scopeGranted: str('scopeGranted') } : {}),
    ...(num('connectedAt') ? { connectedAt: num('connectedAt') } : {})
  }
}

/** 校验手填 token：GitHub token 是单行 ASCII 串（gh* / ghp_* / gho_* / ghu_* / ghs_* / ghr_*） */
export function normalizeGithubToken(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined
  const token = raw.trim()
  if (token.length < 10 || token.length > 512) return undefined
  if (!/^[A-Za-z0-9_.-]+$/.test(token)) return undefined
  return token
}
