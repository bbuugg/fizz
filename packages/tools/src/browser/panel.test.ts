/** 防止浏览器面板控制权跨标签漂移、取消后继续执行、诊断日志携带敏感值。全程使用模拟页面。 */
import { describe, expect, it, vi } from 'vitest'
import type { Browser, CDPSession, Page } from 'playwright'
import { DevicePreview } from './device-preview'
import { EventEmitter } from 'node:events'
import { Script } from 'node:vm'
import { BrowserSession } from './engine'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BROWSER_DOWNLOAD_CHUNK_BYTES, BROWSER_DOWNLOAD_MAX_BYTES, BROWSER_UPLOAD_CHUNK_BYTES, BROWSER_UPLOAD_MAX_BYTES } from '@fizz/workspace/browser-types'
import { PanelData, publicUrl, redact, validateDisplay } from './panel'
import { toCdpCommand } from './input'
import { networkBody } from './network'

function fixture() {
  const page = {
    isClosed: () => false,
    url: () => 'https://example.com',
    context: () => ({ pages: () => [page] })
  }
  const session = new BrowserSession('test', { onState: vi.fn(), onClosed: vi.fn(), onFrame: vi.fn() })
  Object.assign(session, { page })
  return { session, tab: session.state().activeTab }
}

describe('control', () => {
  it('blocks stale inputs and mutations in observation mode', async () => {
    const { session, tab } = fixture()
    expect(session.acceptsInput(tab + 1)).toBe(false)
    await session.command(tab, { op: 'control', mode: 'observe' })
    expect(session.acceptsInput(tab)).toBe(false)
    await expect(session.command(tab, { op: 'tab', action: 'new' })).rejects.toThrow('Read only')
    await expect(session.command(tab + 1, { op: 'control', mode: 'manual' })).rejects.toThrow('Tab changed')
  })
  it('still allows closing tabs and stopping the browser in observation mode', async () => {
    const { session, tab } = fixture()
    await session.command(tab, { op: 'control', mode: 'observe' })
    await expect(session.command(tab, { op: 'tab', action: 'close', id: tab })).resolves.toEqual({})
    await expect(session.command(tab, { op: 'stop' })).resolves.toEqual({})
  })
  it('resumes only after handoff and respects cancellation', async () => {
    const { session, tab } = fixture()
    await session.command(tab, { op: 'control', mode: 'manual' })
    const run = vi.fn(async () => 'done')
    const controller = new AbortController()
    const canceled = session.agent('browser_click', controller.signal, run)
    controller.abort()
    await expect(canceled).rejects.toThrow()
    const pending = session.agent('browser_type', undefined, run)
    expect(run).not.toHaveBeenCalled()
    await session.command(tab, { op: 'control', mode: 'shared' })
    expect(await pending).toBe('done')
    expect(run).toHaveBeenCalledTimes(1)
    expect(session.state().agentBusy).toBe(0)
  })
  it('releases paused operations on close', async () => {
    const { session, tab } = fixture()
    await session.command(tab, { op: 'control', mode: 'manual' })
    const pending = session.waitForControl()
    await session.close()
    await expect(pending).rejects.toThrow('Browser closed')
  })
})

