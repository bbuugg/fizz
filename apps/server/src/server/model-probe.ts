/**
 * 「从上游拉模型清单」的服务端实现。
 *
 * apiKey 只在服务端解密，**绝不回传**：上游拿到的明文、返回给调用方的只有模型 id 清单。
 */
import { listOAuthProviderModels, probeUpstreamModels } from '@fizz/agent'
import { findModelOAuthProvider } from '@fizz/workspace/model-oauth'
import type { UpstreamModelsInput } from '@fizz/workspace'
import { store } from './state'

/**
 * 拉上游模型清单。
 *
 * - 带 `id`：用那份已存配置的 key（输入里的 apiKey 优先，空则解密已存的）；
 *   配置不存在直接抛错 —— 静默用「空 key 去探」只会得到一个莫名其妙的 401。
 * - 不带 `id`：用入参里的 kind / baseURL / apiKey 裸探，不落盘。
 */
export async function probeModelsFromUpstream(input: UpstreamModelsInput): Promise<string[]> {
  const saved = input.id ? store.snapshot().models.find((model) => model.id === input.id) : undefined
  if (input.id && !saved) throw new Error('模型配置不存在或已被删除')
  // OAuth 配置没有 API key：模型清单来自 Pi 内置目录；未登录时流程本身就没有可用凭据
  if (saved?.authMode === 'oauth') {
    const provider = findModelOAuthProvider(saved.oauthProvider)
    if (!provider) throw new Error('这份配置的 OAuth 厂商不受支持')
    if (!store.snapshot().modelOAuth?.[provider.id]?.credential) {
      throw new Error(`尚未登录 ${provider.label}：请先完成 OAuth 登录再拉取模型`)
    }
    return await listOAuthProviderModels(provider.id)
  }
  // 编辑时空 key 与保存语义一致：复用原密钥，仅在服务端解密，不回传客户端。
  const apiKey = input.apiKey?.trim() || (saved ? store.decryptSecret(saved.apiKey) : '')
  return probeUpstreamModels({ ...input, apiKey })
}
