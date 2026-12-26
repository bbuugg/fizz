import type { TreeGroup, TreeItem } from '../shared/types'

export interface RepoFile {
  path: string
  size: number
}

export interface GroupedFiles {
  groups: TreeGroup[]
  allGroups: TreeGroup[]
  fileCount: number
}

const SHARD_SUFFIX_RE = /-\d{5}-of-\d{5}(?=\.gguf$)/i
const QUANT_TOKEN_RE = /(?:^|[-_.\s])((?:i?q)\d+(?:_[a-z0-9]+)*|(?:fp|bf|f)\d+)(?=$|[-_.\s])/i

function basename(path: string): string {
  const index = path.lastIndexOf('/')
  return index >= 0 ? path.slice(index + 1) : path
}

function findQuantToken(text: string): string {
  const matches = [...text.matchAll(new RegExp(QUANT_TOKEN_RE.source, 'gi'))]
  return matches.length ? matches[matches.length - 1][1] : ''
}

function inferBitFromToken(token: string): number | null {
  const q = token.match(/^(?:i?q)(\d+)/i)
  if (q) return Number(q[1])
  const f = token.match(/^(?:fp|bf|f)(\d+)/i)
  if (f) return Number(f[1])
  return null
}

function inferBit(text: string): number | null {
  const token = findQuantToken(text)
  if (token) return inferBitFromToken(token)
  const bare = text.match(/(?:^|[-_.\s])((?:i?q|fp|bf|f)(\d+))(?=$|[-_.\s])/i)
  if (bare) return Number(bare[2])
  return null
}

function buildItem(paths: string[], sizeByPath: Map<string, number>): TreeItem {
  const sortedPaths = [...paths].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
  const sizes = sortedPaths.map((path) => sizeByPath.get(path) ?? 0)
  const total = sortedPaths.length
  const size = sizes.reduce((sum, value) => sum + value, 0)

  const fileName = basename(sortedPaths[0] ?? '')
  const stem = fileName
    .replace(/\.gguf$/i, '')
    .replace(/-\d{5}-of-\d{5}$/i, '')
  const pathStem = (sortedPaths[0] ?? '')
    .replace(/\.gguf$/i, '')
    .replace(/-\d{5}-of-\d{5}$/i, '')
  const quant = findQuantToken(stem) || findQuantToken(basename(pathStem))
  const isMmproj = /^mmproj/i.test(stem) || stem.toLowerCase().includes('mmproj')

  // 单文件展示量化标记（q4_k_m）；分片文件保留完整模型名（去掉分片后缀）便于同组区分
  let label = stem || fileName
  if (isMmproj || total > 1) label = stem
  else if (quant) label = quant

  const bit = quant ? inferBitFromToken(quant) : inferBit(stem)
  return {
    label,
    paths: sortedPaths,
    sizes,
    total,
    size,
    bit: bit !== null && Number.isFinite(bit) && bit > 0 ? bit : null
  }
}

function sortItems(items: TreeItem[]): TreeItem[] {
  return [...items].sort((a, b) => a.label.localeCompare(b.label, 'en', { numeric: true }))
}

/**
 * 把仓库文件列表按量化位宽分组：
 * - 分片文件 `xxx-00001-of-00004.gguf` 合并成一项（paths/sizes 按分片顺序展开）；
 * - 量化位宽从文件名里的量化标记推断（q4_k_m → 4，fp16 → 16，mmproj-BF16 → 16）；
 * - 认不出位宽的 GGUF 归到 unknown 组；非 GGUF 文件单独归到 other 组（仅 allGroups）。
 */
export function groupRepoFiles(files: RepoFile[]): GroupedFiles {
  const unique = new Map<string, number>()
  for (const file of files) {
    if (!file || typeof file.path !== 'string') continue
    const path = file.path.trim().replace(/^\/+/, '')
    if (!path || path.endsWith('/')) continue
    if (path.split('/').some((segment) => segment === '..' || segment === '.')) continue
    const size = Number.isFinite(file.size) && file.size > 0 ? Math.round(file.size) : 0
    if (!unique.has(path) || (unique.get(path) ?? 0) < size) unique.set(path, size)
  }

  const ggufGroups = new Map<string, string[]>()
  const others: RepoFile[] = []
  for (const [path, size] of unique) {
    if (!/\.gguf$/i.test(path)) {
      others.push({ path, size })
      continue
    }
    const baseKey = path.replace(SHARD_SUFFIX_RE, '')
    const list = ggufGroups.get(baseKey)
    if (list) list.push(path)
    else ggufGroups.set(baseKey, [path])
  }

  const byBit = new Map<number, TreeItem[]>()
  const unknown: TreeItem[] = []
  for (const paths of ggufGroups.values()) {
    const item = buildItem(paths, unique)
    if (item.bit !== null) {
      const list = byBit.get(item.bit)
      if (list) list.push(item)
      else byBit.set(item.bit, [item])
    } else {
      unknown.push(item)
    }
  }

  const quantGroups: TreeGroup[] = [...byBit.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([bit, items]) => ({
      key: `quant:${bit}`,
      bit,
      kind: 'quant' as const,
      items: sortItems(items)
    }))
  if (unknown.length) {
    quantGroups.push({
      key: 'unknown',
      bit: null,
      kind: 'unknown' as const,
      items: sortItems(unknown)
    })
  }

  const groups = quantGroups
  let allGroups = groups
  if (others.length) {
    others.sort((a, b) => a.path.localeCompare(b.path, 'en', { numeric: true }))
    allGroups = [
      ...groups,
      {
        key: 'other',
        bit: null,
        kind: 'other',
        items: others.map((file) => ({
          label: file.path,
          paths: [file.path],
          sizes: [file.size],
          total: 1,
          size: file.size,
          bit: null
        }))
      }
    ]
  }

  return { groups, allGroups, fileCount: unique.size }
}
