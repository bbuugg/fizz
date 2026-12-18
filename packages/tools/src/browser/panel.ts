/** 保持 Node 的 lib 边界，DOM 脚本与 web-fetch 一样只在页面上下文求值。 */
/** 面板可请求的固定页面操作。页面脚本只在 Playwright 里执行，不接受客户端脚本。 */
import { open } from 'node:fs/promises'
import type { CDPSession, Download, FileChooser, Page, Request, Response } from 'playwright'
import { networkBody, networkDetail } from './network'
import {
  BROWSER_DOWNLOAD_CHUNK_BYTES,
  BROWSER_DOWNLOAD_MAX_BYTES,
  BROWSER_UPLOAD_CHUNK_BYTES,
  BROWSER_UPLOAD_MAX_BYTES,
  type BrowserCommand,
  type BrowserDisplay,
  type BrowserDownload,
  type BrowserLog,
  type BrowserNetworkEntry,
  type BrowserResult
} from '@fizz/contracts'

declare const window: { find(text: string, sensitive: boolean, backward: boolean, wrap: boolean): boolean }

export function publicUrl(value: string): string {
  try {
    const url = new URL(value)
    return /^https?:$/.test(url.protocol) ? url.origin + url.pathname : url.protocol
  } catch {
    return ''
  }
}

export function redact(text: string): string {
  return text
    .slice(0, 3000)
    .replace(/https?:\/\/[^\s)]+/gi, publicUrl)
    .replace(
      /\b(authorization|cookie|set-cookie|password|token|api[-_]?key|secret)\b["']?\s*[:=]\s*[^\n]*/gi,
      '$1: ***'
    )
    .replace(/Bearer\s+\S+/gi, 'Bearer ***')
}

export function validateDisplay(d: BrowserDisplay): BrowserDisplay {
  const valid = (n: number, min: number, max: number) => Number.isInteger(n) && n >= min && n <= max
  if (
    !valid(d.width, 240, 2560) ||
    !valid(d.height, 240, 2560) ||
    !valid(d.dpr, 1, 3) ||
    d.width * d.height * d.dpr ** 2 > 10000000 ||
    !valid(d.quality, 30, 95) ||
    !valid(d.fps, 1, 30) ||
    !valid(d.idleMinutes, 0, 240) ||
    !['mobile', 'desktop'].includes(d.mode) ||
    typeof d.touch !== 'boolean' ||
    ![null, 'light', 'dark'].includes(d.scheme) ||
    (d.systemScheme !== 'light' && d.systemScheme !== 'dark')
  )
    throw new Error('Invalid viewport or stream settings')
  return d
}

export class PanelData {
  private networkId = 0
  // 仅保留日志窗口内的请求引用，正文由用户打开预览时读取。
  private network = new WeakMap<BrowserNetworkEntry, { req: Request; res?: Response }>()
  private counter = 0
  private ids = new WeakMap<Page, number>()
  private titles = new WeakMap<Page, string>()
  private files = new Map<number, Download>()
  /** 每个标签页各自的 filechooser（别的标签弹窗不会顶掉这个标签的上传） */
  private choosers = new WeakMap<Page, { id: number; target: FileChooser }>()
  /** 正在分片上传的文件：按 chooser id 记，按 size 预分配整份 buffer，逐片写入，last 片交给 setFiles */
  private uploads = new Map<number, {
    id: number
    name: string
    mime: string
    size: number
    received: number
    nextIndex: number
    buffer: Buffer
    target: FileChooser
  }>()
  /** 会话内所有标签的下载记录；每条带 `tab`，面板只显示当前标签自己的那些 */
  downloads: BrowserDownload[] = []
  logs: BrowserLog[] = []
  constructor(
    private update: () => void,
    private emit: (entry: BrowserLog) => void
  ) {}

