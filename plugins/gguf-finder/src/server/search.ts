import {
  MIRROR_BASES,
  type MirrorBase,
  type ModelSummary,
  type SearchRequest,
  type SearchResponse
} from '../shared/types'
import { extractParams } from '../shared/format'
import { briefError, fetchWithRetry, parseNextCursor, readErrorMessage } from './http'
import { parseSearchRequest } from './validate'

const SEARCH_TIMEOUT_MS = 9_000

interface RawModel {
  id?: unknown
  modelId?: unknown
  pipeline_tag?: unknown
  downloads?: unknown
  likes?: unknown
  createdAt?: unknown
  lastModified?: unknown
  tags?: unknown
}

function normalizeModel(raw: RawModel): ModelSummary | null {
  const id =
    typeof raw.id === 'string' && raw.id.trim()
      ? raw.id.trim()
      : typeof raw.modelId === 'string' && raw.modelId.trim()
        ? raw.modelId.trim()
        : ''
  if (!id) return null
  const slash = id.indexOf('/')
  const author = slash > 0 ? id.slice(0, slash) : ''
  const name = slash > 0 ? id.slice(slash + 1) : id
  const tags = Array.isArray(raw.tags)
    ? raw.tags.filter((tag): tag is string => typeof tag === 'string').slice(0, 80)
    : []
  const downloads =
    typeof raw.downloads === 'number' && Number.isFinite(raw.downloads) && raw.downloads > 0
      ? raw.downloads
      : 0
  const likes =
    typeof raw.likes === 'number' && Number.isFinite(raw.likes) && raw.likes > 0 ? raw.likes : 0
  const pipelineTag = typeof raw.pipeline_tag === 'string' ? raw.pipeline_tag : ''
  const createdAt =
    typeof raw.createdAt === 'string'
      ? raw.createdAt
      : typeof raw.lastModified === 'string'
        ? raw.lastModified
        : ''
  return {
    id,
    author,
    name,
    pipelineTag,
    params: extractParams(name, tags),
    downloads,
    likes,
    createdAt,
    tags
  }
}

function searchBases(mirror: MirrorBase): MirrorBase[] {
  const baseOrder: MirrorBase[] =
    mirror === 'https://modelscope.cn'
      ? ['https://hf-mirror.com', 'https://huggingface.co', 'https://hf.co']
      : [mirror, 'https://hf-mirror.com', 'https://huggingface.co', 'https://hf.co']
  const seen = new Set<MirrorBase>()
  const result: MirrorBase[] = []
  for (const base of baseOrder) {
    if (seen.has(base)) continue
    seen.add(base)
    result.push(base)
  }
  // 保证所有候选都来自同一组镜像常量，避免拼出非法 base
  return result.filter((base) => (MIRROR_BASES as readonly string[]).includes(base))
}

export async function searchModels(
  payload: unknown,
  signal?: AbortSignal
): Promise<SearchResponse> {
  const request: SearchRequest = parseSearchRequest(payload)
  const failures: string[] = []

  for (const base of searchBases(request.mirror)) {
    if (signal?.aborted) throw new Error('请求已取消')
    const params = new URLSearchParams()
    if (request.query) params.set('search', request.query)
    params.set('filter', 'gguf')
    params.set('sort', request.sort)
    params.set('direction', '-1')
    params.set('limit', String(request.limit))
    if (request.pipelineTag) params.set('pipeline_tag', request.pipelineTag)
    if (request.cursor) params.set('cursor', request.cursor)
    const url = `${base}/api/models?${params.toString()}`

    try {
      const res = await fetchWithRetry(
        url,
        { headers: { Accept: 'application/json' } },
        SEARCH_TIMEOUT_MS,
        signal,
        2
      )
      if (!res.ok) throw new Error(await readErrorMessage(res))
      const data: unknown = await res.json()
      if (!Array.isArray(data)) {
        const record = data && typeof data === 'object' ? (data as Record<string, unknown>) : {}
        const message = typeof record.error === 'string' ? record.error : '上游返回格式异常'
        throw new Error(message)
      }
      const models = data
        .map((item) => normalizeModel((item ?? {}) as RawModel))
        .filter((item): item is ModelSummary => item !== null)
      const nextCursor = parseNextCursor(res.headers.get('link'))
      return {
        ok: true,
        models,
        nextCursor,
        source: base,
        requestedMirror: request.mirror,
        fallback: base !== request.mirror
      }
    } catch (err) {
      if (signal?.aborted) throw new Error('请求已取消')
      failures.push(`${new URL(base).host}：${briefError(err)}`)
    }
  }

  throw new Error(`搜索失败：${failures.join('；')}`)
}
