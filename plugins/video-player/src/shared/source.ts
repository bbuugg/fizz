export type VideoFormat = 'native' | 'hls' | 'flv'
export type FormatChoice = 'auto' | VideoFormat
export interface VideoSource {
  url: string
  name: string
  format: VideoFormat
  network: boolean
  /** HTTP-FLV 默认直播；本地文件固定为点播。HLS 以清单为准。 */
  live?: boolean
}

export function basename(path: string): string {
  return path.split(/[\\/]/).pop() || ''
}

export function detectFormat(url: string, name?: string): VideoFormat {
  let path = name ?? url
  if (!name) {
    try { path = new URL(url).pathname } catch { path = url.split(/[?#]/)[0] }
  }
  if (/\.m3u8$/i.test(path)) return 'hls'
  if (/\.flv$/i.test(path)) return 'flv'
  return 'native'
}

/** 网络地址只接受 HTTP(S)；不持久化签名 URL，也不以它作标签标题或错误详情。 */
export function networkSource(input: string, choice: FormatChoice, flvLive = true): VideoSource {
  let url: URL
  try { url = new URL(input.trim()) } catch { throw new Error('invalidUrl') }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('invalidUrl')
  let name = basename(url.pathname) || url.hostname
  try { name = decodeURIComponent(name) } catch { /* 保留原始文件名 */ }
  return { url: url.href, name, format: choice === 'auto' ? detectFormat(url.href) : choice, network: true, live: flvLive }
}

/** Blob 没有相对资源基址，因此本地 m3u8 需要另外实现受限分片加载，不能冒充已支持。 */
export function localSource(url: string, name: string): VideoSource {
  if (!url.startsWith('blob:')) throw new Error('invalidFile')
  const format = detectFormat(url, name)
  if (format === 'hls') throw new Error('localHls')
  return { url, name: basename(name), format, network: false }
}

export function liveEdge(ranges: Pick<TimeRanges, 'length' | 'start' | 'end'>): number | null {
  if (!ranges.length) return null
  const i = ranges.length - 1
  return Math.max(ranges.start(i), ranges.end(i) - 1)
}

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '--:--'
  const n = Math.floor(seconds)
  const s = String(n % 60).padStart(2, '0')
  const m = Math.floor(n / 60) % 60
  return n >= 3600 ? `${Math.floor(n / 3600)}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`
}
