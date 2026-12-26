/**
 * 服务端 HTTP 执行器：请求由服务端发出（绕开渲染端 CORS，也能访问内网与自签证书服务）。
 *
 * 语义约定：网络层失败不抛异常，而是返回 `status: 0 + error`，调用方只处理一种
 * 「拿到结果」的路径。
 */
import { lookup } from 'node:dns'
import { randomUUID } from 'node:crypto'
import { STATUS_CODES, request as httpRequest, type IncomingHttpHeaders } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { extname } from 'node:path'
import { promisify } from 'node:util'
import { brotliDecompress, gunzip, inflate } from 'node:zlib'
import type { ApiBodyType, ApiHttpRequest, ApiHttpResponse } from '../shared/types'

const gunzipAsync = promisify(gunzip)
const inflateAsync = promisify(inflate)
const brotliAsync = promisify(brotliDecompress)

/** undici 的最小类型（仅用到的部分），避免硬依赖其类型声明 */
type UndiciModule = {
  Agent: new (o: Record<string, unknown>) => { close(): Promise<void> }
}

// 浏览器将 *.localhost 视作本机，系统 DNS 不一定如此。只改变连接地址，保留 Host 和 TLS SNI。
function isLocalDomain(host: string): boolean {
  return /\.localhost\.?$/i.test(host)
}

function localLookup(host: string, options: { all?: boolean; family?: number }, callback: (...args: any[]) => void) {
  // fetch 跟随重定向时会复用 dispatcher，不能把其他域名也送到本机。
  if (!isLocalDomain(host)) return lookup(host, options, callback)
  const addresses = [{ address: '127.0.0.1', family: 4 }, { address: '::1', family: 6 }]
    .filter(({ family }) => !options.family || family === options.family)
  if (options.all) callback(null, addresses)
  else callback(null, addresses[0].address, addresses[0].family)
}

function networkError(error: unknown): string {
  if (!(error instanceof Error)) return String(error)
  const cause = error.cause instanceof Error ? error.cause : error
  if (cause instanceof AggregateError && cause.errors.length) {
    return cause.errors.map((e) => e instanceof Error ? e.message : String(e)).join('; ')
  }
  return cause.message || error.message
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
    const encoded = params.toString()
    // 没填任何参数 = 没有请求体；否则 GET / HEAD 会被 fetch 按「带 body」拒绝
    if (!encoded) return {}
    const contentType = hasHeader(req.headers ?? {}, 'content-type')
      ? undefined
      : 'application/x-www-form-urlencoded'
    return { body: encoded, contentType }
  }
  if (mode === 'form-data') {
    const form = new FormData()
    let appended = 0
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
        appended++
      } else {
        form.append(key, String(f?.value ?? ''))
        appended++
      }
    }
    if (!appended) return {}
    return { body: form, contentType: null }
  }
  // raw 模式清空编辑器后 req.body 是空串：按「没有请求体」处理，避免 GET / HEAD 报错
  if (req.body === undefined || req.body === null || req.body === '') return {}
  return { body: req.body }
}

function normalizeNodeHeaders(raw: IncomingHttpHeaders): Record<string, string> {
  const headers: Record<string, string> = {}
  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined) continue
    headers[key] = Array.isArray(value) ? value.join(', ') : String(value)
  }
  return headers
}