describe('panel data', () => {
  it('skips oversized and pending bodies and checks decoded bytes for chunked responses', async () => {
    const body = vi.fn(async () => Buffer.alloc(512 * 1024 + 1))
    const response = (length: string, end: number) => ({
      headers: () => ({ 'content-length': length }),
      request: () => ({ timing: () => ({ responseEnd: end }) }), body
    }) as unknown as Parameters<typeof networkBody>[0]
    expect(await networkBody(response('999999', 10))).toEqual({ reason: 'large' })
    expect(await networkBody(response('', -1))).toEqual({ reason: 'pending' })
    expect(body).not.toHaveBeenCalled()
    expect(await networkBody(response('', 10))).toEqual({ reason: 'large' })
    expect(body).toHaveBeenCalledOnce()
  })
  it('keeps details tab-local, masks secrets and reads bodies only on demand', async () => {
    const panel = new PanelData(vi.fn(), vi.fn())
    const events = new EventEmitter()
    const page = events as unknown as Page
    panel.watch(page)
    const req = {
      url: () => 'https://example.com/api?id=42&token=hidden',
      resourceType: () => 'fetch', method: () => 'POST',
      headers: () => ({ 'content-type': 'application/json' }),
      headersArray: async () => [{ name: 'Authorization', value: 'hidden' }],
      postDataBuffer: () => Buffer.from('{"password":"hidden","name":"ok"}'),
      timing: () => ({ requestStart: 1, responseStart: 4, responseEnd: 9 })
    }
    const body = vi.fn(async () => Buffer.from('{"code":200,"data":{"access_token":"hidden"}}'))
    events.emit('request', req)
    events.emit('response', {
      request: () => req, status: () => 200, body,
      headersArray: async () => [{ name: 'Set-Cookie', value: 'hidden' }],
      headers: () => ({ 'content-type': 'application/json' })
    })
    const id = panel.logs[0].network!.id
    expect(JSON.stringify(panel.logs)).not.toContain('id=42')
    expect(await panel.run({} as Page, { op: 'networkBody', id })).toEqual({})
    const detail = await panel.run(page, { op: 'networkDetail', id })
    expect(detail.networkDetail?.query).toContain('id: 42')
    expect(detail.networkDetail?.payload).toContain('ok')
    expect(detail.networkDetail?.timing.download).toBe(5)
    expect(JSON.stringify(detail)).not.toContain('hidden')
    expect(body).not.toHaveBeenCalled()
    const result = await panel.run(page, { op: 'networkBody', id })
    expect(JSON.parse(result.networkBody!.text!)).toEqual({ code: 200, data: { access_token: '***' } })
    for (let i = 0; i < 250; i++) panel.log(page, { kind: 'console', level: 'info', text: '' })
    expect(await panel.run(page, { op: 'networkBody', id })).toEqual({})
    expect(body).toHaveBeenCalledTimes(1)
  })
  it('shares two isolated previews between samples and releases them on close', async () => {
    const preview = new DevicePreview()
    const close = vi.fn(async () => {})
    const newPage = vi.fn(async () => ({
      setViewportSize: vi.fn(),
      goto: vi.fn(),
      screenshot: async () => Buffer.from('image')
    }))
    const browser = { newContext: async () => ({ newPage, close }) } as unknown as Browser
    try {
      expect(await preview.sample(browser, 'https://example.com')).toHaveLength(2)
      expect(await preview.sample(browser, 'https://example.com')).toHaveLength(2)
      expect(newPage).toHaveBeenCalledTimes(2)
    } finally {
      await preview.close()
    }
    expect(close).toHaveBeenCalledTimes(1)
  })
  it('serializes overlapping preview samples and skips unavailable urls', async () => {
    const preview = new DevicePreview()
    const newPage = vi.fn(async () => ({
      setViewportSize: vi.fn(async () => {}),
      goto: vi.fn(async () => {}),
      screenshot: async () => Buffer.from('image')
    }))
    const browser = { newContext: async () => ({ newPage, close: vi.fn(async () => {}) }) } as unknown as Browser
    try {
      expect(await preview.sample(browser, 'about:blank')).toEqual([])
      const [a, b] = await Promise.all([
        preview.sample(browser, 'https://example.com'),
        preview.sample(browser, 'https://example.com')
      ])
      expect(a).toHaveLength(2)
      expect(b).toHaveLength(2)
    } finally {
      await preview.close()
    }
  })
  it('stops preview sampling quietly when closed mid-navigation', async () => {
    const preview = new DevicePreview()
    let rejectGoto!: (error: Error) => void
    const goto = vi.fn(
      () =>
        new Promise<void>((_, reject) => {
          rejectGoto = reject
        })
    )
    const close = vi.fn(async () => {})
    const newPage = vi.fn(async () => ({
      setViewportSize: vi.fn(async () => {}),
      goto,
      screenshot: vi.fn()
    }))
    const browser = { newContext: async () => ({ newPage, close }) } as unknown as Browser
    const pending = preview.sample(browser, 'https://example.com')
    await vi.waitFor(() => expect(goto).toHaveBeenCalled())
    await preview.close()
    rejectGoto(new Error('page.goto: net::ERR_ABORTED; maybe frame was detached?'))
    await expect(pending).resolves.toEqual([])
  })
  it('reports bytes only for matching downloads', () => {
    const panel = new PanelData(vi.fn(), vi.fn())
    const stream = Object.assign(new EventEmitter(), { send: async () => {} })
    const page = new EventEmitter()
    panel.watch(page as unknown as Page)
    panel.watchProgress(stream as unknown as CDPSession)
    const url = 'https://example.com/file'
    stream.emit('Page.downloadWillBegin', { guid: '1', url })
    page.emit('download', { url: () => url, suggestedFilename: () => 'file', failure: async () => null })
    stream.emit('Page.downloadProgress', {
      guid: '2',
      receivedBytes: 20,
      totalBytes: 80,
      state: 'inProgress'
    })
    expect(panel.downloads[0].received).toBeUndefined()
    stream.emit('Page.downloadProgress', {
      guid: '1',
      receivedBytes: 30,
      totalBytes: 80,
      state: 'inProgress'
    })
    expect(panel.downloads[0]).toMatchObject({ received: 30, total: 80 })
  })
  it('parses the fixed page scripts without launching Chromium', async () => {
    const panel = new PanelData(vi.fn(), vi.fn())
    const evaluate = vi.fn((source: string) => {
      new Script(source)
    })
    const page = { evaluate } as unknown as Page
    for (const op of ['selection', 'markdown', 'performance'] as const) await panel.run(page, { op })
    await panel.run(page, { op: 'inspect', x: 20, y: 10 })
    await expect(panel.run(page, { op: 'inspect', x: NaN, y: 10 })).rejects.toThrow('Invalid coordinates')
    expect(evaluate).toHaveBeenCalledTimes(4)
  })
  it('rejects oversized full pages before taking a screenshot', async () => {
    const panel = new PanelData(vi.fn(), vi.fn())
    const screenshot = vi.fn()
    const page = { evaluate: async () => true, screenshot } as unknown as Page
    await expect(panel.run(page, { op: 'capture', full: true })).rejects.toThrow('16 MP')
    expect(screenshot).not.toHaveBeenCalled()
  })
  it('streams downloads in chunks by offset and rejects out-of-range offsets', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'fizz-browser-download-'))
    try {
      const path = join(dir, 'big.bin')
      const data = Buffer.concat([
        Buffer.alloc(BROWSER_DOWNLOAD_CHUNK_BYTES, 0x62),
        Buffer.from('tail')
      ])
      await writeFile(path, data)
      const panel = new PanelData(vi.fn(), vi.fn())
      const page = new EventEmitter() as unknown as Page
      panel.watch(page)
      ;(page as unknown as EventEmitter).emit('download', {
        url: () => 'https://example.com/file',
        suggestedFilename: () => 'big.bin',
        failure: async () => null,
        path: async () => path
      })
      await new Promise((resolve) => setTimeout(resolve, 0))
      const id = panel.downloads[0]!.id
      expect(panel.downloads[0]!.status).toBe('ready')

      const first = await panel.run(page, { op: 'download', id, offset: 0 })
      expect(first.file).toMatchObject({
        name: 'big.bin',
        offset: 0,
        size: data.length,
        done: false
      })
      expect(Buffer.from(first.file!.data, 'base64')).toEqual(
        data.subarray(0, BROWSER_DOWNLOAD_CHUNK_BYTES)
      )

      const second = await panel.run(page, {
        op: 'download',
        id,
        offset: BROWSER_DOWNLOAD_CHUNK_BYTES
      })
      expect(second.file).toMatchObject({
        offset: BROWSER_DOWNLOAD_CHUNK_BYTES,
        size: data.length,
        done: true
      })
      expect(Buffer.from(second.file!.data, 'base64')).toEqual(
        data.subarray(BROWSER_DOWNLOAD_CHUNK_BYTES)
      )

      await expect(panel.run(page, { op: 'download', id, offset: data.length + 1 })).rejects.toThrow(
        'Invalid download offset'
      )
      await expect(panel.run(page, { op: 'download', id, offset: -1 })).rejects.toThrow(
        'Invalid download offset'
      )

      // 空文件也能按 0 字节 + done 拉完
      const emptyPath = join(dir, 'empty.bin')
      await writeFile(emptyPath, '')
      ;(page as unknown as EventEmitter).emit('download', {
        url: () => 'https://example.com/empty',
        suggestedFilename: () => 'empty.bin',
        failure: async () => null,
        path: async () => emptyPath
      })
      await new Promise((resolve) => setTimeout(resolve, 0))
      const emptyId = panel.downloads[0]!.id
      const empty = await panel.run(page, { op: 'download', id: emptyId, offset: 0 })
      expect(empty.file).toEqual({ name: 'empty.bin', data: '', offset: 0, size: 0, done: true })
      expect(BROWSER_DOWNLOAD_MAX_BYTES).toBe(256 * 1024 * 1024)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
  it('clears download records and deletes their temporary files best-effort', async () => {
    const panel = new PanelData(vi.fn(), vi.fn())
    const page = new EventEmitter() as unknown as Page
    panel.watch(page)
    const del = vi.fn(async () => undefined)
    ;(page as unknown as EventEmitter).emit('download', {
      url: () => 'https://example.com/a',
      suggestedFilename: () => 'a.bin',
      failure: async () => null,
      delete: del
    })
    ;(page as unknown as EventEmitter).emit('download', {
      url: () => 'https://example.com/b',
      suggestedFilename: () => 'b.bin',
      failure: async () => null,
      delete: del
    })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(panel.downloads).toHaveLength(2)
    await expect(panel.run(page, { op: 'clearDownloads' })).resolves.toEqual({})
    expect(panel.downloads).toEqual([])
    expect(del).toHaveBeenCalledTimes(2)
  })

  it('scopes downloads and clearing to the tab that produced them', async () => {
    const panel = new PanelData(vi.fn(), vi.fn())
    const first = new EventEmitter()
    const second = new EventEmitter()
    panel.watch(first as unknown as Page)
    panel.watch(second as unknown as Page)
    const deleted = new Map<string, ReturnType<typeof vi.fn>>()
    const emit = (page: EventEmitter, name: string) => {
      const del = vi.fn(async () => undefined)
      deleted.set(name, del)
      page.emit('download', {
        url: () => `https://example.com/${name}`,
        suggestedFilename: () => name,
        failure: async () => null,
        delete: del
      })
    }
    emit(first, 'a.bin')
    emit(second, 'b.bin')
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(panel.downloads.map((d) => [d.name, d.tab])).toEqual([
      ['b.bin', panel.id(second as unknown as Page)],
      ['a.bin', panel.id(first as unknown as Page)]
    ])
    await expect(panel.run(first as unknown as Page, { op: 'clearDownloads' })).resolves.toEqual({})
    expect(panel.downloads.map((d) => d.name)).toEqual(['b.bin'])
    expect(deleted.get('a.bin')).toHaveBeenCalledOnce()
    expect(deleted.get('b.bin')).not.toHaveBeenCalled()
  })

  it('keeps file choosers and uploads independent per tab', async () => {
    const panel = new PanelData(vi.fn(), vi.fn())
    const first = new EventEmitter()
    const second = new EventEmitter()
    panel.watch(first as unknown as Page)
    panel.watch(second as unknown as Page)
    const firstSet = vi.fn()
    const secondSet = vi.fn()
    first.emit('filechooser', { page: () => first, setFiles: firstSet })
    const firstId = panel.uploadId(first as unknown as Page)!
    second.emit('filechooser', { page: () => second, setFiles: secondSet })
    const secondId = panel.uploadId(second as unknown as Page)!
    expect(panel.uploadId(first as unknown as Page)).toBe(firstId)
    expect(secondId).not.toBe(firstId)
    const upload = (id: number, name: string) =>
      ({
        op: 'upload' as const,
        id,
        name,
        mime: 'text/plain',
        size: 1,
        index: 0,
        last: true,
        data: 'YQ=='
      }) as const
    await expect(panel.run(first as unknown as Page, upload(firstId, 'a.txt'))).resolves.toEqual({
      uploaded: true
    })
    await expect(panel.run(second as unknown as Page, upload(secondId, 'b.txt'))).resolves.toEqual({
      uploaded: true
    })
    expect(firstSet).toHaveBeenCalledOnce()
    expect(secondSet).toHaveBeenCalledOnce()
  })

  it('binds a file chooser to one page and consumes it once', async () => {
    const panel = new PanelData(vi.fn(), vi.fn())
    const emitter = new EventEmitter()
    const page = emitter as unknown as Page
    panel.watch(page)
    const setFiles = vi.fn()
    emitter.emit('filechooser', { page: () => page, setFiles })
    const upload = {
      op: 'upload',
      id: panel.uploadId(page)!,
      size: 1,
      index: 0,
      last: true,
      data: 'YQ==',
      name: 'x.txt',
      mime: 'text/plain'
    } as const
    await expect(panel.run({} as Page, upload)).rejects.toThrow('Invalid upload')
    await expect(panel.run(page, upload)).resolves.toEqual({ uploaded: true })
    await expect(panel.run(page, upload)).rejects.toThrow('Invalid upload')
    expect(setFiles).toHaveBeenCalledTimes(1)
    expect(setFiles).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'x.txt', mimeType: 'text/plain', buffer: Buffer.from('a') }),
      { timeout: 10000 }
    )
  })

  it('reassembles large uploads from serial chunks, enforces order and total size', async () => {
    const panel = new PanelData(vi.fn(), vi.fn())
    const emitter = new EventEmitter()
    const page = emitter as unknown as Page
    panel.watch(page)
    const setFiles = vi.fn()
    emitter.emit('filechooser', { page: () => page, setFiles })
    const id = panel.uploadId(page)!
    const total = Buffer.concat([
      Buffer.alloc(BROWSER_UPLOAD_CHUNK_BYTES, 0x61),
      Buffer.from('tail')
    ])
    const first = total.subarray(0, BROWSER_UPLOAD_CHUNK_BYTES)
    const base = {
      op: 'upload' as const,
      id,
      name: 'dir/big.bin',
      mime: 'application/octet-stream',
      size: total.length
    }
    // 乱序 / 片长不符 / 非 last 却短了：都不能悄悄通过
    await expect(
      panel.run(page, { ...base, index: 1, last: false, data: first.toString('base64') })
    ).rejects.toThrow('Invalid upload')
    await expect(
      panel.run(page, { ...base, index: 0, last: false, data: Buffer.from('short').toString('base64') })
    ).rejects.toThrow('Invalid upload')
    await expect(
      panel.run(page, { ...base, index: 0, last: true, data: first.toString('base64') })
    ).rejects.toThrow('Invalid upload')
    await expect(
      panel.run(page, {
        ...base,
        size: BROWSER_UPLOAD_MAX_BYTES + 1,
        index: 0,
        last: true,
        data: ''
      })
    ).rejects.toThrow('Invalid upload')

    await expect(
      panel.run(page, { ...base, index: 0, last: false, data: first.toString('base64') })
    ).resolves.toEqual({ uploaded: true })
    expect(setFiles).not.toHaveBeenCalled()
    await expect(
      panel.run(page, {
        ...base,
        index: 1,
        last: true,
        data: Buffer.from('tail').toString('base64')
      })
    ).resolves.toEqual({ uploaded: true })
    expect(setFiles).toHaveBeenCalledOnce()
    expect(setFiles).toHaveBeenCalledWith(
      { name: 'dir_big.bin', mimeType: 'application/octet-stream', buffer: total },
      { timeout: 10000 }
    )
  })

  it('drops unfinished upload chunks on cancel or when a new chooser opens', async () => {
    const panel = new PanelData(vi.fn(), vi.fn())
    const emitter = new EventEmitter()
    const page = emitter as unknown as Page
    panel.watch(page)
    const setFiles = vi.fn()
    emitter.emit('filechooser', { page: () => page, setFiles })
    const id = panel.uploadId(page)!
    const size = BROWSER_UPLOAD_CHUNK_BYTES + 1
    const base = { op: 'upload' as const, id, name: 'x.bin', mime: 'application/octet-stream', size }
    await panel.run(page, {
      ...base,
      index: 0,
      last: false,
      data: Buffer.alloc(BROWSER_UPLOAD_CHUNK_BYTES).toString('base64')
    })
    await panel.run(page, { op: 'uploadCancel', id })
    await expect(
      panel.run(page, { ...base, index: 1, last: true, data: 'YQ==' })
    ).rejects.toThrow('Invalid upload')
    // 重新从 index 0 开始仍然可以完整上传
    emitter.emit('filechooser', { page: () => page, setFiles })
    const nextId = panel.uploadId(page)!
    await panel.run(page, {
      ...base,
      id: nextId,
      index: 0,
      last: false,
      data: Buffer.alloc(BROWSER_UPLOAD_CHUNK_BYTES).toString('base64')
    })
    await panel.run(page, { ...base, id: nextId, index: 1, last: true, data: 'YQ==' })
    await expect(
      panel.run(page, { ...base, id: nextId, index: 1, last: true, data: 'YQ==' })
    ).rejects.toThrow('Invalid upload')
    expect(setFiles).toHaveBeenCalledOnce()
  })
  it('clips logs and removes sensitive fields and query parameters', () => {
    expect(publicUrl('https://user:pass@example.com/path?key=value#secret')).toBe('https://example.com/path')
    expect(redact('Authorization: Bearer sample\nhttps://example.com/?token=test')).toBe(
      'Authorization: ***\nhttps://example.com/'
    )
    const panel = new PanelData(vi.fn(), vi.fn())
    const page = {} as Page
    for (let i = 0; i < 300; i++) panel.log(page, { kind: 'console', level: 'info', text: String(i) })
    expect(panel.logs).toHaveLength(250)
    expect(panel.logs[0].text).toBe('50')
    expect(panel.id(page)).not.toBe(panel.id({} as Page))
  })
  it('validates viewport pixel count, quality, frame rate and idle budget', () => {
    const { session } = fixture()
    const display = session.state().display
    expect(validateDisplay(display)).toEqual(display)
    for (const patch of [
      { dpr: 4 },
      { width: 1 },
      { width: 2560, height: 2560, dpr: 3 },
      { quality: 200 },
      { fps: 0 },
      { idleMinutes: -1 }
    ]) {
      expect(() => validateDisplay({ ...display, ...patch })).toThrow()
    }
  })
  it('ends touch gestures without leaving a pressed point', () => {
    expect(toCdpCommand({ kind: 'touch', type: 'touchEnd', x: 7, y: 9 }, 0)?.params.touchPoints).toEqual([])
    expect(toCdpCommand({ kind: 'text', text: '中文' }, 0)?.method).toBe('Input.insertText')
  })
})
