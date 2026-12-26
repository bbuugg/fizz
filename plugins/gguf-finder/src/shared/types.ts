/** 插件前端半与服务端半共用的数据类型与常量。 */

export const MIRROR_BASES = [
  'https://hf-mirror.com',
  'https://modelscope.cn',
  'https://huggingface.co',
  'https://hf.co'
] as const

export type MirrorBase = (typeof MIRROR_BASES)[number]

export const SORT_KEYS = [
  'trendingScore',
  'downloads',
  'likes',
  'lastModified',
  'createdAt'
] as const

export type SortKey = (typeof SORT_KEYS)[number]

export const PAGE_SIZE = 30

export interface ModelSummary {
  id: string
  author: string
  name: string
  pipelineTag: string
  params: string
  downloads: number
  likes: number
  createdAt: string
  tags: string[]
}

export interface SearchRequest {
  query: string
  sort: SortKey
  pipelineTag: string
  mirror: MirrorBase
  cursor: string
  limit: number
}

export interface SearchResponse {
  ok: true
  models: ModelSummary[]
  nextCursor: string
  source: MirrorBase
  requestedMirror: MirrorBase
  fallback: boolean
}

export type TreeGroupKind = 'quant' | 'unknown' | 'other'

export interface TreeItem {
  label: string
  paths: string[]
  sizes: number[]
  total: number
  size: number
  bit: number | null
}

export interface TreeGroup {
  key: string
  bit: number | null
  kind: TreeGroupKind
  items: TreeItem[]
}

export interface TreeRequest {
  repoId: string
  mirror: MirrorBase
  force?: boolean
}

export interface TreeResponse {
  ok: true
  repoId: string
  mirror: MirrorBase
  requestedMirror: MirrorBase
  fallback: boolean
  groups: TreeGroup[]
  allGroups: TreeGroup[]
  fileCount: number
}

export interface ReadmeRequest {
  repoId: string
  mirror: MirrorBase
  force?: boolean
}

export interface ReadmeResponse {
  ok: true
  repoId: string
  mirror: MirrorBase
  markdown: string
}
