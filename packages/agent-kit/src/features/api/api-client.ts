/**
 * 「接口请求」功能的纯函数工具集（无 React / 无副作用）。
 *
 * 从 dogi 的 `features/api/api-client.ts` 平移：请求头补全、cURL 解析、查询参数、
 * 响应体格式化等，供侧边栏列表（ApiPanel）与请求编辑页（ApiPage）共用。
 * 只把类型来源从 dogi 的 `@shared/types` 换成 fizz 的 `@fizz/contracts/types`。
 */
import type {
  ApiBodyType,
  ApiFormField,
  ApiHeaderPair,
  ApiHttpRequest
} from '@fizz/contracts/types'

/**
 * 两个草稿哨兵的**真源在 `shared/lib/panel-tabs.ts`**（它们是标签 key 的一部分，
 * 而 `shared` 不能反过来依赖 feature）。这里只做转发，免得 feature 内部的调用点都改 import。
 */
export { NEW_API_REQUEST_ID, NEW_WS_REQUEST_ID } from '@fizz/agent-kit/shared/lib/panel-tabs'

/** 支持的 HTTP 方法（下拉选项顺序即展示顺序） */
export const METHODS = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS']

/**
 * 请求体类型（横向分段选项的顺序）。
 * `raw` 是缺省形态 —— 历史数据没有 `bodyType` 字段，都按它处理（不是 none）。
 *
 * `shortLabel`：**窄屏（手机）上用的短标签**，没有则沿用 `label`。
 * 四个形态并排放在一条分段条里，`x-www-form-urlencoded` 一个就顶掉近 180px ——
 * 手机屏（360~390px）上四个加起来必然溢出（用户报过）。手机端换成 `urlencoded` 后
 * 整条只占 ~250px，四个全在屏内、不用横滑；桌面端仍是完整的 Content-Type 名。
 * 命名仍与 `form-data` 明显可分，且真实 Content-Type 在「请求头」里看得到，不会丢信息。
 */
export const BODY_TYPES: Array<{ value: ApiBodyType; label: string; shortLabel?: string }> = [
  { value: 'none', label: 'none' },
  { value: 'raw', label: 'raw' },
  { value: 'x-www-form-urlencoded', label: 'x-www-form-urlencoded', shortLabel: 'urlencoded' },
  { value: 'form-data', label: 'form-data' }
]

/**
 * 某种请求体类型对应的标准 Content-Type。
 * `none` 与 `raw` 都返回 null —— 前者根本不发 body，后者的正文可以是任何东西，
 * 它们的 Content-Type 完全由用户填的请求头决定（编辑器高亮语言也跟着那份请求头走，见 bodyLanguageOf）。
 */
export function contentTypeForBodyType(type: ApiBodyType): string | null {
  if (type === 'x-www-form-urlencoded') return 'application/x-www-form-urlencoded'
  if (type === 'form-data') return 'multipart/form-data'
  return null
}

/** 是否为「表单类」的 Content-Type（切换请求体类型时用来判断旧值要不要一起换掉） */
export function isFormContentType(value: string): boolean {
  const ct = String(value || '')
    .trim()
    .toLowerCase()
  return ct.startsWith('multipart/form-data') || ct.startsWith('application/x-www-form-urlencoded')
}

/** 常见请求头名称（输入框下拉补全用） */
export const COMMON_HEADERS = [
  'Accept',
  'Accept-Encoding',
  'Accept-Language',
  'Authorization',
  'Cache-Control',
  'Connection',
  'Content-Type',
  'Cookie',
  'If-None-Match',
  'Origin',
  'Referer',
  'User-Agent',
  'X-Api-Key',
  'X-Requested-With'
]

const COMMON_MIME_TYPES = [
  'application/json',
  'application/x-www-form-urlencoded',
  'application/xml',
  'application/octet-stream',
  'application/pdf',
  'application/zip',
  'application/javascript',
  'text/plain',
  'text/html',
  'text/css',
  'text/csv',
  'text/xml',
  'multipart/form-data',
  '*/*'
]

