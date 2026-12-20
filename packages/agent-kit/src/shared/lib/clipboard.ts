import { getAgentHostOrNull } from '@fizz/agent-client/host'

/**
 * 写系统剪贴板的统一入口。
 *
 * `navigator.clipboard` **只在安全上下文**（https / localhost）里存在：自托管用
 * `http://192.168.x.x` 打开 web 端时它整个是 `undefined`，直接调 `.writeText`
 * 会抛 `TypeError: Cannot read properties of undefined (reading 'writeText')`。
 * 这里退回隐藏 textarea + `execCommand('copy')`（同步执行，仍在用户点击的手势栈里）。
 */

/** 退路：选中一个隐藏 textarea 再让浏览器复制。同步执行，必须在用户手势里调用。 */
function copyWithExecCommand(text: string): void {
  if (typeof document === 'undefined' || typeof document.execCommand !== 'function') {
    throw new Error('clipboard unavailable')
  }
  const area = document.createElement('textarea')
  area.value = text
  area.setAttribute('readonly', '')
  // 固定在视口左上角再藏起来：不进布局、也不会把页面滚到底
  area.style.position = 'fixed'
  area.style.top = '0'
  area.style.left = '0'
  area.style.width = '1px'
  area.style.height = '1px'
  area.style.padding = '0'
  area.style.opacity = '0'
  document.body.appendChild(area)
  try {
    area.focus()
    area.select()
    area.setSelectionRange(0, text.length)
    if (!document.execCommand('copy')) throw new Error('clipboard unavailable')
  } finally {
    document.body.removeChild(area)
  }
}

export async function writeClipboard(text: string): Promise<void> {
  // 桌面端交给 Electron 主进程写：不依赖页面焦点 / 用户手势（异步事件同步剪贴板时很关键）
  try {
    const host = getAgentHostOrNull()
    if (host?.copyTextToClipboard) {
      const result = await host.copyTextToClipboard(text)
      if (result.ok) return
    }
  } catch {
    // 宿主通道失败再走下面的浏览器退路
  }
  const clipboard = typeof navigator === 'undefined' ? undefined : navigator.clipboard
  if (clipboard?.writeText) {
    try {
      await clipboard.writeText(text)
      return
    } catch {
      // 权限被拒 / 文档失焦：还有退路，别直接失败
    }
  }
  copyWithExecCommand(text)
}

/**
 * 写**富文本**剪贴板：同时给 `text/html` 与 `text/plain`。
 *
 * 带图的消息走这条路 —— 纯文本装不下图，HTML 里的 `<img src>` 是我们把图带过去的唯一途径
 * （粘回输入框时由 `clipboardImageUrls` 认出来重新挂成附件）。富文本写不了的环境
 * （旧 WebView / 权限被拒）退回纯文本，别让整次复制失败。
 */
export async function writeClipboardRich(payload: { text: string; html: string }): Promise<void> {
  const clipboard = typeof navigator === 'undefined' ? undefined : navigator.clipboard
  if (payload.html && clipboard?.write && typeof ClipboardItem !== 'undefined') {
    try {
      await clipboard.write([
        new ClipboardItem({
          'text/html': new Blob([payload.html], { type: 'text/html' }),
          'text/plain': new Blob([payload.text], { type: 'text/plain' }),
        }),
      ])
      return
    } catch {
      // 只允许写纯文本的环境：退到文字
    }
  }
  await writeClipboard(payload.text)
}

/** 我们自己服务端产出的图片地址：上传的附件、工作区里的媒体文件 */
function isOwnImagePath(pathname: string): boolean {
  return pathname.startsWith('/api/uploads/') ||
    /^\/api\/workspaces\/[^/]+\/media(\/|$)/.test(pathname)
}

/** 剪贴板里一张我们认得的图：地址（已解析成绝对地址）+ 它的 alt */
export interface ClipboardImage {
  url: string
  alt: string
}

/** HTML 实体只解最常见的几个：alt / src 里出现别的实体也当字面量处理 */
function decodeEntities(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
}

/**
 * 从剪贴板 HTML 里挑出**自己服务端**的图片。
 *
 * 复制一条带图片的消息时，图片只存在于 `text/html` 的 `<img src>` 里（复制的纯文本不带图），
 * 编辑器只按纯文本插入就会把图整张丢掉。这里把可用的地址挑出来，交给附件区重新上传。
 *
 * 只认同源的 `/api/uploads/` 与 `/api/workspaces/<id>/media`：
 * - 外链图不碰 —— 跨域多半拿不到字节（对方没开 CORS），也不该把随便一个页面上的图塞进
 *   用户的附件；
 * - `data:` 不认；本页 origin 的 `blob:` 允许尝试读取（失效时由取图逻辑跳过）。
 *
 * 用正则而不是 DOMParser：剪贴板 HTML 只需要 `src` / `alt` 两处，正则够用，还能在 node 里
 * 直接单测。
 */
export function clipboardImages(html: string, base: string, pageBase = base): ClipboardImage[] {
  if (!html) return []
  let origin = ''
  let pageOrigin = ''
  try {
    origin = new URL(base).origin
    pageOrigin = new URL(pageBase).origin
  } catch {
    return []
  }
  const images: ClipboardImage[] = []
  const seen = new Set<string>()
  for (const match of html.matchAll(/<img\b[^>]*>/gi)) {
    const tag = match[0]
    const raw = /<img\b[^>]*\bsrc\s*=\s*("([^"]*)"|'([^']*)')/i.exec(tag)
    const rawSrc = decodeEntities(raw?.[2] ?? raw?.[3] ?? '').trim()
    if (!rawSrc) continue
    let url: URL
    try {
      url = new URL(rawSrc, base)
    } catch {
      continue
    }
    const localBlob = url.protocol === 'blob:' && url.origin === pageOrigin
    if (!localBlob && (url.origin !== origin || !isOwnImagePath(url.pathname))) continue
    if (seen.has(url.href)) continue
    seen.add(url.href)
    const altMatch = /\balt\s*=\s*("([^"]*)"|'([^']*)')/i.exec(tag)
    images.push({ url: url.href, alt: decodeEntities(altMatch?.[2] ?? altMatch?.[3] ?? '').trim() })
  }
  return images
}

/** 只要地址的那些调用方（附件加载只关心 url） */
export function clipboardImageUrls(html: string, base: string): string[] {
  return clipboardImages(html, base).map((image) => image.url)
}

/**
 * 把粘贴文字里**图片 alt 独占的行**去掉。
 *
 * 鼠标划选消息时，浏览器把选中区域转成 `text/plain` 时 `<img>` 只剩 alt 文字（我们渲染
 * 附件时 alt 就是文件名），于是粘进输入框正文前面会多出一行 `app-icon.png` —— 图已经
 * 重新挂成附件了，这行文件名纯属噪音（用户报过）。
 *
 * 只删**已认出来、马上会变成附件**的那几张图的 alt，而且只删独占一行的：正文里顺带提到
 * 同一个文件名（比如「图片 app-icon.png 打不开」）不会被削掉。
 */
export function stripImageAlts(text: string, alts: string[]): string {
  const names = new Set(alts.map((alt) => alt.trim()).filter(Boolean))
  if (!text || names.size === 0 || !text.includes('\n')) {
    return names.has(text.trim()) ? '' : text
  }
  const kept = text.split('\n').filter((line) => !names.has(line.trim()))
  // 删掉整行后开头的空白行没意义：图已经变成附件，正文不该从空行开始
  let start = 0
  while (start < kept.length && !kept[start]!.trim()) start += 1
  return kept.slice(start).join('\n')
}
