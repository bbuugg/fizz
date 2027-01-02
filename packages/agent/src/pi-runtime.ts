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

/** 缓存目标上限；活跃租约可暂时超出，释放后只淘汰空闲项。 */
const MAX_SHARED_RUNTIMES = 8
interface RuntimeEntry {
  runtime: Promise<ModelRuntime>
  references: number
}
const runtimes = new Map<string, RuntimeEntry>()

function trimIdleRuntimes(): void {
  for (const [key, entry] of runtimes) {
    if (runtimes.size <= MAX_SHARED_RUNTIMES) break
    if (entry.references) continue
    runtimes.delete(key)
    void entry.runtime.then(runtime => runtime.dispose()).catch(() => undefined)
  }
}

export interface PiRuntimeLease {
  runtime: ModelRuntime
  /** 幂等；必须在会话 / 请求结束后于 finally 中释放。 */
  release(): void
}

function runtimeKey(config: AiModelConfig): string {
  return createHash('sha256').update(JSON.stringify([
    config.id ?? '', config.kind, config.baseURL ?? '', config.model,
    config.apiStyle ?? '', config.apiKey ?? '',
    config.authMode ?? 'apiKey', config.oauthProvider ?? ''
  ])).digest('hex')
}

/** 同一上游配置共享运行时；创建中也计入租约，LRU 不能中止活跃请求。 */
export async function acquirePiRuntime(config: AiModelConfig): Promise<PiRuntimeLease> {
  const key = runtimeKey(config)
  let entry = runtimes.get(key)
  if (!entry) {
    entry = { references: 0, runtime: ModelRuntime.create({
      credentials: modelOAuthCredentialStoreFor(config) ?? new InMemoryCredentialStore(),
      modelsPath: null,
      refreshOnCreate: false, allowModelNetwork: false
    }) }
  }
  const current = entry
  runtimes.delete(key)
  runtimes.set(key, current)
  current.references++
  trimIdleRuntimes()
  let released = false
  const release = () => {
    if (released) return
    released = true
    current.references--
    trimIdleRuntimes()
  }
  try {
    return { runtime: await current.runtime, release }
  } catch (error) {
    if (runtimes.get(key) === current) runtimes.delete(key)
    release()
    throw error
  }
}

/** 测试清理用：强制释放全部共享运行时，不应用于活跃业务会话。 */
export async function disposeSharedPiRuntimes(): Promise<void> {
  const pending = [...runtimes.values()]
  runtimes.clear()
  await Promise.allSettled(pending.map(async entry => (await entry.runtime).dispose()))
}