  id(page: Page): number {
    if (!this.ids.has(page)) this.ids.set(page, ++this.counter)
    return this.ids.get(page)!
  }
  tabs(page: Page) {
    return page
      .context()
      .pages()
      .filter((p) => !p.isClosed())
      .map((p) => ({ id: this.id(p), title: this.titles.get(p) || '', url: p.url() }))
  }
  titleOf(page: Page) {
    return this.titles.get(page) || ''
  }
  async title(page: Page) {
    const title = await page.title().catch(() => '')
    this.titles.set(page, title.slice(0, 256))
    return title
  }
  uploadId(page: Page) {
    return this.choosers.get(page)?.id
  }
  log(page: Page, entry: Omit<BrowserLog, 'tab' | 'time'>) {
    const full = { ...entry, tab: this.id(page), time: Date.now() }
    this.logs.push(full)
    if (this.logs.length > 250) this.logs.shift()
    this.emit(full)
  }
  /** Chromium 可能不提供总大小，这种情况下仍显示已接收的字节数。 */
  watchProgress(stream: CDPSession, page?: Page) {
    const tab = page ? this.id(page) : undefined
    const transfers = new Map<string, { url: string; last: number; id?: number }>()
    stream.on('Page.downloadWillBegin', ({ guid, url }) => {
      if (transfers.size >= 15) transfers.delete(transfers.keys().next().value!)
      transfers.set(guid, { url, last: 0 })
    })
    stream.on('Page.downloadProgress', ({ guid, receivedBytes, totalBytes, state }) => {
      const transfer = transfers.get(guid)
      if (!transfer) return
      if (state !== 'inProgress') transfers.delete(guid)
      if (state === 'inProgress' && Date.now() - transfer.last < 250) return
      const item = this.downloads.find(
        (d) =>
          d.status === 'pending' &&
          (tab === undefined || d.tab === tab) &&
          (transfer.id === undefined
            ? this.files.get(d.id)?.url() === transfer.url &&
              !Array.from(transfers.values()).some((t) => t.id === d.id)
            : d.id === transfer.id)
      )
      if (!item) return
      transfer.id = item.id
      transfer.last = Date.now()
      item.received = receivedBytes
      item.total = totalBytes || undefined
      this.update()
    })
    void stream.send('Page.enable').catch(() => {})
  }

  watch(page: Page) {
    const started = new WeakMap<object, number>()
    page.on('request', (r) => started.set(r, Date.now()))
    const record = (r: Request, res?: Response) => {
      const length = Number(res?.headers()['content-length'])
      const network: BrowserNetworkEntry = {
        id: ++this.networkId, method: r.method(), resource: r.resourceType(),
        url: publicUrl(r.url()).slice(0, 800), status: res?.status(),
        elapsed: Date.now() - (started.get(r) ?? Date.now()),
        length: Number.isSafeInteger(length) && length >= 0 ? length : undefined,
        error: res ? undefined : redact(r.failure()?.errorText || 'Failed')
      }
      this.network.set(network, { req: r, res })
      this.log(page, {
        kind: 'network', network,
        level: !res || res.status() >= 400 ? 'error' : 'info',
        text: `${network.status ?? network.error} ${network.method} ${network.resource} ${network.elapsed}ms ${network.url}`
      })
    }
    page.on('response', (res) => record(res.request(), res))
    page.on('requestfailed', (r) => record(r))
    page.on('console', (msg) =>
      this.log(page, {
        kind: 'console',
        level: msg.type() === 'error' ? 'error' : msg.type() === 'warning' ? 'warning' : 'info',
        text: redact(msg.text())
      })
    )
    page.on('pageerror', (err) =>
      this.log(page, { kind: 'console', level: 'error', text: redact(err.stack || err.message) })
    )
    page.on('filechooser', (target) => {
      // 同一标签的新 chooser 顶掉旧的未完成上传，别留着上一份整文件缓冲；其它标签不受影响
      const previous = this.choosers.get(page)
      if (previous) this.uploads.delete(previous.id)
      this.choosers.set(page, { id: ++this.counter, target })
      this.update()
    })
    page.on('download', (file) => {
      const id = ++this.counter
      const tab = this.id(page)
      this.files.set(id, file)
      const item: BrowserDownload = {
        id,
        tab,
        name: file.suggestedFilename(),
        status: 'pending'
      }
      this.downloads.unshift(item)
      // 每个标签各自保留最近 15 条；只清理本标签超出的旧记录和临时文件
      const stale = this.downloads.filter((d) => d.tab === tab).slice(15)
      if (stale.length) {
        for (const old of stale) {
          void this.files
            .get(old.id)
            ?.delete()
            .catch(() => {})
          this.files.delete(old.id)
        }
        const staleIds = new Set(stale.map((d) => d.id))
        this.downloads = this.downloads.filter((d) => !staleIds.has(d.id))
      }
      this.update()
      void file
        .failure()
        .catch(() => 'failed')
        .then((error) => {
          item.status = error ? 'failed' : 'ready'
          this.update()
        })
    })
  }