/** 按请求头名称给出常见取值（键为小写头名） */
const HEADER_VALUE_SUGGESTIONS: Record<string, string[]> = {
  'content-type': COMMON_MIME_TYPES,
  accept: COMMON_MIME_TYPES,
  'accept-encoding': ['gzip', 'deflate', 'br', 'identity', '*/*'],
  'accept-language': [
    'zh-CN',
    'zh-CN,zh;q=0.9',
    'en-US',
    'en-US,en;q=0.9',
    'zh-CN,zh;q=0.9,en;q=0.8',
    '*'
  ],
  'accept-charset': ['UTF-8', 'ISO-8859-1', 'UTF-8,ISO-8859-1;q=0.8'],
  authorization: ['Bearer ', 'Basic ', 'Token '],
  'cache-control': [
    'no-cache',
    'no-store',
    'max-age=0',
    'max-age=3600',
    'public',
    'private',
    'must-revalidate'
  ],
  connection: ['keep-alive', 'close', 'Upgrade'],
  pragma: ['no-cache'],
  'if-none-match': ['*'],
  'x-requested-with': ['XMLHttpRequest'],
  'content-encoding': ['gzip', 'deflate', 'br', 'identity'],
  origin: ['http://localhost:5174', 'https://example.com'],
  'upgrade-insecure-requests': ['1'],
  dnt: ['1', '0'],
  'sec-fetch-mode': ['cors', 'navigate', 'no-cors', 'same-origin'],
  'sec-fetch-site': ['same-origin', 'cross-site', 'same-site', 'none']
}

/** 某个请求头可选的常见取值；没有建议时返回 null（界面据此不显示补全） */
export function headerValueSuggestions(key: string): string[] | null {
  const k = String(key || '')
    .trim()
    .toLowerCase()
  if (!k) return null
  return HEADER_VALUE_SUGGESTIONS[k] || null
}

/** 空白请求头行（新建请求 / 删空后补一行，让界面始终有可编辑的行） */
export function emptyHeader(): ApiHeaderPair {
  return { key: '', value: '', enabled: true }
}

/**
 * 该行是否参与发送。
 *
 * 约定「缺省 = 启用」：历史数据、cURL 导入、`normalizeHeaders` 出来的行都没有 `enabled`，
 * 不能因为它们缺字段就被当成停用（那样等于静默吞掉用户的请求头）。只有显式 `false` 才算停用。
 */
export function isRowEnabled(row: { enabled?: boolean } | null | undefined): boolean {
  return row?.enabled !== false
}

/** 请求头行是否为「空槽位」（名称与值都没填） */
export function isBlankHeader(p: ApiHeaderPair): boolean {
  return !(p?.key ?? '').trim() && !(p?.value ?? '').trim()
}

/**
 * 末行的空槽位恒为「启用」。
 *
 * 空槽位是「等着你填的占位行」，它上面的勾选状态没有意义；但用户把一行停用后清空内容，
 * 这一行就变成了带 `enabled: false` 的空槽位 —— 接着往里填，新内容会**直接是停用态**
 * （灰的、不发送），看起来就像坏了。这里只归一化「末行且为空」的那一行，别的一概不碰。
 */
function resetBlankSlot<T extends { enabled?: boolean }>(
  rows: T[],
  isBlank: (row: T) => boolean
): T[] {
  const last = rows[rows.length - 1]
  if (!last || last.enabled !== false || !isBlank(last)) return rows
  rows[rows.length - 1] = { ...last, enabled: true }
  return rows
}

/**
 * 编辑请求头后的整理规则（取代原来那个「添加请求头」按钮）：
 * - 末行填了内容 → 自动在下面补一个空槽位，接着往下填就行；
 * - 末尾连续多个空槽位 → 只留一个（否则给末行填了名字又清掉，空行会越积越多）；
 * - 列表为空时保留一行，表格永远至少有一个可输入的行；
 * - 末行空槽位**恒为启用**：它只是个等着填的占位行，勾选状态没有意义 ——
 *   留着上一次的 `false` 会让人「刚填进去的请求头直接是灰的、不发送」，很难理解。
 */
