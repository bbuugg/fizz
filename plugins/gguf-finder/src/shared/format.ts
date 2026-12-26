import { MIRROR_BASES, type MirrorBase } from './types'

export function isMirrorBase(value: unknown): value is MirrorBase {
  return typeof value === 'string' && (MIRROR_BASES as readonly string[]).includes(value)
}

/** 下载量 / 点赞数：48935010 → 48.94M，5148 → 5.15K */
export function humanizeCount(value: number): string {
  const n = Number.isFinite(value) && value > 0 ? value : 0
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2)}B`
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`
  if (n >= 1_000) return `${(n / 1_000).toFixed(2)}K`
  return String(Math.round(n))
}

/** 字节数：snake_case 体积展示，1024 进制，>=100 不显示小数 */
export function formatBytes(bytes: number): string {
  const n = Number.isFinite(bytes) && bytes > 0 ? bytes : 0
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = n
  let index = 0
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024
    index++
  }
  if (index === 0) return `${Math.round(value)} ${units[0]}`
  return `${value >= 100 ? value.toFixed(0) : value.toFixed(2)} ${units[index]}`
}

/** 从模型名里提取参数规模（Qwen4-35B-A3B → 35B；Llama-3.1-8B → 8B） */
export function extractParams(name: string, tags: string[] = []): string {
  const pattern = /(?:^|[-_/ ])v?(\d+(?:\.\d+)?)([BbMm])(?=$|[-_/ ])/
  const hit = name.match(pattern)
  if (hit) return `${hit[1]}${hit[2].toUpperCase()}`
  for (const tag of tags) {
    const tagHit = tag.match(/(?:^|[-_/ ])(\d+(?:\.\d+)?)([BbMm])(?=$|[-_/ ])/)
    if (tagHit) return `${tagHit[1]}${tagHit[2].toUpperCase()}`
  }
  return ''
}

export function encodeRepoPath(repoId: string): string {
  return repoId
    .split('/')
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join('/')
}

export function encodeFilePath(path: string): string {
  return path
    .split('/')
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join('/')
}

/** 根据镜像源与仓库/文件路径生成直链 */
export function buildFileUrl(mirror: MirrorBase, repoId: string, path: string): string {
  const repo = encodeRepoPath(repoId)
  const file = encodeFilePath(path)
  if (mirror === 'https://modelscope.cn') {
    return `${mirror}/models/${repo}/resolve/master/${file}?view=false`
  }
  return `${mirror}/${repo}/resolve/main/${file}`
}

/** 模型在镜像源上的主页 */
export function buildRepoPageUrl(mirror: MirrorBase, repoId: string): string {
  const repo = encodeRepoPath(repoId)
  if (mirror === 'https://modelscope.cn') return `${mirror}/models/${repo}`
  return `${mirror}/${repo}`
}

export function formatShortDate(iso: string, language: 'zh' | 'en'): string {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  if (language === 'en') {
    return date.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })
  }
  return date.toLocaleDateString('zh-CN', { year: 'numeric', month: 'short', day: 'numeric' })
}
