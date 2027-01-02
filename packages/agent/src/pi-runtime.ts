/**
 * 进程内共享的 Pi `ModelRuntime`。
 *
 * 每轮对话、自动压缩、标题与 Git 提交都只按上游配置构建一次 Pi 运行时
 * （模型目录、凭据存储与 provider 注册），不再每次请求重建一份。
 * 配置键含凭据摘要，避免把明文 key 留在内存索引里。
 */
import { createHash } from 'node:crypto'
import { InMemoryCredentialStore } from '@earendil-works/pi-ai'
import { ModelRuntime } from '@earendil-works/pi-coding-agent'
import type { AiModelConfig } from '@fizz/workspace/model-settings'
import { modelOAuthCredentialStoreFor } from './model-oauth'

/** 最多保留的运行时数量；超出按最近最少使用淘汰并释放。 */
const MAX_SHARED_RUNTIMES = 8
const runtimes = new Map<string, Promise<ModelRuntime>>()

function runtimeKey(config: AiModelConfig): string {
  return createHash('sha256').update(JSON.stringify([
    config.id ?? '', config.kind, config.baseURL ?? '', config.model,
    config.apiStyle ?? '', config.apiKey ?? '',
    config.authMode ?? 'apiKey', config.oauthProvider ?? ''
  ])).digest('hex')
}

/** 同一上游配置共享一份 Pi 运行时。 */
export async function sharedPiRuntime(config: AiModelConfig): Promise<ModelRuntime> {
  const key = runtimeKey(config)
  const hit = runtimes.get(key)
  if (hit) {
    runtimes.delete(key)
    runtimes.set(key, hit)
    return hit
  }
  const created = ModelRuntime.create({
    credentials: modelOAuthCredentialStoreFor(config) ?? new InMemoryCredentialStore(),
    modelsPath: null,
    refreshOnCreate: false, allowModelNetwork: false
  }).catch(error => {
    runtimes.delete(key)
    throw error
  })
  runtimes.set(key, created)
  while (runtimes.size > MAX_SHARED_RUNTIMES) {
    const oldest = runtimes.entries().next().value
    if (!oldest) break
    const [oldKey, old] = oldest
    runtimes.delete(oldKey)
    void old.then(runtime => runtime.dispose()).catch(() => undefined)
  }
  return created
}

/** 测试清理用：释放全部共享运行时。 */
export async function disposeSharedPiRuntimes(): Promise<void> {
  const pending = [...runtimes.values()]
  runtimes.clear()
  await Promise.allSettled(pending.map(async runtime => (await runtime).dispose()))
}