export function tidyHeaderRows(list: ApiHeaderPair[]): ApiHeaderPair[] {
  const next = list.length ? [...list] : [emptyHeader()]
  if (!isBlankHeader(next[next.length - 1])) next.push(emptyHeader())
  while (
    next.length > 1 &&
    isBlankHeader(next[next.length - 1]) &&
    isBlankHeader(next[next.length - 2])
  ) {
    next.pop()
  }
  return resetBlankSlot(next, isBlankHeader)
}

/** 键值对数组 → 请求头对象（跳过空键与**停用**的行，值两侧去空格） */
export function pairsToHeaders(pairs: ApiHeaderPair[]): Record<string, string> {
  const out: Record<string, string> = {}
  for (const p of pairs || []) {
    if (!isRowEnabled(p)) continue
    const k = (p.key || '').trim()
    if (!k) continue
    out[k] = (p.value || '').trim()
  }
  return out
}

/**
 * 把编辑态（请求头 / 三种请求体）组装成服务端执行用的 `ApiHttpRequest`。
 *
 * ⚠️ **绝不按方法丢 body**（这条以前是个真 bug）：新建请求的默认方法就是 `GET`，
 * 用户填好 JSON 正文点发送，若这里按 `method === 'GET' / 'HEAD'` 把正文摘掉，请求会
 * **静默发出一个空 body** —— 目标接口回 400，界面上却看不出哪里丢了东西（用户报过）。
 * `GET` / `HEAD` 带正文是服务端的事：原生 `fetch` 会拒绝，所以那边单独走 undici
 * （见 `apps/server/src/server/api-client/http.ts`）。判方法只该有那一处。
 *
 * 三种请求体形态**一起带上**：服务端按 `bodyType` 取用其中一种，另两种只是留在载荷里
 * （切形态时不至于把用户写好的内容丢掉）。
 */
export function buildSendRequest(input: {
  method: string
  url: string
  headers: ApiHeaderPair[]
  bodyType: ApiBodyType
  body: string
  urlencoded: ApiHeaderPair[]
  formFields: ApiFormField[]
}): ApiHttpRequest {
  return {
    method: input.method,
    url: input.url,
    headers: pairsToHeaders(input.headers),
    bodyType: input.bodyType,
    body: input.body,
    urlencoded: input.urlencoded,
    formFields: input.formFields
  }
}

/**
 * 把历史/导入来的请求头规整成可编辑的键值对数组：
 * 兼容数组形态与旧的「每行 name: value」文本形态，且至少返回一行。
 * `enabled` 只在原数据显式带了布尔值时才带过来（缺省 = 启用，不无中生有写字段）。
 */
export function normalizeHeaders(raw: unknown): ApiHeaderPair[] {
  if (Array.isArray(raw)) {
    const pairs = raw
      .filter((p) => p && typeof p === 'object')
      .map((p) => ({
        key: String((p as ApiHeaderPair).key ?? ''),
        value: String((p as ApiHeaderPair).value ?? ''),
        ...(typeof (p as ApiHeaderPair).enabled === 'boolean'
          ? { enabled: (p as ApiHeaderPair).enabled }
          : {})
      }))
    return pairs.length ? pairs : [emptyHeader()]
  }
  if (typeof raw === 'string') {
    const pairs: ApiHeaderPair[] = []
    for (const line of raw.split('\n')) {
      const i = line.indexOf(':')
      if (i <= 0) continue
      pairs.push({ key: line.slice(0, i).trim(), value: line.slice(i + 1).trim() })
    }
    return pairs.length ? pairs : [emptyHeader()]
  }
  return [emptyHeader()]
}

// ---------- 表单字段（x-www-form-urlencoded / form-data 共用一套行交互） ----------

/** 空白表单字段行（新建请求 / 删空后补一行，让界面始终有可编辑的行） */
export function emptyFormField(): ApiFormField {
  return { key: '', value: '', isFile: false, enabled: true }
}

