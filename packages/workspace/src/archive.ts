/** 文件管理器的格式识别规则：复合扩展名必须先于单流扩展名匹配。 */
export type FmArchiveFormat = 'zip' | 'tar' | 'tar.gz' | 'tar.xz' | 'tar.bz2' | 'gz' | 'xz' | 'bz2'
export const FM_COMPRESS_FORMATS = ['zip', 'tar', 'tar.gz', 'tar.xz', 'gz', 'xz'] as const
const suffixes: [string, FmArchiveFormat][] = [
  ['tar.gz', 'tar.gz'], ['tar.xz', 'tar.xz'], ['tar.bz2', 'tar.bz2'],
  ['tgz', 'tar.gz'], ['txz', 'tar.xz'], ['tbz2', 'tar.bz2'], ['tbz', 'tar.bz2'],
  ['zip', 'zip'], ['tar', 'tar'], ['gz', 'gz'], ['xz', 'xz'], ['bz2', 'bz2']
]

export function fmArchiveFormat(name: string): FmArchiveFormat | null {
  return suffixes.find(([ext]) => name.toLowerCase().endsWith(`.${ext}`))?.[1] ?? null
}

export function fmArchiveBaseName(name: string): string {
  const ext = suffixes.find(([ext]) => name.toLowerCase().endsWith(`.${ext}`))?.[0]
  return ext ? name.slice(0, -ext.length - 1) : name
}

export function fmArchiveFileName(name: string): string {
  const trimmed = name.trim()
  return trimmed && !fmArchiveFormat(trimmed) ? `${trimmed}.zip` : trimmed
}

export interface FmExtractOptions {
  /** 缺省 = 全部；指定目录时包含它的所有后代。空数组不代表全部，服务端会拒绝。 */
  files?: string[]
  /** 只解压此前缀之下的内容，并从落盘路径去掉此前缀（按完整路径段匹配）。 */
  stripPrefix?: string
}
