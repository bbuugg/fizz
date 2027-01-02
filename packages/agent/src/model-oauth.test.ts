/** 防回归：OAuth 登录会话的交互状态机、取消 / 失败收尾与凭据回写。 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AuthInteraction, OAuthAuth, OAuthCredential } from '@earendil-works/pi-ai'
import {
  ModelOAuthLoginManager,
  listOAuthProviderModels,
  resolveBuiltinOAuthAuth
} from './model-oauth'

function waitForState(
  manager: ModelOAuthLoginManager,
  id: string,
  predicate: (state: ReturnType<ModelOAuthLoginManager['get']>) => boolean
): Promise<ReturnType<ModelOAuthLoginManager['get']>> {
  return vi.waitFor(() => {
    const state = manager.get(id)
    expect(predicate(state)).toBe(true)
    return state
  })
}

const managers: ModelOAuthLoginManager[] = []

afterEach(() => {
  for (const manager of managers.splice(0)) manager.dispose()
})

function createManager(
  login: (interaction: AuthInteraction) => Promise<OAuthCredential>,
  saveCredential = vi.fn(async (_providerId: string, _credential: OAuthCredential) => undefined)
) {
  const auth: OAuthAuth = {
    name: 'Fake OAuth',
    login: (interaction) => login(interaction),
    refresh: async (credential) => credential,
    toAuth: async (credential) => ({ apiKey: credential.access })
  }
  const manager = new ModelOAuthLoginManager({
    resolveOAuth: async (providerId) => (providerId === 'openrouter' ? auth : undefined),
    saveCredential,
    sessionTtlMs: 60_000
  })
  managers.push(manager)
  return { manager, saveCredential }
}

describe('ModelOAuthLoginManager', () => {
  it('把通知与交互提问映射成会话状态，答复后保存凭据', async () => {
    const { manager, saveCredential } = createManager(async (interaction) => {
      interaction.notify({ type: 'auth_url', url: 'https://example.test/auth', instructions: '去浏览器登录' })
      const method = await interaction.prompt({
        type: 'select',
        message: '选择登录方式',
        options: [{ id: 'browser', label: '浏览器' }, { id: 'device', label: '设备码' }],
        default: 'browser'
      })
      interaction.notify({ type: 'device_code', userCode: 'CODE-1', verificationUri: 'https://example.test/device' })
      const code = await interaction.prompt({ type: 'manual_code', message: '粘贴回调地址', placeholder: 'https://cb' })
      return { type: 'oauth', access: `access-${method}-${code}`, refresh: 'refresh-1', expires: 123 }
    })

    const started = manager.start('openrouter')
    expect(started.status).toBe('pending')
    const selectState = await waitForState(manager, started.id, (s) => s?.prompt?.type === 'select')
    expect(selectState?.authUrl).toBe('https://example.test/auth')
    expect(selectState?.prompt?.options?.map((o) => o.id)).toEqual(['browser', 'device'])
    expect(manager.respond(started.id, 'device')).toBe(true)
    expect(manager.respond(started.id, 'again')).toBe(false)

    const manualState = await waitForState(manager, started.id, (s) => s?.prompt?.type === 'manual_code')
    expect(manualState?.deviceCode?.userCode).toBe('CODE-1')
    expect(manager.respond(started.id, 'https://cb?code=x')).toBe(true)

    const done = await waitForState(manager, started.id, (s) => s?.status === 'success')
    expect(done?.prompt).toBeUndefined()
    expect(saveCredential).toHaveBeenCalledWith('openrouter', expect.objectContaining({
      type: 'oauth', access: 'access-device-https://cb?code=x', refresh: 'refresh-1', expires: 123
    }))
  })

  it('取消会中止等待中的流程并拒绝挂起的提问', async () => {
    let promptError: unknown
    const { manager, saveCredential } = createManager(async (interaction) => {
      try {
        await interaction.prompt({ type: 'text', message: '输入点什么' })
      } catch (err) {
        promptError = err
        throw err
      }
      return { type: 'oauth', access: 'never', refresh: '', expires: 0 }
    })
    const started = manager.start('openrouter')
    await waitForState(manager, started.id, (s) => s?.prompt?.type === 'text')
    manager.cancel(started.id)
    expect(manager.get(started.id)?.status).toBe('cancelled')
    expect(manager.get(started.id)?.prompt).toBeUndefined()
    await vi.waitFor(() => expect(promptError).toBeInstanceOf(Error))
    expect(saveCredential).not.toHaveBeenCalled()
  })

  it('流程报错与不支持的厂商落成 error 状态', async () => {
    const failing = createManager(async () => {
      throw new Error('boom')
    })
    const id = failing.manager.start('openrouter').id
    const failed = await waitForState(failing.manager, id, (s) => s?.status === 'error')
    expect(failed?.error).toBe('boom')

    const unsupported = createManager(async () => ({
      type: 'oauth', access: 'x', refresh: '', expires: 0
    }))
    const unsupportedId = unsupported.manager.start('meta').id
    const bad = await waitForState(unsupported.manager, unsupportedId, (s) => s?.status === 'error')
    expect(bad?.error).toContain('不支持')
  })

  it('能从 Pi 内置 provider 取到 OAuth 流程与模型目录', async () => {
    const auth = await resolveBuiltinOAuthAuth('openrouter')
    expect(auth?.login).toBeTypeOf('function')
    await expect(resolveBuiltinOAuthAuth('no-such-provider')).resolves.toBeUndefined()
    const models = await listOAuthProviderModels('openrouter')
    expect(models.length).toBeGreaterThan(0)
    expect(new Set(models).size).toBe(models.length)
  })
})