/** 表单字段行是否为「空槽位」（名称与值都没填） */
export function isBlankFormField(f: ApiFormField): boolean {
  return !(f?.key ?? '').trim() && !(f?.value ?? '').trim()
}

/** 编辑表单字段后的整理规则：与请求头那套完全一致（末行填了就补空槽位、末尾只留一个空行） */
export function tidyFormRows(list: ApiFormField[]): ApiFormField[] {
  const next = list.length ? [...list] : [emptyFormField()]
  if (!isBlankFormField(next[next.length - 1])) next.push(emptyFormField())
  while (
    next.length > 1 &&
    isBlankFormField(next[next.length - 1]) &&
    isBlankFormField(next[next.length - 2])
  ) {
    next.pop()
  }
  return resetBlankSlot(next, isBlankFormField)
}

/** 把历史/导入来的表单字段规整成可编辑的行（兼容缺失 / 脏数据，至少返回一行） */
export function normalizeFormFields(raw: unknown): ApiFormField[] {
  if (!Array.isArray(raw)) return [emptyFormField()]
  const fields = raw
    .filter((f) => f && typeof f === 'object')
    .map((f) => ({
      key: String((f as ApiFormField).key ?? ''),
      value: String((f as ApiFormField).value ?? ''),
      // 只有明确 true 才算文件字段：缺省的布尔值不能被当成文件（值会变成不存在的路径）
      isFile: (f as ApiFormField).isFile === true,
      ...(typeof (f as ApiFormField).enabled === 'boolean'
        ? { enabled: (f as ApiFormField).enabled }
        : {})
    }))
  return fields.length ? fields : [emptyFormField()]
}

/**
 * 设置（覆盖或新增）Content-Type 请求头 —— 切换请求体类型时用。
 * 已有行就改它的值（保住用户在表里的位置），没有就在空槽位前插一行。
 *
 * 两种情况都**顺手把该行重新启用**：换请求体形态的意图就是让 Content-Type 生效，
 * 留着「停用」会让人以为「我明明改了却没效果」。
 */
export function setContentType(rows: ApiHeaderPair[], value: string): ApiHeaderPair[] {
  const idx = rows.findIndex((p) => (p?.key ?? '').trim().toLowerCase() === 'content-type')
  if (idx >= 0) {
    return tidyHeaderRows(rows.map((p, i) => (i === idx ? { ...p, value, enabled: true } : p)))
  }
  const kept = rows.filter((p) => !isBlankHeader(p))
  kept.push({ key: 'Content-Type', value, enabled: true })
  return tidyHeaderRows(kept)
}

/**
 * 从「文件名」取展示用基名（form-data 文件字段只存 fileName，不是本地绝对路径）。
 * Windows 与 POSIX 的分隔符都认，末尾分隔符会被忽略。
 */
export function baseNameOf(filePath: string): string {
  const parts = String(filePath || '')
    .split(/[\\/]/)
    .filter(Boolean)
  return parts.length ? parts[parts.length - 1] : ''
}

/**
 * 查询参数（Query Params）与 URL 的双向解析。
 *
 * 约定：请求地址里的查询串是查询参数的**唯一事实来源**——落盘只存 URL，
 * 不另存一份参数表，参数表格只是查询串的可编辑视图。两边必须保持一致：
 * 改 URL 的查询 → 解析进表格；改表格 → 序列化回 URL 的查询串。
 */
/** 从请求地址里取出查询串，解析成键值对数组（保留顺序，空值也保留） */
export function parseQueryParams(url: string): ApiHeaderPair[] {
  const qIdx = String(url ?? '').indexOf('?')
  if (qIdx < 0) return []
  let qs = url.slice(qIdx + 1)
  const hIdx = qs.indexOf('#')
  if (hIdx >= 0) qs = qs.slice(0, hIdx)
  if (!qs) return []
  const out: ApiHeaderPair[] = []
  for (const pair of qs.split('&')) {
    if (pair === '') continue
    const eq = pair.indexOf('=')
    if (eq < 0) {
      out.push({ key: safeDecode(pair), value: '' })
    } else {
      out.push({ key: safeDecode(pair.slice(0, eq)), value: safeDecode(pair.slice(eq + 1)) })
    }
  }
  return out
}

