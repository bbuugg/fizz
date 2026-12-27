/** Pi 请求的出站日志。provider 协议与思考解析全部交给 Pi。 */
// ---------- 出站请求日志（dev 调试用） ----------

/** 单条请求 / 响应体最多打这么多字符，超长截断（否则一整轮 SSE 会刷屏） */
const DEBUG_BODY_LIMIT = 4000

/**
 * 这些 header 的值一律打码（只留前 4 位）。
 * ⚠️ 日志里**绝不能**出现完整密钥 —— apiKey 就在 Authorization / api-key 里。
 */
const SECRET_HEADER = /^(authorization|proxy-authorization|api-key|x-api-key|x-goog-api-key)$/i

/**
 * 出站日志总开关：`FIZZ_DEBUG_HTTP=1`。
 *
 * 两端统一由仓库根 `.env` 控制（桌面端主进程与服务端都走 `loadEnvFile`，缺省关闭）；
 * 真实环境变量优先于 `.env`，排障时也可以直接在 shell 里设 1。
 */
export function httpDebugEnabled(): boolean {
  return process.env.FIZZ_DEBUG_HTTP === '1'
}

function truncateBody(text: string): string {
  return text.length > DEBUG_BODY_LIMIT
    ? `${text.slice(0, DEBUG_BODY_LIMIT)}…（已截断，共 ${text.length} 字符）`
    : text
}

/** 请求体转可读文本；流 / FormData 之类的略过（dev 里够用，不值得为它做完整序列化） */
function describeRequestBody(body: unknown): string {
  if (body == null) return ''
  if (typeof body === 'string') return truncateBody(body)
  if (body instanceof Uint8Array) return truncateBody(new TextDecoder().decode(body))
  return '<非文本 body（流 / FormData 等），略过>'
}

function describeHeaders(headers: Headers): string {
  const lines: string[] = []
  headers.forEach((value, key) => {
    lines.push(`${key}: ${SECRET_HEADER.test(key) ? `${value.slice(0, 4)}…（已打码）` : value}`)
  })
  return lines.join('\n    ')
}

/**
 * 把 fetch 包一层：出发前打「方法 + URL + 请求头 + 请求体」，回来后打「状态码 + 耗时 + 响应体」。
 *
 * 响应体是**流**（对话走 SSE），所以读日志那一份用 `res.clone()` —— 原流原样返回给调用方，
 * 不改变任何行为。tee 出来的两个分支互不阻塞，流式输出照旧；代价是这一轮的响应体会被
 * clone 缓冲在内存里（dev 专用，可接受）。SSE 的响应体要等整轮结束才会整段打出来。
 *
 * 关掉开关时**直接透传**，不引入任何额外开销。
 */
export function debugHttpFetch(
  ...args: Parameters<typeof globalThis.fetch>
): ReturnType<typeof globalThis.fetch> {
  if (!httpDebugEnabled()) return globalThis.fetch(...args)
  const [input, init] = args
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  const method = (
    init?.method ??
    (typeof input === 'object' && !(input instanceof URL) ? input.method : 'GET')
  ).toUpperCase()
  const headers = new Headers(
    init?.headers ??
      (typeof input === 'object' && !(input instanceof URL) ? input.headers : undefined)
  )
  const body = describeRequestBody(init?.body)
  const started = Date.now()
  console.log(
    `[http] → ${method} ${url}\n    ${describeHeaders(headers)}${body ? `\n    body: ${body}` : ''}`
  )
  return globalThis
    .fetch(...args)
    .then((res) => {
      console.log(`[http] ← ${res.status} ${res.statusText} ${method} ${url}（${Date.now() - started}ms）`)
      // ⚠️ 必须 clone：直接读 res.body 会把调用方要消费的那条流吃掉
      void res
        .clone()
        .text()
        .then((text) => console.log(`[http]   res: ${truncateBody(text)}`))
        .catch(() => undefined)
      return res
    })
    .catch((err: unknown) => {
      console.log(
        `[http] ✗ ${method} ${url}（${Date.now() - started}ms）${err instanceof Error ? err.message : String(err)}`
      )
      throw err
    })
}
