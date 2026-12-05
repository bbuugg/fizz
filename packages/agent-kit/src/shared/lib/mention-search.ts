/**
 * 输入框 `@` 文件搜索的**客户端节流 + 结果缓存**（纯逻辑，不碰 React / 编辑器）。
 *
 * 为什么需要它（服务端已经改成内存索引了，这里省的是另一笔账）：
 * - **防抖救不了慢输入**：逐字删 / 重打同一个词、`@` 关了又开，都会重新打一次接口；
 * - **连打时请求会挤在一起**：一个字符一次请求，服务端再快也要排队，序号守卫只能丢结果；
 * - 结果缓存还能让「退格回到上一个词」瞬间出列表，不用等往返。
 *
 * 三个旋钮（都是 UI 侧口径，与索引的 TTL 无关）：
 * - `minIntervalMs`：两次真实请求的最小间隔（节流）；
 * - `cacheLimit`：缓存多少条查询（LRU）；
 * - `cacheTtlMs`：单条结果认多久 —— 刚建的文件不能被一份老结果挡在外面。
 *
 * 时间与等待都从外部注入，测试里不用真的 sleep。
 */
import type { FsSearchResult } from '@fizz/contracts/agent-api'

export interface MentionSearchOptions {
  /** 真正发请求的那次调用（工作区在调用方的闭包里现读） */
  search: (query: string) => Promise<FsSearchResult>
  /** 缓存多少条查询（0 / 缺省 40） */
  cacheLimit?: number
  /** 缓存多久算过期（缺省 20s）：新上传 / 新建的文件不能永远搜不到 */
  cacheTtlMs?: number
  /** 两次真实请求的最小间隔（缺省 250ms） */
  minIntervalMs?: number
  now?: () => number
  wait?: (ms: number) => Promise<void>
}

export interface MentionSearcher {
  /** 同一个查询命中缓存就不再打接口 */
  search(query: string): Promise<FsSearchResult>
  /** 工作区变了：缓存与节流窗口一起作废（换了工作区不能拿去重的结果） */
  reset(): void
}

/** 缓存键：大小写与首尾空白不影响结果（服务端就是按这个口径比的） */
function cacheKeyOf(query: string): string {
  return query.trim().toLowerCase()
}

interface CachedResult {
  result: FsSearchResult
  at: number
}

export function createMentionSearcher(options: MentionSearchOptions): MentionSearcher {
  const cacheLimit = Math.max(0, options.cacheLimit ?? 40)
  const cacheTtl = Math.max(0, options.cacheTtlMs ?? 20_000)
  const minInterval = Math.max(0, options.minIntervalMs ?? 250)
  const now = options.now ?? Date.now
  const wait =
    options.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  /** 插入顺序即新旧：命中时重新 set 一次当 LRU 提升 */
  const cache = new Map<string, CachedResult>()
  /** 同一条查询正在飞：别为它再发一次 */
  const inflight = new Map<string, Promise<FsSearchResult>>()
  let lastStartedAt = Number.NEGATIVE_INFINITY
  /** reset 后递增；旧工作区的请求即使晚返回，也不能再写入新工作区的缓存 */
  let generation = 0
  /** 节流的排队链：并发进来的多个查询也得一个接一个地拿时间片 */
  let gate: Promise<void> = Promise.resolve()

  /** 挪到队首（LRU），**不动**过期时间：读得多不等于结果新 */
  function touch(key: string, entry: CachedResult): void {
    if (cacheLimit === 0) return
    cache.delete(key)
    cache.set(key, entry)
    while (cache.size > cacheLimit) {
      const oldest = cache.keys().next()
      if (oldest.done) return
      cache.delete(oldest.value)
    }
  }

  function remember(key: string, result: FsSearchResult): void {
    touch(key, { result, at: now() })
  }

  /** 命中且没过期才算命中 */
  function recall(key: string): FsSearchResult | null {
    const cached = cache.get(key)
    if (!cached) return null
    if (now() - cached.at > cacheTtl) {
      cache.delete(key)
      return null
    }
    return cached.result
  }

  /** 等到下一个允许发请求的时刻（并把它占住） */
  function takeSlot(): Promise<void> {
    const turn = gate.then(async () => {
      const elapsed = now() - lastStartedAt
      if (elapsed < minInterval) await wait(minInterval - elapsed)
      lastStartedAt = now()
    })
    gate = turn.then(
      () => undefined,
      () => undefined
    )
    return turn
  }

  function run(key: string, rawQuery: string): Promise<FsSearchResult> {
    const runGeneration = generation
    const task = (async () => {
      await takeSlot()
      // 等节流的这段时间里可能已经被别处填进缓存（`@` 关了又开）
      const settled = recall(key)
      if (settled) return settled
      const result = await options.search(rawQuery)
      // 工作区切换后，旧请求的结果仍可返回给发起它的调用方，但不能污染新缓存。
      if (runGeneration === generation) remember(key, result)
      return result
    })()
    inflight.set(key, task)
    return task.finally(() => {
      if (inflight.get(key) === task) inflight.delete(key)
    })
  }

  return {
    search(query) {
      const key = cacheKeyOf(query)
      const cached = recall(key)
      if (cached) {
        // LRU：命中的挪到队首，避免被后进来的长尾挤掉（过期时间不跟着刷新）
        const entry = cache.get(key)
        if (entry) touch(key, entry)
        return Promise.resolve(cached)
      }
      return inflight.get(key) ?? run(key, query)
    },
    reset() {
      generation += 1
      cache.clear()
      inflight.clear()
      lastStartedAt = Number.NEGATIVE_INFINITY
    }
  }
}