/**
 * 把参数表序列化回查询串（不含前导 ?）：跳过空键与**停用**的行，值允许为空（key=）。
 *
 * ⚠️ 停用的行只活在参数表（state）里，不进 URL —— 地址栏是查询参数的唯一事实来源，
 * 而查询串没有「停用」这种表达。所以**手动改地址栏**会以查询串为准重建参数表，
 * 停用的行会被丢掉（与 Postman 同款取舍）。想留着就改表格，别直接改地址栏。
 */
export function serializeParams(params: ApiHeaderPair[]): string {
  const parts: string[] = []
  for (const p of params || []) {
    if (!isRowEnabled(p)) continue
    const k = (p.key ?? '').trim()
    if (!k) continue
    parts.push(encodeURIComponent(p.key) + '=' + encodeURIComponent(p.value ?? ''))
  }
  return parts.join('&')
}

/**
 * 把查询串写回 URL（替换原查询；query 为空则去掉 ? 与查询串，保留 #fragment）。
 * base 部分原样保留、不重新编码，避免把用户手打的 path/域名也污染掉。
 */
export function withQuery(url: string, query: string): string {
  const raw = String(url ?? '')
  const qIdx = raw.indexOf('?')
  let base: string
  let hash = ''
  if (qIdx < 0) {
    const hIdx = raw.indexOf('#')
    if (hIdx < 0) {
      base = raw
    } else {
      base = raw.slice(0, hIdx)
      hash = raw.slice(hIdx)
    }
  } else {
    base = raw.slice(0, qIdx)
    const after = raw.slice(qIdx + 1)
    const hIdx = after.indexOf('#')
    hash = hIdx < 0 ? '' : '#' + after.slice(hIdx + 1)
  }
  return query ? base + '?' + query + hash : base + hash
}

/** 解码失败（畸形 %）时退化为原串，避免整条参数解析崩掉 */
function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}

export interface ParsedCurl {
  method: string
  url: string
  headers: ApiHeaderPair[]
  body: string
  /** `-F` 解析出来的请求体类型（form-data）；其余情况为 undefined（= raw） */
  bodyType?: ApiBodyType
  /** `-F` 解析出来的表单字段（含 `@文件` 形式的文件字段） */
  bodyFields?: ApiFormField[]
}

/**
 * 解析 cURL 命令为请求。
 *
 * 支持常见的 -X/-H/-d/--data-raw/--json/-F/-u/-G 选项、单双引号与
 * 反斜杠换行；无法识别的选项直接忽略（够用即可，不追求完整实现 cURL）。
 */
