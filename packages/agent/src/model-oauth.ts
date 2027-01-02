/**
 * 模型厂商 OAuth 登录的运行时支持（Pi SDK 封装）。
 *
 * 三件事：
 * 1. 把 `AgentDomain.modelOAuthCredentialStore()` 适配成 Pi 的 `CredentialStore`，
 *    这样共享 Pi 运行时在令牌过期时能自动刷新并把新凭据写回加密存储；
 * 2. 从 Pi 内置 provider 里取 OAuth 流程（`resolveBuiltinOAuthAuth`），并列出该厂商
 *    的模型目录（`listOAuthProviderModels`，设置页「从上游拉取」用）；
 * 3. `ModelOAuthLoginManager`：把 Pi 的 `AuthInteraction`（授权链接 / 设备码 / 交互提问）
 *    变成可轮询的会话状态，供 HTTP 接口驱动设置页登录。
 */
import { InMemoryCredentialStore } from '@earendil-works/pi-ai'
import type {
  AuthEvent,
  AuthPrompt,
  Credential,
  CredentialInfo,
  CredentialStore,
  OAuthAuth,
  OAuthCredential,
  ProviderAuthInteraction
} from '@earendil-works/pi-ai'
import { ModelRuntime } from '@earendil-works/pi-coding-agent'
import { randomUUID } from 'node:crypto'
import type { AiModelConfig } from '@fizz/workspace/model-settings'
import type {
  ModelOAuthCredentialStore,
  ModelOAuthLoginState,
  ModelOAuthPrompt
} from '@fizz/workspace/model-oauth'

// ---------- Pi 运行时（登录 / 目录查询用，不接触持久化凭据） ----------

let catalogRuntime: Promise<ModelRuntime> | undefined

function sharedCatalogRuntime(): Promise<ModelRuntime> {
  if (catalogRuntime) return catalogRuntime
  const created = ModelRuntime.create({
    credentials: new InMemoryCredentialStore(),
    modelsPath: null,
    refreshOnCreate: false,
    allowModelNetwork: false
  }).catch((error: unknown) => {
    catalogRuntime = undefined
    throw error
  })
  catalogRuntime = created
  return created
}

/** 取某个内置厂商的 OAuth 流程；不支持 / 不存在返回 undefined */
export async function resolveBuiltinOAuthAuth(providerId: string): Promise<OAuthAuth | undefined> {
  const runtime = await sharedCatalogRuntime()
  return runtime.getProvider(providerId)?.auth.oauth
}

/** 某个内置 OAuth 厂商的聊天模型 id 清单（来自 Pi 内置目录，排序去重） */
export async function listOAuthProviderModels(providerId: string): Promise<string[]> {
  const runtime = await sharedCatalogRuntime()
  const models = runtime.getModelsOfType('chat', providerId)
  return [...new Set(models.map((model) => model.id))].sort((a, b) => a.localeCompare(b))
}

// ---------- 凭据存储适配 ----------

class OAuthCredentialStoreAdapter implements CredentialStore {
  constructor(private readonly store: ModelOAuthCredentialStore) {}

  async read(providerId: string): Promise<Credential | undefined> {
    return (await this.store.read(providerId)) as Credential | undefined
  }

  async list(): Promise<readonly CredentialInfo[]> {
    return await this.store.list()
  }

  async modify(
    providerId: string,
    update: (current: Credential | undefined) => Promise<Credential | undefined>
  ): Promise<Credential | undefined> {
    return (await this.store.modify(providerId, async (current) => {
      const next = await update(current as Credential | undefined)
      // 适配层只持久化 OAuth 凭据；undefined = 保持原值
      return next === undefined ? undefined : (next as unknown as OAuthCredential)
    })) as Credential | undefined
  }

  async delete(providerId: string): Promise<void> {
    await this.store.delete(providerId)
  }
}

/** 给共享 Pi 运行时用的凭据存储；非 OAuth 配置返回 undefined（继续用内存 key） */
export function modelOAuthCredentialStoreFor(config: AiModelConfig): CredentialStore | undefined {
  if (config.authMode !== 'oauth' || !config.oauthStore) return undefined
  return new OAuthCredentialStoreAdapter(config.oauthStore)
}

