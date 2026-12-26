import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ProviderError, UnconfiguredError } from './errors'
import { num } from './http'
import type { UsageSettings } from './settings'

function startOfLocalDay(now: number): number {
  const d = new Date(now)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

function startOfLocalWeek(now: number): number {
  const d = new Date(now)
  d.setHours(0, 0, 0, 0)
  d.setDate(d.getDate() - 6)
  return d.getTime()
}

export function homeDir(): string {
  return os.homedir()
}

export function resolveUserPath(input: string, fallback: string): string {
  const raw = input.trim()
  if (!raw) return fallback
  let expanded = raw
  if (raw === '~') expanded = homeDir()
  else if (raw.startsWith('~/') || raw.startsWith('~\\')) expanded = path.join(homeDir(), raw.slice(2))
  return path.isAbsolute(expanded) ? expanded : path.resolve(homeDir(), expanded)
}

async function resolveCredentialFile(input: string, fallback: string, filenameIfDir: string): Promise<string> {
  let filePath = resolveUserPath(input, fallback)
  try {
    const stat = await fs.stat(filePath)
    if (stat.isDirectory()) filePath = path.join(filePath, filenameIfDir)
  } catch {
    // 文件不存在时由 readJsonFile 统一报未配置
  }
  return filePath
}

export async function readJsonFile<T>(filePath: string, label: string): Promise<T> {
  let text: string
  try {
    text = await fs.readFile(filePath, 'utf8')
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR') throw new UnconfiguredError('err_missing_credentials', filePath)
    throw new ProviderError('err_file_read', `${label}: ${code ?? 'read failed'}`)
  }
  try {
    return JSON.parse(text) as T
  } catch {
    throw new ProviderError('err_file_parse', `${label}: ${filePath}`)
  }
}

interface RecentFile {
  path: string
  mtimeMs: number
  size: number
}

async function listRecentJsonl(root: string, cutoff: number, maxFiles: number): Promise<RecentFile[]> {
  const out: RecentFile[] = []
  let visited = 0
  async function walk(dir: string, depth: number): Promise<void> {
    if (depth > 6 || visited > 4000) return
    let entries
    try {
      entries = await fs.readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      visited += 1
      if (visited > 4000) return
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        await walk(full, depth + 1)
      } else if (entry.isFile() && entry.name.endsWith('.jsonl')) {
        try {
          const stat = await fs.stat(full)
          if (stat.mtimeMs >= cutoff) out.push({ path: full, mtimeMs: stat.mtimeMs, size: stat.size })
        } catch {
          // 文件在扫描期间被删除，忽略
        }
      }
    }
  }
  await walk(root, 0)
  out.sort((a, b) => b.mtimeMs - a.mtimeMs)
  return out.slice(0, maxFiles)
}

async function readTail(filePath: string, maxBytes: number): Promise<string> {
  const handle = await fs.open(filePath, 'r')
  try {
    const stat = await handle.stat()
    const length = Math.min(stat.size, maxBytes)
    const start = stat.size - length
    const buffer = Buffer.alloc(length)
    await handle.read(buffer, 0, length, start)
    return buffer.toString('utf8')
  } finally {
    await handle.close()
  }
}