export function parseCurl(cmd: string): ParsedCurl {
  const text = String(cmd || '')
    .replace(/\r\n?/g, '\n')
    .replace(/\\\n/g, ' ')
    .replace(/\^\n/g, ' ')
    .replace(/`\n/g, ' ')
  const tokens: string[] = []
  let cur = ''
  let quote: string | null = null
  let has = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quote) {
      if (ch === quote) {
        quote = null
      } else if (quote === '"' && ch === '\\' && text[i + 1] !== undefined) {
        cur += text[++i]
      } else {
        cur += ch
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch
      has = true
    } else if (/\s/.test(ch)) {
      if (cur || has) {
        tokens.push(cur)
        cur = ''
        has = false
      }
    } else {
      cur += ch
    }
  }
  if (cur || has) tokens.push(cur)

  if (!tokens.length || tokens[0] !== 'curl') {
    throw new Error('不是有效的 cURL 命令（需以 curl 开头）')
  }

  const optValue = (i: number): string => {
    const v = tokens[i + 1]
    if (v === undefined) throw new Error('cURL 参数缺少值：' + tokens[i])
    return v
  }

  let method: string | null = null
  let url = ''
  let basic: string | null = null
  let isGet = false
  const headerLines: string[] = []
  const dataParts: string[] = []
  const formParts: string[] = []
  for (let i = 1; i < tokens.length; i++) {
    const t = tokens[i]
    if (t === '-X' || t === '--request') {
      method = optValue(i).toUpperCase()
      i++
    } else if (t === '-H' || t === '--header') {
      headerLines.push(optValue(i))
      i++
    } else if (
      t === '-d' ||
      t === '--data' ||
      t === '--data-raw' ||
      t === '--data-binary' ||
      t === '--data-ascii' ||
      t === '--data-urlencode'
    ) {
      dataParts.push(optValue(i))
      i++
    } else if (t === '--json') {
      headerLines.push('Content-Type: application/json', 'Accept: application/json')
      dataParts.push(optValue(i))
      i++
    } else if (t === '-F' || t === '--form') {
      formParts.push(optValue(i))
      i++
    } else if (t === '-u' || t === '--user') {
      basic = optValue(i)
      i++
    } else if (t === '-G' || t === '--get') {
      isGet = true
    } else if (t.startsWith('-')) {
      // 忽略其它选项
    } else if (!url) {
      url = t
    }
  }

  if (!url) throw new Error('cURL 命令中未找到请求地址')

  const pairs: ApiHeaderPair[] = []
  for (const line of headerLines) {
    const idx = line.indexOf(':')
    if (idx <= 0) continue
    pairs.push({ key: line.slice(0, idx).trim(), value: line.slice(idx + 1).trim() })
  }
  if (basic) {
    pairs.push({ key: 'Authorization', value: 'Basic ' + btoa(basic) })
  }

  let body = ''
  let autoCt: string | null = null
  /**
   * 表单字段与请求体类型（`-F` 专用）。
   * `-F` 在 cURL 里就是 multipart：不能把 `name=value` 拼成 `a=b&c=d` 文本再配一个
   * 没有 boundary 的 `multipart/form-data`（服务端根本解析不了）—— 映射成 form-data 字段。
   */
  let bodyType: ApiBodyType | undefined
  let bodyFields: ApiFormField[] | undefined
  if (formParts.length) {
    bodyType = 'form-data'
    bodyFields = formParts.map(parseCurlFormPart)
    if (!pairs.some((p) => p.key.toLowerCase() === 'content-type')) {
      autoCt = 'multipart/form-data'
      pairs.push({ key: 'Content-Type', value: autoCt })
    }
  } else if (dataParts.length) {
    body = dataParts.join('&')
    if (!pairs.some((p) => p.key.toLowerCase() === 'content-type')) {
      autoCt = 'application/x-www-form-urlencoded'
      pairs.push({ key: 'Content-Type', value: autoCt })
    }
  }

  // -G：把 body 拼到查询串上，并撤掉自动补的 Content-Type
  if (isGet) {
    method = 'GET'
    if (body) {
      url += (url.includes('?') ? '&' : '?') + body.replace(/&$/, '')
      body = ''
    }
    if (autoCt) {
      const idx = pairs.findIndex((p) => p.key.toLowerCase() === 'content-type' && p.value === autoCt)
      if (idx >= 0) pairs.splice(idx, 1)
    }
  }

  // 补全协议头：curl 导出的地址常不带 http(s)://，发请求时 fetch 必须有协议，
  // 否则直接抛错（TypeError: Invalid URL）。仅当完全没有 http/https 协议时才补，
  // 已有的其它协议（如 ftp://）原样保留，不强行改。
  if (!/^https?:\/\//i.test(url)) {
    url = 'http://' + url
  }

  return {
    method: method || (dataParts.length || formParts.length ? 'POST' : 'GET'),
    url,
    headers: pairs,
    body,
    bodyType,
    bodyFields
  }
}

/**
 * 解析一条 `-F` 表单参数（`key=value` / `key=@本地文件路径[;type=...]` / `key=<本地文件路径`）。
 * `@` 才是「上传文件」：`<` 表示把文件内容当字段值，本应用不读文件内容，退化成文本值
 *（值就是那个路径，用户可在「类型」里自己改成文件）。
 */
function parseCurlFormPart(part: string): ApiFormField {
  const raw = String(part || '')
  const eq = raw.indexOf('=')
  if (eq < 0) return { key: raw.trim(), value: '', isFile: false }
  const key = raw.slice(0, eq).trim()
  const rest = raw.slice(eq + 1)
  if (rest.startsWith('@')) {
    // `;type=image/png` / `;filename=x.png` 这类参数由 multipart 自己生成，这里丢掉
    const path = rest.slice(1).split(';')[0]
    return { key, value: path, isFile: true }
  }
  const value = rest.startsWith('<') ? rest.slice(1) : rest
  return { key, value, isFile: false }
}

/** 从请求头键值对里取 Content-Type 的值（键名大小写不敏感，**跳过停用的行**）；没有则返回空串 */
export function contentTypeOf(headers: ApiHeaderPair[]): string {
  for (const p of headers || []) {
    if (!isRowEnabled(p)) continue
    if ((p?.key ?? '').trim().toLowerCase() === 'content-type') return p?.value ?? ''
  }
  return ''
}

/**
 * 按 Content-Type 推断请求体在编辑器里该用哪种语言高亮。
 *
 * 没有 Content-Type 时默认 json —— 接口调试里绝大多数请求体是 JSON，
 * 也只有给 JSON 才有语法校验与格式化。认不出的类型一律 plaintext：
 * 宁可不高亮，也不要猜成某种代码然后满屏假报错。
 */
export function bodyLanguageOf(contentType: string): string {
  const ct = String(contentType || '')
    .trim()
    .toLowerCase()
  if (!ct) return 'json'
  if (ct.includes('json')) return 'json'
  if (ct.includes('xml')) return 'xml'
  if (ct.includes('html')) return 'html'
  if (ct.includes('javascript') || ct.includes('ecmascript')) return 'javascript'
  if (ct.includes('yaml') || ct.includes('yml')) return 'yaml'
  return 'plaintext'
}

/** 响应体美化：JSON（按 Content-Type 或首字符判断）缩进，其余原样返回 */
export function formatBody(body: string, contentType: string, enabled: boolean): string {
  if (!body || !enabled) return body
  const ct = String(contentType || '').toLowerCase()
  const trimmed = body.trimStart()
  const looksJson = ct.includes('json') || trimmed.startsWith('{') || trimmed.startsWith('[')
  if (looksJson) {
    try {
      return JSON.stringify(JSON.parse(body), null, 2)
    } catch {
      return body
    }
  }
  return body
}

/** 相对时间（「刚刚」「5 分钟前」…，超过一天显示具体时间） */
export function relTime(ts: number): string {
  const d = Date.now() - ts
  if (d < 60_000) return '刚刚'
  if (d < 3_600_000) return Math.floor(d / 60_000) + ' 分钟前'
  if (d < 86_400_000) return Math.floor(d / 3_600_000) + ' 小时前'
  return new Date(ts).toLocaleString()
}

/** 响应状态码的配色类（0 表示请求失败） */
export function statusClass(status: number): string {
  if (!status) return 'bg-destructive/15 text-destructive'
  return status < 400 ? 'bg-emerald-500/15 text-emerald-500' : 'bg-destructive/15 text-destructive'
}

/** HTTP 方法的强调色（列表里一眼区分读/写请求） */
export function methodClass(method: string): string {
  switch (String(method || '').toUpperCase()) {
    case 'GET':
      return 'text-emerald-500'
    case 'POST':
      return 'text-blue-500'
    case 'PUT':
      return 'text-amber-500'
    case 'PATCH':
      return 'text-violet-500'
    case 'DELETE':
      return 'text-destructive'
    default:
      return 'text-muted-foreground'
  }
}

/** 字节数的可读展示（响应体大小） */
export function formatBytes(n: number): string {
  if (!n) return '0 B'
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / 1024 / 1024).toFixed(2)} MB`
}