// ---------- 交互式登录会话 ----------

export interface ModelOAuthLoginManagerOptions {
  resolveOAuth(providerId: string): Promise<OAuthAuth | undefined>
  saveCredential(providerId: string, credential: OAuthCredential): Promise<void>
  /** 登录会话保留时长（完成后可继续轮询读结果）；默认 15 分钟 */
  sessionTtlMs?: number
}

interface PendingPrompt {
  resolve(value: string): void
  reject(error: Error): void
  cleanup(): void
}

interface LoginSession {
  state: ModelOAuthLoginState
  controller: AbortController
  pendingPrompt?: PendingPrompt
  timer?: ReturnType<typeof setTimeout>
}

const DEFAULT_SESSION_TTL_MS = 15 * 60 * 1000

function mapPrompt(prompt: AuthPrompt): ModelOAuthPrompt {
  const base: ModelOAuthPrompt = {
    type: prompt.type,
    message: prompt.message
  }
  if ('placeholder' in prompt && prompt.placeholder !== undefined) base.placeholder = prompt.placeholder
  if (prompt.type === 'select') {
    base.options = prompt.options.map((option) => ({
      id: option.id,
      label: option.label,
      ...(option.description !== undefined ? { description: option.description } : {})
    }))
    if (prompt.default !== undefined) base.default = prompt.default
  }
  return base
}

function cloneState(state: ModelOAuthLoginState): ModelOAuthLoginState {
  return {
    ...state,
    ...(state.deviceCode ? { deviceCode: { ...state.deviceCode } } : {}),
    ...(state.prompt
      ? {
          prompt: {
            ...state.prompt,
            ...(state.prompt.options
              ? { options: state.prompt.options.map((option) => ({ ...option })) }
              : {})
          }
        }
      : {})
  }
}

/**
 * 交互式 OAuth 登录管理器（一个进程内单例）。
 *
 * 每个登录是一个独立会话：`start` 立刻返回初始状态，后台推进 Pi 的登录流程；
 * 前端轮询 `get` 拿授权链接 / 设备码 / 提问，`respond` 回答提问，`cancel` 中止。
 */
export class ModelOAuthLoginManager {
  private readonly sessions = new Map<string, LoginSession>()
  private readonly ttlMs: number

  constructor(private readonly options: ModelOAuthLoginManagerOptions) {
    this.ttlMs = options.sessionTtlMs ?? DEFAULT_SESSION_TTL_MS
  }

  start(providerId: string): ModelOAuthLoginState {
    // 同一厂商重复发起：先中止上一次等待中的会话，避免回调端口 / 状态互相踩
    for (const existing of this.sessions.values()) {
      if (existing.state.providerId === providerId && existing.state.status === 'pending') {
        this.cancelRecord(existing)
      }
    }
    const id = randomUUID()
    const controller = new AbortController()
    const session: LoginSession = {
      state: { id, providerId, status: 'pending' },
      controller
    }
    this.sessions.set(id, session)
    this.scheduleCleanup(session, this.ttlMs)
    void this.run(session)
    return cloneState(session.state)
  }

  get(id: string): ModelOAuthLoginState | undefined {
    const session = this.sessions.get(id)
    return session ? cloneState(session.state) : undefined
  }

  respond(id: string, value: string): boolean {
    const session = this.sessions.get(id)
    const pending = session?.pendingPrompt
    if (!session || !pending || session.state.status !== 'pending') return false
    session.pendingPrompt = undefined
    session.state = { ...session.state, prompt: undefined }
    pending.cleanup()
    pending.resolve(value)
    return true
  }

  cancel(id: string): void {
    const session = this.sessions.get(id)
    if (!session) return
    this.cancelRecord(session)
  }

  /** 测试清理用：中止全部会话并移除定时器 */
  dispose(): void {
    for (const session of this.sessions.values()) {
      if (session.timer) clearTimeout(session.timer)
      session.pendingPrompt?.cleanup()
      session.pendingPrompt?.reject(new Error('Login cancelled'))
      session.pendingPrompt = undefined
      session.controller.abort()
    }
    this.sessions.clear()
  }