function parseTimestamp(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value < 1e12 ? value * 1000 : value
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = Date.parse(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return undefined
}

export interface ClaudeCredentials {
  accessToken: string
  expiresAt?: number
  subscriptionType?: string
  rateLimitTier?: string
  configDir: string
  path: string
}

export async function readClaudeCredentials(settings: UsageSettings): Promise<ClaudeCredentials> {
  const fallback = path.join(homeDir(), '.claude', '.credentials.json')
  const filePath = await resolveCredentialFile(settings.claudeCodeCredPath, fallback, '.credentials.json')
  const data = await readJsonFile<Record<string, any>>(filePath, 'Claude Code credentials')
  const oauth = (data?.claudeAiOauth ?? data) as Record<string, any>
  const accessToken = typeof oauth?.accessToken === 'string'
    ? oauth.accessToken
    : typeof oauth?.access_token === 'string'
      ? oauth.access_token
      : ''
  if (!accessToken) throw new UnconfiguredError('err_missing_credentials', filePath)
  const configDir = path.basename(filePath).startsWith('.credentials')
    ? path.dirname(filePath)
    : filePath
  return {
    accessToken,
    expiresAt: num(oauth.expiresAt ?? oauth.expires_at),
    subscriptionType: typeof oauth.subscriptionType === 'string' ? oauth.subscriptionType : undefined,
    rateLimitTier: typeof oauth.rateLimitTier === 'string' ? oauth.rateLimitTier : undefined,
    configDir,
    path: filePath
  }
}

export interface ClaudeTranscriptUsage {
  todayTokens: number
  weekTokens: number
  filesScanned: number
}

/** 读取 Claude Code 本地会话记录，按消息 ID 去重后汇总今日 / 近 7 天 Token */
export async function scanClaudeTranscripts(configDir: string, now: number): Promise<ClaudeTranscriptUsage | null> {
  const projectsDir = path.join(configDir, 'projects')
  const weekStart = startOfLocalWeek(now)
  const dayStart = startOfLocalDay(now)
  const files = await listRecentJsonl(projectsDir, weekStart, 120)
  if (!files.length) return null

  const byId = new Map<string, { ts: number; tokens: number }>()
  let totalBytes = 0
  for (const file of files) {
    if (totalBytes > 40 * 1024 * 1024) break
    let text: string
    try {
      const maxBytes = 8 * 1024 * 1024
      if (file.size > maxBytes) {
        text = await readTail(file.path, maxBytes)
      } else {
        text = await fs.readFile(file.path, 'utf8')
      }
      totalBytes += Math.min(file.size, maxBytes)
    } catch {
      continue
    }
    const lines = text.split(/\r?\n/)
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]?.trim()
      if (!line || !line.includes('"usage"')) continue
      let entry: any
      try {
        entry = JSON.parse(line)
      } catch {
        continue
      }
      const usage = entry?.message?.usage ?? entry?.usage
      if (!usage || typeof usage !== 'object') continue
      const role = entry?.message?.role ?? entry?.type
      if (role !== 'assistant') continue
      const ts = parseTimestamp(entry.timestamp) ?? file.mtimeMs
      if (ts < weekStart) continue
      const input = num(usage.input_tokens) ?? 0
      const output = num(usage.output_tokens) ?? 0
      const cacheRead = num(usage.cache_read_input_tokens) ?? 0
      const cacheWrite = num(usage.cache_creation_input_tokens) ?? 0
      const tokens = input + output + cacheRead + cacheWrite
      if (tokens <= 0) continue
      const id = String(entry?.message?.id ?? entry?.uuid ?? `${file.path}:${i}`)
      const prev = byId.get(id)
      if (!prev || prev.tokens < tokens) byId.set(id, { ts, tokens })
    }
  }

  if (!byId.size) return null
  let todayTokens = 0
  let weekTokens = 0
  for (const item of byId.values()) {
    weekTokens += item.tokens
    if (item.ts >= dayStart) todayTokens += item.tokens
  }
  return { todayTokens, weekTokens, filesScanned: files.length }
}

export interface CodexAuth {
  accessToken: string
  accountId?: string
  codexDir: string
  path: string
}

export async function readCodexAuth(settings: UsageSettings): Promise<CodexAuth> {
  const fallback = path.join(homeDir(), '.codex', 'auth.json')
  const filePath = await resolveCredentialFile(settings.codexAuthPath, fallback, 'auth.json')
  const data = await readJsonFile<Record<string, any>>(filePath, 'Codex auth')
  const tokens = (data?.tokens ?? {}) as Record<string, any>
  const accessToken = typeof tokens.access_token === 'string'
    ? tokens.access_token
    : typeof tokens.accessToken === 'string'
      ? tokens.accessToken
      : ''
  if (!accessToken) {
    const hasApiKey = Boolean(data?.OPENAI_API_KEY || tokens.api_key)
    throw new UnconfiguredError(hasApiKey ? 'err_codex_no_oauth' : 'err_missing_credentials', filePath)
  }
  return {
    accessToken,
    accountId: typeof tokens.account_id === 'string' ? tokens.account_id : typeof tokens.accountId === 'string' ? tokens.accountId : undefined,
    codexDir: path.dirname(filePath),
    path: filePath
  }
}

