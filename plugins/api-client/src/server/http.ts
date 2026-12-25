/**
 * 服务端 HTTP 执行器：请求由服务端发出（绕开渲染端 CORS，也能访问内网与自签证书服务）。
 *
 * 语义约定：网络层失败不抛异常，而是返回 `status: 0 + error`，调用方只处理一种
 * 「拿到结果」的路径。
 */
import { STATUS_CODES } from 'node:http'
import { extname } from 'node:path'
import type { ApiBodyType, ApiHttpRequest, ApiHttpResponse } from '../shared/types'

/** undici 的最小类型（仅用到的部分），避免硬依赖其类型声明 */
type UndiciModule = {
  Agent: new (o: Record<string, unknown>) => unknown
  request: (
    url: string,
    init: Record<string, unknown>
  ) => Promise<{
    statusCode: number
    headers: unknown
    body: AsyncIterable<Buffer | string>
  }>
}

/** 补全协议头：用户常直接填 api.example.com/users，fetch 必须有协议 */
function withProtocol(url: string): string {
  if (!/^https?:\/\//i.test(url)) return 'http://' + url
  return url
}

function hasHeader(headers: Record<string, string>, name: string): boolean {
  const lower = name.toLowerCase()
  return Object.keys(headers).some((k) => k.toLowerCase() === lower)
}

function dropHeader(headers: Record<string, string>, name: string): void {
  const lower = name.toLowerCase()
  for (const k of Object.keys(headers)) {
    if (k.toLowerCase() === lower) delete headers[k]
  }
}

const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.pdf': 'application/pdf',
  '.zip': 'application/zip',
  '.gz': 'application/gzip',
  '.7z': 'application/x-7z-compressed',
  '.json': 'application/json',
  '.xml': 'application/xml',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.csv': 'text/csv',
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
}

function mimeOfFile(fileName: string): string {
  return MIME_BY_EXT[extname(fileName).toLowerCase()] ?? 'application/octet-stream'
}

/** 严格 base64 形状校验（Buffer.from 宽容解码会把非法字符静默丢掉） */
function decodeBase64Strict(value: string): Buffer | null {
  const normalized = value.trim()
  if (!normalized || !/^[A-Za-z0-9+/]+={0,2}$/.test(normalized) || normalized.length % 4 !== 0) {
    return null
  }
  return Buffer.from(normalized, 'base64')
}

interface PreparedBody {
  body?: RequestInit['body']
  contentType?: string | null
  error?: string
}

async function prepareBody(req: ApiHttpRequest): Promise<PreparedBody> {
  const mode: ApiBodyType = req.bodyType ?? 'raw'
  if (mode === 'none') return {}
  if (mode === 'x-www-form-urlencoded') {
    const params = new URLSearchParams()
    for (const f of req.urlencoded ?? []) {
      if (f?.enabled === false) continue
      const key = (f?.key ?? '').trim()
      if (!key) continue
      params.append(key, f?.value ?? '')
    }
    const contentType = hasHeader(req.headers ?? {}, 'content-type')
      ? undefined
      : 'application/x-www-form-urlencoded'
    return { body: params.toString(), contentType }
  }
  if (mode === 'form-data') {
    const form = new FormData()
    for (const f of req.formFields ?? []) {
      if (f?.enabled === false) continue
      const key = (f?.key ?? '').trim()
      if (!key) continue
      if (f?.isFile) {
        const data = typeof f.dataBase64 === 'string' ? f.dataBase64.trim() : ''
        if (!data) return { error: `表单字段「${key}」还没有选择文件（或文件内容未随请求上送）` }
        const bytes = decodeBase64Strict(data)
        if (!bytes) return { error: `表单字段「${key}」的文件内容不是合法 base64` }
        const fileName = (f.fileName ?? '').trim() || 'file'
        form.append(key, new Blob([new Uint8Array(bytes)], { type: mimeOfFile(fileName) }), fileName)
      } else {
        form.append(key, String(f?.value ?? ''))
      }
    }
    return { body: form, contentType: null }
  }
  return { body: req.body }
}

function buildUndiciDispatcher(
  undici: UndiciModule,
  req: ApiHttpRequest
): { dispatcher?: unknown } {
  const opts: Record<string, unknown> = {}
  if (req.rejectUnauthorized === false) opts.connect = { rejectUnauthorized: false }
  if (!req.timeoutMs || req.timeoutMs <= 0) {
    opts.headersTimeout = 0
    opts.bodyTimeout = 0
  }
  if (Object.keys(opts).length) return { dispatcher: new undici.Agent(opts) }
  return {}
}

