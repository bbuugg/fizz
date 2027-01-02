import type { Request, Response } from 'playwright'
import type { BrowserNetworkBody, BrowserNetworkDetail } from '@fizz/workspace/browser-types'

const limit = 512 * 1024
const sensitive =
  /authorization|cookie|password|passwd|token|api[-_]?key|secret|session|credential|signature|csrf|xsrf|^key$|^code$/i

function mask(text: string) {
  return text
    .replace(/\bBearer\s+[^\s"']+/gi, 'Bearer ***')
    .replace(/([?&][^=&\s]*(?:token|key|secret|signature|password|session|code)[^=&\s]*=)[^&\s#]*/gi, '$1***')
    .replace(
      /\b(authorization|cookie|password|passwd|[\w-]*token|api[-_]?key|secret)["']?\s*[:=]\s*[^\n]*/gi,
      '$1: ***'
    )
}

function pairs(entries: Iterable<[string, string]>) {
  return Array.from(entries, ([key, value]) => `${key}: ${sensitive.test(key) ? '***' : mask(value)}`)
    .join('\n')
    .slice(0, 32768)
}

function sanitize(text: string) {
  try {
    let changed = false
    const sanitized = JSON.stringify(JSON.parse(text), (key, value) => {
      const result = sensitive.test(key) && !(key === 'code' && typeof value === 'number')
        ? '***' : typeof value === 'string' ? mask(value) : value
      if (result !== value) changed = true
      return result
    })
    return changed ? sanitized : text
  } catch {
    return mask(text)
  }
}

async function headers(source: Request | Response) {
  const list = await source.headersArray().catch(() => [])
  return pairs(list.map(({ name, value }) => [name, value] as [string, string]))
}

export async function networkDetail(req: Request, res?: Response): Promise<BrowserNetworkDetail> {
  const [requestHeaders, responseHeaders] = await Promise.all([headers(req), res ? headers(res) : ''])
  const t = req.timing()
  const ms = (a: number, b: number) => (a >= 0 && b >= a ? Math.round((b - a) * 10) / 10 : undefined)
  const type = req.headers()['content-type'] ?? ''
  const data = req.postDataBuffer()
  let payload = ''
  if (data?.length) {
    if (data.length > limit || /multipart|octet-stream/i.test(type) || data.includes(0))
      payload = `[${data.length} B]`
    else if (/x-www-form-urlencoded/i.test(type)) payload = pairs(new URLSearchParams(data.toString()))
    else payload = sanitize(data.toString())
  }
  return {
    requestHeaders,
    responseHeaders,
    payload,
    query: pairs(new URL(req.url()).searchParams),
    timing: {
      dns: ms(t.domainLookupStart, t.domainLookupEnd),
      connect: ms(t.connectStart, t.connectEnd),
      tls: ms(t.secureConnectionStart, t.connectEnd),
      wait: ms(t.requestStart, t.responseStart),
      download: ms(t.responseStart, t.responseEnd)
    }
  }
}

export async function networkBody(res: Response): Promise<BrowserNetworkBody> {
  const headers = res.headers()
  const mime = headers['content-type']?.split(';')[0].trim().toLowerCase() ?? ''
  if (Number(headers['content-length']) > limit) return { reason: 'large' }
  if (res.request().timing().responseEnd < 0) return { reason: 'pending' }
  const image = /^image\/(png|jpeg|gif|webp|avif)$/.test(mime)
  if (!image && mime && !/^(text\/)|json|javascript|xml|urlencoded/.test(mime)) return { reason: 'binary' }
  try {
    const data = await res.body()
    if (data.length > limit) return { reason: 'large' }
    if (image) return { image: `data:${mime};base64,${data.toString('base64')}` }
    if (data.includes(0)) return { reason: 'binary' }
    return { text: sanitize(data.toString()) }
  } catch {
    return { reason: 'unavailable' }
  }
}
