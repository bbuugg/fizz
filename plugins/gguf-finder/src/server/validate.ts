import { isMirrorBase } from '../shared/format'
import {
  PAGE_SIZE,
  SORT_KEYS,
  type MirrorBase,
  type ReadmeRequest,
  type SearchRequest,
  type SortKey,
  type TreeRequest
} from '../shared/types'

export function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

export function parseMirror(value: unknown): MirrorBase {
  return isMirrorBase(value) ? value : 'https://hf-mirror.com'
}

export function parseRepoId(value: unknown): string {
  const raw = typeof value === 'string' ? value.trim() : ''
  if (!raw) throw new Error('缺少模型仓库 ID')
  if (raw.length > 200) throw new Error('模型仓库 ID 过长')
  const parts = raw.split('/')
  if (parts.length !== 2) throw new Error('模型仓库 ID 格式应为 作者/模型名')
  for (const part of parts) {
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(part) || part === '.' || part === '..') {
      throw new Error('模型仓库 ID 含非法字符')
    }
  }
  return raw
}

function parseSort(value: unknown): SortKey {
  return typeof value === 'string' && (SORT_KEYS as readonly string[]).includes(value)
    ? (value as SortKey)
    : 'trendingScore'
}

function parseLimit(value: unknown): number {
  const n = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : PAGE_SIZE
  return Math.min(Math.max(n, 1), 50)
}

export function parseSearchRequest(payload: unknown): SearchRequest {
  const raw = asRecord(payload)
  const query = typeof raw.query === 'string' ? raw.query.trim().slice(0, 120) : ''
  const pipelineTag =
    typeof raw.pipelineTag === 'string' ? raw.pipelineTag.trim().slice(0, 80) : ''
  const cursor = typeof raw.cursor === 'string' ? raw.cursor.slice(0, 2000) : ''
  return {
    query,
    sort: parseSort(raw.sort),
    pipelineTag,
    mirror: parseMirror(raw.mirror),
    cursor,
    limit: parseLimit(raw.limit)
  }
}

export function parseTreeRequest(payload: unknown): TreeRequest {
  const raw = asRecord(payload)
  return {
    repoId: parseRepoId(raw.repoId),
    mirror: parseMirror(raw.mirror),
    force: raw.force === true
  }
}

export function parseReadmeRequest(payload: unknown): ReadmeRequest {
  const raw = asRecord(payload)
  return {
    repoId: parseRepoId(raw.repoId),
    mirror: parseMirror(raw.mirror),
    force: raw.force === true
  }
}