  private cancelRecord(session: LoginSession): void {
    if (session.state.status !== 'pending') return
    session.controller.abort()
    const pending = session.pendingPrompt
    session.pendingPrompt = undefined
    if (pending) {
      pending.cleanup()
      pending.reject(new Error('Login cancelled'))
    }
    session.state = {
      ...session.state,
      status: 'cancelled',
      prompt: undefined,
      message: undefined
    }
  }

  private scheduleCleanup(session: LoginSession, delayMs: number): void {
    if (session.timer) clearTimeout(session.timer)
    session.timer = setTimeout(() => {
      if (session.state.status === 'pending') this.cancelRecord(session)
      this.sessions.delete(session.state.id)
    }, delayMs)
    session.timer.unref?.()
  }

  private handleEvent(session: LoginSession, event: AuthEvent): void {
    if (session.state.status !== 'pending') return
    switch (event.type) {
      case 'auth_url':
        session.state = {
          ...session.state,
          authUrl: event.url,
          ...(event.instructions ? { instructions: event.instructions } : {})
        }
        break
      case 'device_code':
        session.state = {
          ...session.state,
          deviceCode: {
            userCode: event.userCode,
            verificationUri: event.verificationUri,
            ...(event.intervalSeconds !== undefined ? { intervalSeconds: event.intervalSeconds } : {}),
            ...(event.expiresInSeconds !== undefined ? { expiresInSeconds: event.expiresInSeconds } : {})
          }
        }
        break
      case 'progress':
      case 'info':
        session.state = { ...session.state, message: event.message }
        break
    }
  }

  private handlePrompt(session: LoginSession, prompt: AuthPrompt): Promise<string> {
    if (session.state.status !== 'pending') return Promise.reject(new Error('Login cancelled'))
    if (prompt.signal?.aborted) return Promise.reject(new Error('Prompt aborted'))
    session.pendingPrompt?.reject(new Error('Superseded prompt'))
    session.pendingPrompt?.cleanup()
    return new Promise<string>((resolve, reject) => {
      const onAbort = (): void => {
        if (session.pendingPrompt !== pending) return
        session.pendingPrompt = undefined
        session.state = { ...session.state, prompt: undefined }
        pending.cleanup()
        reject(new Error('Prompt aborted'))
      }
      const pending: PendingPrompt = {
        resolve,
        reject,
        cleanup: () => {
          prompt.signal?.removeEventListener('abort', onAbort)
        }
      }
      prompt.signal?.addEventListener('abort', onAbort, { once: true })
      session.pendingPrompt = pending
      session.state = { ...session.state, prompt: mapPrompt(prompt) }
    })
  }

  private async run(session: LoginSession): Promise<void> {
    const { providerId } = session.state
    try {
      const oauth = await this.options.resolveOAuth(providerId)
      if (!oauth) throw new Error(`该厂商不支持 OAuth 登录：${providerId}`)
      session.controller.signal.throwIfAborted()
      const interaction: ProviderAuthInteraction = {
        signal: session.controller.signal,
        notify: (event) => this.handleEvent(session, event),
        prompt: (prompt) => this.handlePrompt(session, prompt)
      }
      const credential = await oauth.login(interaction, { agentName: 'Fizz' })
      session.controller.signal.throwIfAborted()
      await this.options.saveCredential(providerId, { ...credential, type: 'oauth' })
      if (session.state.status !== 'pending') return
      session.state = {
        ...session.state,
        status: 'success',
        prompt: undefined,
        message: undefined
      }
    } catch (error) {
      if (session.state.status !== 'pending') return
      if (session.controller.signal.aborted) {
        session.state = { ...session.state, status: 'cancelled', prompt: undefined }
      } else {
        session.state = {
          ...session.state,
          status: 'error',
          prompt: undefined,
          error: error instanceof Error ? error.message : String(error)
        }
      }
    } finally {
      const pending = session.pendingPrompt
      session.pendingPrompt = undefined
      pending?.cleanup()
      this.scheduleCleanup(session, this.ttlMs)
    }
  }
}