  async run(page: Page, cmd: BrowserCommand): Promise<BrowserResult> {
    switch (cmd.op) {
      case 'logs':
        return { logs: this.logs }
      case 'networkDetail':
      case 'networkBody': {
        const key = this.logs.find((l) => l.tab === this.id(page) && l.network?.id === cmd.id)?.network
        const entry = key && this.network.get(key)
        if (!entry) return {}
        if (cmd.op === 'networkDetail') return { networkDetail: await networkDetail(entry.req, entry.res) }
        return { networkBody: entry.res ? await networkBody(entry.res) : { reason: 'unavailable' } }
      }
      case 'upload': {
        const chooser = this.choosers.get(page)
        const fail = (): never => {
          if (this.uploads.has(cmd.id)) this.uploads.delete(cmd.id)
          throw new Error('Invalid upload')
        }
        if (
          !chooser ||
          !Number.isInteger(cmd.id) ||
          this.uploadId(page) !== cmd.id ||
          typeof cmd.name !== 'string' ||
          typeof cmd.mime !== 'string' ||
          !Number.isInteger(cmd.size) ||
          cmd.size < 0 ||
          cmd.size > BROWSER_UPLOAD_MAX_BYTES ||
          !Number.isInteger(cmd.index) ||
          cmd.index < 0 ||
          typeof cmd.data !== 'string' ||
          typeof cmd.last !== 'boolean'
        )
          return fail()
        const bytes = Buffer.from(cmd.data, 'base64')
        let pending = this.uploads.get(cmd.id)
        if (cmd.index === 0) {
          // 第一片总是开一份新上传（重试也从 0 开始）：先按计划校验片长，再分配整文件 buffer
          const expected = cmd.last ? cmd.size : BROWSER_UPLOAD_CHUNK_BYTES
          if (bytes.length !== expected || (!cmd.last && cmd.size <= BROWSER_UPLOAD_CHUNK_BYTES)) return fail()
          pending = {
            id: cmd.id,
            name: cmd.name.replace(/[/\\]/g, '_'),
            mime: cmd.mime,
            size: cmd.size,
            received: 0,
            nextIndex: 0,
            buffer: Buffer.allocUnsafe(cmd.size),
            target: chooser.target
          }
          this.uploads.set(cmd.id, pending)
        }
        if (
          !pending ||
          pending.id !== cmd.id ||
          pending.size !== cmd.size ||
          pending.nextIndex !== cmd.index
        )
          return fail()
        const expected = cmd.last
          ? pending.size - pending.received
          : BROWSER_UPLOAD_CHUNK_BYTES
        if (expected < 0 || bytes.length !== expected) return fail()
        if (bytes.length) bytes.copy(pending.buffer, pending.received)
        pending.received += bytes.length
        pending.nextIndex += 1
        if (!cmd.last) return { uploaded: true }
        const { target, name, mime, buffer } = pending
        this.uploads.delete(cmd.id)
        if (this.choosers.get(page)?.id === cmd.id) this.choosers.delete(page)
        this.update()
        await target.setFiles({ name, mimeType: mime, buffer }, { timeout: 10000 })
        return { uploaded: true }
      }
      case 'uploadCancel': {
        this.uploads.delete(cmd.id)
        return {}
      }
      case 'download': {
        const file = this.files.get(cmd.id)
        if (!file) throw new Error('Download expired')
        if (!this.downloads.some((d) => d.id === cmd.id && d.status === 'ready'))
          throw new Error('Download not ready')
        if (!Number.isInteger(cmd.offset) || cmd.offset < 0)
          throw new Error('Invalid download offset')
        const handle = await open(await file.path(), 'r')
        try {
          const { size } = await handle.stat()
          if (size > BROWSER_DOWNLOAD_MAX_BYTES)
            throw new Error(
              `Download exceeds ${Math.round(BROWSER_DOWNLOAD_MAX_BYTES / 1024 / 1024)} MiB`
            )
          if (cmd.offset > size) throw new Error('Invalid download offset')
          const length = Math.min(BROWSER_DOWNLOAD_CHUNK_BYTES, size - cmd.offset)
          const buffer = Buffer.allocUnsafe(length)
          let read = 0
          while (read < length) {
            const { bytesRead } = await handle.read(
              buffer,
              read,
              length - read,
              cmd.offset + read
            )
            if (!bytesRead) throw new Error('Download read failed')
            read += bytesRead
          }
          return {
            file: {
              name: file.suggestedFilename(),
              data: buffer.toString('base64'),
              offset: cmd.offset,
              size,
              done: cmd.offset + length >= size
            }
          }
        } finally {
          await handle.close()
        }
      }
      case 'cancelDownload': {
        const file = this.files.get(cmd.id)
        if (!file) throw new Error('Download expired')
        await file.cancel()
        return {}
      }
      case 'clearDownloads': {
        // 只清当前标签页的下载记录与临时文件，别把其它标签的列表一起清掉
        const tab = this.id(page)
        const removed = this.downloads.filter((d) => d.tab === tab)
        const ids = new Set(removed.map((d) => d.id))
        for (const id of ids) {
          const file = this.files.get(id)
          this.files.delete(id)
          if (file) void file.delete().catch(() => {})
        }
        this.downloads = this.downloads.filter((d) => !ids.has(d.id))
        this.update()
        return {}
      }
      case 'capture': {
        if (
          cmd.full &&
          (await page.evaluate<boolean>(
            'document.documentElement.scrollWidth * document.documentElement.scrollHeight > 16000000'
          ))
        )
          throw new Error('Page exceeds 16 MP')
        const image = await page.screenshot({ fullPage: !!cmd.full, scale: 'css', timeout: 12000 })
        if (image.length > 16 * 1024 ** 2) throw new Error('Image exceeds 16 MiB')
        return { image: `data:image/png;base64,${image.toString('base64')}` }
      }
      case 'selection':
        return {
          text: await page.evaluate<string>(`(() => {
        const el = document.activeElement
        if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) {
          if (el.type === 'password') return ''
          return el.value.slice(el.selectionStart ?? 0, el.selectionEnd ?? 0).slice(0, 30000)
        }
        return String(window.getSelection() || '').slice(0, 30000)
      })()`)
        }
      case 'find':
        return {
          text: await page.evaluate(
            ({ text, backward }) => {
              return window.find(text, false, backward, true) ? '1' : '0'
            },
            { text: cmd.text.slice(0, 500), backward: !!cmd.backward }
          )
        }
      case 'snapshot':
        return { text: (await page.locator('body').ariaSnapshot({ timeout: 4000 })).slice(0, 30000) }
      case 'markdown':
        return {
          text: await page.evaluate<string>(String.raw`(() => {
        const root = document.querySelector('main,article') ?? document.body
        const clone = root.cloneNode(true)
        clone.querySelectorAll('script,style,noscript,svg,textarea,input,template,[hidden]').forEach(n => n.remove())
        clone.querySelectorAll('a[href]').forEach(n => { n.textContent = '[' + n.textContent + '](' + n.href.split(/[?#]/)[0] + ')' })
        clone.querySelectorAll('h1,h2,h3,h4,h5,h6,p,li,pre,br,div').forEach(el => {
          const prefix = el.tagName === 'LI' ? '- ' : /^H\d/.test(el.tagName) ? '#'.repeat(Number(el.tagName[1])) + ' ' : ''
          el.prepend('\n' + prefix); el.append('\n')
        })
        return (clone.textContent || '').replace(/\n\s*\n/g, '\n\n').trim().slice(0, 30000)
      })()`)
        }
      case 'performance':
        return {
          text: await page.evaluate<string>(`(() => {
        const nav = performance.getEntriesByType('navigation')[0]
        const resources = performance.getEntriesByType('resource')
        return JSON.stringify({ TTFB_ms: nav && Math.round(nav.responseStart), DOM_ms: nav && Math.round(nav.domContentLoadedEventEnd), load_ms: nav && Math.round(nav.loadEventEnd), resources: resources.length, transfer_KiB: Math.round(resources.reduce((sum, r) => sum + r.transferSize, 0) / 1024), ...Object.fromEntries(performance.getEntriesByType('paint').map(p => [p.name + '_ms', Math.round(p.startTime)])) }, null, 2)
      })()`)
        }
      case 'inspect': {
        if (!Number.isFinite(cmd.x) || !Number.isFinite(cmd.y)) throw new Error('Invalid coordinates')
        return {
          element: await page.evaluate<BrowserResult['element']>(String.raw`((x, y) => {
        const el = document.elementFromPoint(x, y)
        if (!el) return undefined
        const rect = el.getBoundingClientRect()
        const style = getComputedStyle(el)
        const path = []
        for (let n = el; n; n = n.parentElement) {
          if (n.id) { path.unshift('#' + CSS.escape(n.id)); break }
          const index = n.parentElement ? Array.from(n.parentElement.children).indexOf(n) + 1 : 1
          path.unshift(CSS.escape(n.localName) + ':nth-child(' + index + ')')
        }
        const box = { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
        const node = el.cloneNode(false)
        for (const a of Array.from(node.attributes)) if (!['id', 'class', 'role', 'aria-label', 'type', 'name'].includes(a.name)) node.removeAttribute(a.name)
        const css = ['display','position','margin','padding','gap','font','color','background-color','border','border-radius','align-items','justify-content'].map(k => k + ': ' + style.getPropertyValue(k)).join('\n')
        const name = el.getAttribute('aria-label') || el.textContent?.trim().slice(0, 160) || ''
        return { ...box, selector: path.join(' > ').slice(0, 1000), link: el.closest('a')?.href?.slice(0, 2000), details: [node.outerHTML, name, JSON.stringify(box), css].join('\n').slice(0, 3000) }
      })(${cmd.x}, ${cmd.y})`)
        }
      }
      default:
        throw new Error('Unsupported browser action')
    }
  }
}