export async function executeHttp(
  req: ApiHttpRequest,
  signal?: AbortSignal
): Promise<ApiHttpResponse> {
  const start = performance.now()
  if (!req.url || !req.url.trim()) {
    return {
      ok: false,
      status: 0,
      statusText: '',
      headers: {},
      body: '',
      timeMs: Math.round(performance.now() - start),
      error: '请填写请求地址'
    }
  }
  const targetUrl = withProtocol(req.url.trim())
  const ctrl = new AbortController()
  const timer =
    req.timeoutMs && req.timeoutMs > 0 ? setTimeout(() => ctrl.abort(), req.timeoutMs) : null
  const onExternalAbort = (): void => ctrl.abort()
  if (signal) {
    if (signal.aborted) ctrl.abort()
    else signal.addEventListener('abort', onExternalAbort, { once: true })
  }
  const method = String(req.method || 'GET').toUpperCase()
  const reqHeaders: Record<string, string> = { ...(req.headers ?? {}) }
  // 帧头必须与实际正文一致，而长度只有运行时知道；cURL 导入常带旧值，undici 会直接报错
  dropHeader(reqHeaders, 'content-length')
  dropHeader(reqHeaders, 'transfer-encoding')
  const done = (
    ok: boolean,
    status: number,
    statusText: string,
    headers: Record<string, string>,
    body: string
  ): ApiHttpResponse => ({
    ok,
    status,
    statusText,
    headers,
    body,
    timeMs: Math.round(performance.now() - start)
  })
  const fail = (msg: string): ApiHttpResponse => ({
    ok: false,
    status: 0,
    statusText: '',
    headers: {},
    body: '',
    timeMs: Math.round(performance.now() - start),
    error: msg
  })

  try {
    const undici = (await import('undici').catch(() => null)) as UndiciModule | null
    const prepared = await prepareBody(req)
    if (prepared.error) return fail(prepared.error)
    if (prepared.contentType === null) dropHeader(reqHeaders, 'content-type')
    else if (prepared.contentType) reqHeaders['Content-Type'] = prepared.contentType
    const hasBody = prepared.body !== undefined

    // GET / HEAD 带 body：Node fetch 会拒绝，改走更底层的 undici.request
    if ((method === 'GET' || method === 'HEAD') && hasBody && undici) {
      const { dispatcher } = buildUndiciDispatcher(undici, req)
      const ures = await undici.request(targetUrl, {
        method,
        headers: reqHeaders,
        body: prepared.body as never,
        signal: ctrl.signal,
        dispatcher
      } as Record<string, unknown>)
      const headers: Record<string, string> = {}
      // undici 的 `headers` 是普通对象（小写键），不是 Fetch Headers；两种形状都认
      const rawHeaders = ures.headers as unknown
      if (rawHeaders && typeof (rawHeaders as { forEach?: unknown }).forEach === 'function') {
        ;(rawHeaders as { forEach: (cb: (v: string, k: string) => void) => void }).forEach((v, k) => {
          headers[k] = v
        })
      } else if (rawHeaders && typeof rawHeaders === 'object') {
        for (const [k, v] of Object.entries(rawHeaders as Record<string, unknown>)) {
          headers[k] = Array.isArray(v) ? v.join(', ') : String(v)
        }
      }
      let bodyText = ''
      for await (const chunk of ures.body) {
        bodyText += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8')
      }
      const status = ures.statusCode
      return done(status >= 200 && status < 300, status, STATUS_CODES[status] ?? '', headers, bodyText)
    }

    const init: RequestInit = {
      method,
      headers: reqHeaders,
      signal: ctrl.signal
    }
    if (hasBody) (init as { body?: unknown }).body = prepared.body
    if (undici) {
      const { dispatcher } = buildUndiciDispatcher(undici, req)
      ;(init as { dispatcher?: unknown }).dispatcher = dispatcher
    }
    const res = await fetch(targetUrl, init)
    const body = await res.text()
    const headers: Record<string, string> = {}
    res.headers.forEach((v, k) => {
      headers[k] = v
    })
    return done(res.ok, res.status, res.statusText, headers, body)
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e))
  } finally {
    if (timer) clearTimeout(timer)
    if (signal) signal.removeEventListener('abort', onExternalAbort)
  }
}