/** FormData 在原生 http/https 下要自己拼 multipart；返回最终请求体与带 boundary 的 Content-Type */
async function serializeFormData(
  form: FormData
): Promise<{ buffer: Buffer; contentType: string }> {
  const boundary = `----FizzFormBoundary${randomUUID().replace(/-/g, '')}`
  const escapeName = (value: string): string => value.replace(/"/g, '%22').replace(/[\r\n]/g, ' ')
  const chunks: Buffer[] = []
  for (const [name, value] of form.entries()) {
    const safeName = escapeName(name)
    if (typeof value === 'string') {
      chunks.push(
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="${safeName}"\r\n\r\n${value}\r\n`,
          'utf8'
        )
      )
      continue
    }
    const fileName = escapeName(value.name || 'file')
    const type = value.type || 'application/octet-stream'
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${safeName}"; filename="${fileName}"\r\nContent-Type: ${type}\r\n\r\n`,
        'utf8'
      )
    )
    chunks.push(Buffer.from(await value.arrayBuffer()))
    chunks.push(Buffer.from('\r\n', 'utf8'))
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`, 'utf8'))
  return { buffer: Buffer.concat(chunks), contentType: `multipart/form-data; boundary=${boundary}` }
}

async function bodyToBuffer(
  body: unknown
): Promise<{ buffer: Buffer; contentType?: string } | null> {
  if (body === undefined || body === null) return null
  if (typeof body === 'string') return { buffer: Buffer.from(body, 'utf8') }
  if (body instanceof URLSearchParams) return { buffer: Buffer.from(body.toString(), 'utf8') }
  if (body instanceof FormData) return serializeFormData(body)
  if (Buffer.isBuffer(body)) return { buffer: body }
  if (body instanceof Uint8Array) return { buffer: Buffer.from(body) }
  if (body instanceof ArrayBuffer) return { buffer: Buffer.from(body) }
  return { buffer: Buffer.from(String(body), 'utf8') }
}

/**
 * 带请求体的 GET / HEAD 走原生 http/https。
 *
 * Node 的 fetch（undici fetch）会直接拒绝 GET/HEAD body；`undici.request` 虽然允许，
 * 但插件安装在用户目录里时解析不到宿主依赖，不能依赖它一定存在。
 */
async function requestNative(
  targetUrl: string,
  method: string,
  headers: Record<string, string>,
  payload: { buffer: Buffer; contentType?: string } | null,
  signal: AbortSignal,
  rejectUnauthorized: boolean | undefined
): Promise<{ status: number; headers: Record<string, string>; body: Buffer }> {
  const url = new URL(targetUrl)
  const finalHeaders: Record<string, string> = { ...headers }
  if (payload?.contentType) finalHeaders['Content-Type'] = payload.contentType
  if (payload && !hasHeader(finalHeaders, 'content-length')) {
    finalHeaders['Content-Length'] = String(payload.buffer.length)
  }
  const transport = url.protocol === 'https:' ? httpsRequest : httpRequest
  const options: Record<string, unknown> = { method, headers: finalHeaders, signal }
  if (isLocalDomain(url.hostname)) options.lookup = localLookup
  if (url.protocol === 'https:') options.rejectUnauthorized = rejectUnauthorized !== false
  return new Promise((resolve, reject) => {
    const client = transport(url, options as never, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (chunk: Buffer | string) => {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
      })
      res.on('end', () => {
        resolve({
          status: res.statusCode ?? 0,
          headers: normalizeNodeHeaders(res.headers),
          body: Buffer.concat(chunks)
        })
      })
      res.on('error', reject)
    })
    client.on('error', reject)
    if (payload?.buffer.length) client.write(payload.buffer)
    client.end()
  })
}

async function decodeResponseBody(buffer: Buffer, headers: Record<string, string>): Promise<string> {
  const encoding = (
    headers['content-encoding'] ??
    Object.entries(headers).find(([key]) => key.toLowerCase() === 'content-encoding')?.[1] ??
    ''
  ).toLowerCase()
  try {
    if (encoding.includes('gzip')) return (await gunzipAsync(buffer)).toString('utf8')
    if (encoding.includes('deflate')) return (await inflateAsync(buffer)).toString('utf8')
    if (encoding.includes('br')) return (await brotliAsync(buffer)).toString('utf8')
  } catch {
    // 解码失败就按原文返回，别把服务端响应吞掉
  }
  return buffer.toString('utf8')
}

function buildUndiciDispatcher(
  undici: UndiciModule,
  req: ApiHttpRequest,
  local: boolean
) {
  const opts: Record<string, unknown> = {}
  if (local || req.rejectUnauthorized === false) {
    opts.connect = {
      ...(local ? { lookup: localLookup } : {}),
      ...(req.rejectUnauthorized === false ? { rejectUnauthorized: false } : {})
    }
  }
  if (!req.timeoutMs || req.timeoutMs <= 0) {
    opts.headersTimeout = 0
    opts.bodyTimeout = 0
  }
  if (Object.keys(opts).length) return new undici.Agent(opts)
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

  let dispatcher: InstanceType<UndiciModule['Agent']> | undefined
  try {
    const local = isLocalDomain(new URL(targetUrl).hostname)
    const undici = (await import('undici').catch(() => null)) as UndiciModule | null
    const prepared = await prepareBody(req)
    if (prepared.error) return fail(prepared.error)
    if (prepared.contentType === null) dropHeader(reqHeaders, 'content-type')
    else if (prepared.contentType) reqHeaders['Content-Type'] = prepared.contentType
    const hasBody = prepared.body !== undefined

    // 独立安装时可能没有 undici，此时本机子域名也走原生连接。
    if (((method === 'GET' || method === 'HEAD') && hasBody) || (local && !undici)) {
      const payload = await bodyToBuffer(prepared.body)
      if (hasBody && !payload) return fail('请求体无法序列化')
      const response = await requestNative(
        targetUrl,
        method,
        reqHeaders,
        payload,
        ctrl.signal,
        req.rejectUnauthorized
      )
      const headers = response.headers
      const bodyText = await decodeResponseBody(response.body, headers)
      const status = response.status
      return done(status >= 200 && status < 300, status, STATUS_CODES[status] ?? '', headers, bodyText)
    }

    const init: RequestInit = {
      method,
      headers: reqHeaders,
      signal: ctrl.signal
    }
    if (hasBody) (init as { body?: unknown }).body = prepared.body
    if (undici) {
      dispatcher = buildUndiciDispatcher(undici, req, local)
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
    return fail(networkError(e))
  } finally {
    void dispatcher?.close().catch(() => undefined)
    if (timer) clearTimeout(timer)
    if (signal) signal.removeEventListener('abort', onExternalAbort)
  }
}
