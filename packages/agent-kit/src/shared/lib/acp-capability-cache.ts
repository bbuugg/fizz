/**
 * ACP 能力的**进程内缓存**（`agentId::modelId` → 探针结果）。
 *
 * 为什么需要：模型清单（`/models`）与能力（`/capabilities`）原本是两次探针，各自
 * `spawn` 一个 agent 进程问一句 —— 切到一个没缓存过的 agent 时会同时起两个进程。
 * 两者的内容完全重叠（capabilities 的 `models` 就是模型清单），所以模型清单那次
 * 顺带把完整能力存下来，选中同一个 agent 时直接复用，不再起第二个进程。
 *
 * 只活在内存里：能力跟进程 / 环境走，跨启动未必还成立（与草稿探测的缓存同一口径）。
 * 刷新按钮（`force`）会覆盖同一条；agent 换了命令 / 参数后由用户刷新清掉。
 */
import type { AcpProbeResult } from '@fizz/acp'

const cache = new Map<string, AcpProbeResult>()

function keyOf(agentId: string, modelId?: string): string {
  return `${agentId}::${modelId ?? ''}`
}

export function getCachedAcpCapabilities(
  agentId: string,
  modelId?: string
): AcpProbeResult | undefined {
  return cache.get(keyOf(agentId, modelId))
}

export function setCachedAcpCapabilities(
  agentId: string,
  modelId: string | undefined,
  result: AcpProbeResult
): void {
  cache.set(keyOf(agentId, modelId), result)
}

/** 清空（测试用；产品里缓存跟着页面活，不主动清） */
export function clearAcpCapabilityCache(): void {
  cache.clear()
}