export interface CodexLocalRateLimits {
  rateLimits: Record<string, any>
  at: number
}

/** 从 Codex 本地会话日志尾部读取最近一次 rate_limits（额度接口失败时的兜底） */
export async function scanCodexRateLimits(configDir: string, now: number): Promise<CodexLocalRateLimits | null> {
  const sessionsDir = path.join(configDir, 'sessions')
  const files = await listRecentJsonl(sessionsDir, now - 5 * 24 * 60 * 60 * 1000, 30)
  for (const file of files) {
    let text: string
    try {
      text = await readTail(file.path, 512 * 1024)
    } catch {
      continue
    }
    const lines = text.split(/\r?\n/)
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      const line = lines[i]?.trim()
      if (!line || !line.includes('rate_limit')) continue
      let obj: any
      try {
        obj = JSON.parse(line)
      } catch {
        continue
      }
      const payload = obj?.payload ?? obj
      const type = payload?.type ?? obj?.type
      if (type !== 'token_count') continue
      const rateLimits = payload?.rate_limits ?? payload?.rateLimits ?? payload?.info?.rate_limits
      if (rateLimits && typeof rateLimits === 'object') {
        return { rateLimits, at: parseTimestamp(obj.timestamp) ?? file.mtimeMs }
      }
    }
  }
  return null
}

export interface CopilotTokenInfo {
  token: string
  source: string
}

function findOAuthToken(value: unknown, depth = 0): string | undefined {
  if (depth > 5 || value == null) return undefined
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findOAuthToken(item, depth + 1)
      if (found) return found
    }
    return undefined
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>
    for (const key of ['oauth_token', 'oauthToken', 'token']) {
      if (typeof obj[key] === 'string' && (obj[key] as string).trim()) return (obj[key] as string).trim()
    }
    for (const child of Object.values(obj)) {
      const found = findOAuthToken(child, depth + 1)
      if (found) return found
    }
  }
  return undefined
}

export async function readCopilotToken(settings: UsageSettings): Promise<CopilotTokenInfo> {
  if (settings.copilotToken) return { token: settings.copilotToken, source: 'manual' }
  const home = homeDir()
  const candidates = [
    path.join(home, '.config', 'github-copilot', 'hosts.json'),
    path.join(home, '.config', 'github-copilot', 'apps.json'),
    process.env.APPDATA ? path.join(process.env.APPDATA, 'github-copilot', 'hosts.json') : '',
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'github-copilot', 'hosts.json') : ''
  ].filter(Boolean)
  let filePath = settings.copilotTokenPath ? resolveUserPath(settings.copilotTokenPath, candidates[0]) : ''
  if (!filePath) {
    for (const candidate of candidates) {
      try {
        await fs.access(candidate)
        filePath = candidate
        break
      } catch {
        // 继续找下一个候选路径
      }
    }
  }
  if (!filePath) throw new UnconfiguredError('err_missing_credentials', '~/.config/github-copilot/hosts.json')
  const data = await readJsonFile<unknown>(filePath, 'GitHub Copilot token')
  const token = findOAuthToken(data)
  if (!token) throw new UnconfiguredError('err_missing_credentials', filePath)
  return { token, source: filePath }
}

export interface GeminiCredentials {
  accessToken: string
  expiresAt?: number
  geminiDir: string
  path: string
}

export async function readGeminiCredentials(settings: UsageSettings): Promise<GeminiCredentials> {
  const fallback = path.join(homeDir(), '.gemini', 'oauth_creds.json')
  const filePath = await resolveCredentialFile(settings.geminiCredPath, fallback, 'oauth_creds.json')
  const data = await readJsonFile<Record<string, any>>(filePath, 'Gemini CLI credentials')
  const accessToken = typeof data?.access_token === 'string'
    ? data.access_token
    : typeof data?.accessToken === 'string'
      ? data.accessToken
      : ''
  if (!accessToken) throw new UnconfiguredError('err_missing_credentials', filePath)
  return {
    accessToken,
    expiresAt: num(data?.expiry_date ?? data?.expiryDate),
    geminiDir: path.dirname(filePath),
    path: filePath
  }
}
