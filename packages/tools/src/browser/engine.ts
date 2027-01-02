/**
 * 浏览器引擎：一个会话 = 一个 headless Chromium（Playwright 起），画面走 CDP screencast
 * 推给订阅者（后端 WS 处理器，再经 desktop 内部 WS / web server WS 到渲染端面板）。
 *
 * 与 dogi 的差异只在于事件出口：dogi 是「注册一个 IPC broadcaster」，这里换成
 * **同进程内的订阅中心（hub）**——后端 WS handler 按 sessionId 订阅，引擎把帧 / 状态
 * 直接推给它，再由它转成 WS 帧。这样 desktop 与 web 共用同一份引擎与同一套传输
 * （各自只是把 hub 的事件接到自己的 WS 上），不需要为两者各写一套 IPC 通道。
 *
 * 本模块刻意与 Electron / 具体宿主解耦（依赖经 `setBrowserProfilesRoot` /
 * `setBrowserChannelResolver` 注入），可被纯 Node 验证脚本直接跑。
 */
import { createServer as createNetServer } from 'node:net'
import type { Browser, BrowserContext, CDPSession, Page } from 'playwright'
import type { BrowserChannel, BrowserFrame, BrowserCommand, BrowserControl, BrowserDisplay, BrowserResult, BrowserBox, BrowserSessionState, BrowserViewportMode } from '@fizz/workspace/browser-types'
import { DEFAULT_BROWSER_VIEWPORT, MOBILE_PLATFORM, browserUserAgent, browserViewportPreset, type BrowserViewportPreset } from '@fizz/workspace/browser-types'
import { getActiveProxy, playwrightProxyOption } from '@fizz/workspace/proxy'
import { nextButtonsMask, toCdpCommand } from './input'
import { launchAttempts, type LaunchAttempt } from './resolver'
import {
  browserProfileDirOf,
  browserProfileDirs,
  removeBrowserProfileDir,
  setBrowserProfilesRoot
} from './profiles'
import { ensureChromiumReady } from '../playwright-browsers'
import { pageErrorMessage } from '../headless'

/**
 * playwright 只在真要起浏览器时才加载：它在模块初始化时就算默认缓存目录，
 * 只认 linux / darwin / win32 —— android 上顶层 import 会直接抛
 * `Unsupported platform: android`，把整个 server 拖得起不来（与 `headless.ts`
 * 里 `await import('playwright')` 同一理由）。
 */
type Chromium = (typeof import('playwright'))['chromium']
async function loadChromium(): Promise<Chromium> {
  return (await import('playwright')).chromium
}

import { PanelData, validateDisplay } from './panel'
import { DevicePreview } from './device-preview'
import { CLIPBOARD_BINDING, CLIPBOARD_INIT_SCRIPT, clipboardPayloadOf } from './clipboard'

// ---------------------------------------------------------------------------
// 订阅中心（hub）：sessionId → 订阅者集合
// ---------------------------------------------------------------------------

/** 推给渲染端的事件（自带 sessionId，便于路由） */
import type { BrowserEvent } from '@fizz/workspace/browser-types'
export type { BrowserEvent } from '@fizz/workspace/browser-types'

type BrowserSubscriber = (event: BrowserEvent) => void

const subscribers = new Map<string, Set<BrowserSubscriber>>()

/**
 * 订阅某会话的画面 / 状态事件。返回退订函数。
 * 后端 WS handler 用它在浏览器 WS 连上时订阅、断开时退订。
 */
export function subscribeBrowser(sessionId: string, cb: BrowserSubscriber): () => void {
  let set = subscribers.get(sessionId)
  if (!set) {
    set = new Set()
    subscribers.set(sessionId, set)
  }
  set.add(cb)
  return () => {
    const s = subscribers.get(sessionId)
    if (!s) return
    s.delete(cb)
    if (s.size === 0) subscribers.delete(sessionId)
  }
}

function emitBrowserFrame(frame: BrowserFrame): void {
  subscribers.get(frame.sessionId)?.forEach((cb) => cb(frame))
}
function emitBrowserState(state: BrowserSessionState): void {
  subscribers.get(state.sessionId)?.forEach((cb) => cb(state))
}
function emitBrowserClosed(payload: { sessionId: string; reason: string }): void {
  subscribers.get(payload.sessionId)?.forEach((cb) => cb({ type: 'closed', ...payload }))
}

// ---------------------------------------------------------------------------
// CDP 端点（给最新 @playwright/mcp 经 --cdp-endpoint 附加到内置浏览器）
// ---------------------------------------------------------------------------

/**
 * 每个会话预留下的 loopback 调试端口。**浏览器关闭后仍保留**：Playwright MCP 子进程
 * 记着这个 `--cdp-endpoint`，浏览器在同一个端口重启时 MCP 下一次调用会自行重连；
 * 只有会话被删除 / 应用退出（`purge` / `closeAll`）才释放。
 */
const cdpPorts = new Map<string, number>()
const pendingCdpPorts = new Map<string, Promise<number>>()

function cdpEndpointOf(port: number): string {
  return `http://127.0.0.1:${port}`
}

function allocateLoopbackPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createNetServer()
    server.unref()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = address && typeof address === 'object' ? address.port : 0
      server.close((error) => {
        if (error) reject(error)
        else if (!port) reject(new Error('Failed to allocate a CDP port for the browser.'))
        else resolve(port)
      })
    })
  })
}

/**
 * 浏览器可能还没启动时就要把稳定端点交给 MCP：先预留端口并记在会话名下，
 * 随后 `BrowserSession.start()` 启动 Chromium 时用同一个端口。
 */
export async function prepareBrowserCdpEndpoint(sessionId: string): Promise<string> {
  const active = browserSessions.get(sessionId)
  const activeEndpoint = active?.cdpEndpoint
  if (activeEndpoint) {
    if (!cdpPorts.has(sessionId)) {
      const parsed = Number(new URL(activeEndpoint).port)
      if (Number.isInteger(parsed) && parsed > 0) cdpPorts.set(sessionId, parsed)
    }
    return activeEndpoint
  }
  const existing = cdpPorts.get(sessionId)
  if (existing !== undefined) return cdpEndpointOf(existing)
  let pending = pendingCdpPorts.get(sessionId)
  if (!pending) {
    pending = allocateLoopbackPort()
      .then((port) => {
        cdpPorts.set(sessionId, port)
        return port
      })
      .finally(() => {
        if (pendingCdpPorts.get(sessionId) === pending) pendingCdpPorts.delete(sessionId)
      })
    pendingCdpPorts.set(sessionId, pending)
  }
  return cdpEndpointOf(await pending)
}

/** 会话删除 / 应用退出时释放预留端口 */
export function releaseBrowserCdpEndpoint(sessionId: string): void {
  cdpPorts.delete(sessionId)
  pendingCdpPorts.delete(sessionId)
}

// ---------------------------------------------------------------------------
// 配置注入（与宿主解耦）
// ---------------------------------------------------------------------------

/** 浏览器来源偏好（bundled / system / auto）；profile 根目录在 `./profiles` 里 */
let channelResolver: () => BrowserChannel = () => 'auto'

export function setBrowserChannelResolver(fn: () => BrowserChannel): void {
  channelResolver = fn
}

export function resolveBrowserChannel(): BrowserChannel {
  return channelResolver()
}

/** 一次性配置（后端启动时调用）：根目录 + 浏览器来源偏好 */
export function configureBrowser(opts: { profilesRoot: string; channel?: () => BrowserChannel }): void {
  setBrowserProfilesRoot(opts.profilesRoot)
  if (opts.channel) setBrowserChannelResolver(opts.channel)
}

/**
 * 正在拉起中的会话：`sessionId → start()` 的 promise。
 *
 * 面板（WS 连上自动启动）与 Agent 工具可能**同时**来 ensure，而 `BrowserSession.start`
 * 的守卫是 `if (this.browser) return`，浏览器启动完之前它还没被赋值 —— 两次并发会各
 * launch 一个 Chromium，后起的覆盖前一个，白烧一份内存与端口。这里按 id 去重。
 */
const startingSessions = new Map<string, Promise<BrowserSession>>()

/**
 * 确保某会话的浏览器已拉起：**面板**与 **Agent 工具集**共用同一份会话。
 * 已存在且存活则原样返回；失效先关掉重建；不存在则新建并 `start`
 * （channel 走 `resolveBrowserChannel`，与 `buildBrowserToolSet` 的 `ensureSession` 一致）。
 *
 * 谁触发：面板发来的 `ensure`（用户点了「启动浏览器」）或第一条控制消息、面板重连时带的
 * `autostart=1`（`closed` 之后点「启动浏览器」那条路）、以及 Agent 的 `browser_*`。
 *
 * ⚠️ 自动启动那条**只能由用户显式动作带**：`BrowserPane` 不再「打开面板就拉起浏览器」，
 * 连接一律不带 `autostart`，只有用户点那颗按钮才发 `ensure`（2026-11 用户要求）。
 * 别再把「面板正被看着」当成「要用它」。
 */
export async function ensureBrowserSession(
  sessionId: string,
  mode: BrowserViewportMode = DEFAULT_BROWSER_VIEWPORT,
  channel = resolveBrowserChannel()
): Promise<BrowserSession> {
  const starting = startingSessions.get(sessionId)
  if (starting) return starting
  let session = browserSessions.get(sessionId)
  if (session && !session.isAlive()) {
    await browserSessions.close(sessionId, 'Session expired; restarting').catch(() => {})
    session = undefined
  }
  if (!session) session = browserSessions.create(sessionId, createBrowserSessionHandlers())
  if (!session.isAlive()) {
    const inflight = startingSessions.get(sessionId)
    if (inflight) return inflight
    const target = session
    const launching = target.start(channel, mode).then(
      () => {
        startingSessions.delete(sessionId)
        return target
      },
      (err: unknown) => {
        startingSessions.delete(sessionId)
        throw err
      }
    )
    startingSessions.set(sessionId, launching)
    return launching
  }
  return session
}

// ---------------------------------------------------------------------------
// 会话
// ---------------------------------------------------------------------------

export interface BrowserSessionHandlers {
  onFrame: (frame: BrowserFrame) => void
  onState: (state: BrowserSessionState) => void
  onClosed: (sessionId: string, reason: string) => void
}

/** 默认 handlers：把事件推到 hub */
export function createBrowserSessionHandlers(): BrowserSessionHandlers {
  return {
    onFrame: (frame) => emitBrowserFrame(frame),
    onState: (state) => emitBrowserState(state),
    onClosed: (sessionId, reason) => emitBrowserClosed({ sessionId, reason })
  }
}

type BrowserDevice = Pick<BrowserDisplay, 'width' | 'height' | 'dpr' | 'mode' | 'touch' | 'scheme'>

/** 每颗引擎标签页（Chromium page）各自一份的运行时状态与 screencast 句柄 */
interface PageState {
  cdp: CDPSession | null
  pendingCdp?: Promise<CDPSession | null>
  title: string
  loading: boolean
  canGoBack: boolean
  canGoForward: boolean
  buttonsMask: number
  screencasting: boolean
  startingScreencast?: Promise<void>
  lastFrameAt: number
  trailingFrame?: ReturnType<typeof setTimeout>
  lastFrame: BrowserFrame | null
}

function emptyPageState(): PageState {
  return {
    cdp: null,
    title: '',
    loading: false,
    canGoBack: false,
    canGoForward: false,
    buttonsMask: 0,
    screencasting: false,
    lastFrameAt: 0,
    lastFrame: null
  }
}

function deviceFromPreset(preset: BrowserViewportPreset): BrowserDevice {
  return {
    width: preset.width,
    height: preset.height,
    dpr: preset.dpr,
    mode: preset.mode,
    touch: preset.mode === 'mobile',
    scheme: null
  }
}

export class BrowserSession {
  readonly id: string

  private browser: Browser | null = null
  private context: BrowserContext | null = null
  /** 引擎活动页（Agent / MCP 驱动的那个页面） */
  private page: Page | null = null
  /** 每页独立的 CDP 会话 / 推流 / 导航状态 */
  private pageStates = new WeakMap<Page, PageState>()
  /** 渲染端当前有可见面板订阅的引擎标签 id → 订阅连接数（隐藏的标签不推流） */
  private watchedTabs = new Map<number, number>()

  private readonly handlers: BrowserSessionHandlers
  private channelLabel: string | null = null
  /** 每个标签页各自一份视口 / 设备模拟配置；新标签继承当前标签的设置 */
  private pageDevices = new WeakMap<Page, BrowserDevice>()
  private defaultDevice: BrowserDevice = deviceFromPreset(
    browserViewportPreset(DEFAULT_BROWSER_VIEWPORT)
  )
  /** 仅对当前推流 / 整个会话生效的设置，不随标签切换 */
  private stream: Pick<BrowserDisplay, 'quality' | 'fps' | 'idleMinutes'> = {
    quality: 70,
    fps: 30,
    idleMinutes: 0
  }
  /** 客户端上报的系统/应用亮暗；`scheme: null`（跟随系统）时用它模拟 prefers-color-scheme */
  private systemScheme: 'light' | 'dark' = 'light'
  private control: BrowserControl = 'shared'
  private busy = 0
  private waiters = new Set<() => void>()
  private idle?: ReturnType<typeof setTimeout>
  private switching = Promise.resolve()
  private devicePreview = new DevicePreview()
  private panel = new PanelData(
    () => this.pushState(),
    (entry) => {
      subscribers.get(this.id)?.forEach((cb) => cb({ type: 'log', sessionId: this.id, entry }))
    }
  )
  private cdpPort: number | null = null
  private closed = false
  private contextBound = false
  private boundPages = new WeakSet<Page>()
  private desktopUserAgent = ''
  /** 最近一次状态：重挂载时补状态（URL / 可前进后退 / 加载中等） */
  private lastState: BrowserSessionState | null = null

  constructor(id: string, handlers: BrowserSessionHandlers) {
    this.id = id
    this.handlers = handlers
  }

  /** 供 Playwright MCP 附加的 CDP HTTP 端点；浏览器还没启动时也能从预留端口取到 */
  get cdpEndpoint(): string | null {
    const port = this.cdpPort ?? cdpPorts.get(this.id)
    return port === undefined ? null : cdpEndpointOf(port)
  }

  private async ensureCdpPort(): Promise<number> {
    if (this.cdpPort !== null) return this.cdpPort
    const existing = cdpPorts.get(this.id)
    if (existing !== undefined) {
      this.cdpPort = existing
      return existing
    }
    const port = await allocateLoopbackPort()
    cdpPorts.set(this.id, port)
    this.cdpPort = port
    return port
  }

  async start(channel: BrowserChannel, mode: BrowserViewportMode = DEFAULT_BROWSER_VIEWPORT): Promise<void> {
    if (this.browser) return

    const preset = browserViewportPreset(mode)
    this.defaultDevice = deviceFromPreset(preset)

    const failures: string[] = []

    for (const attempt of launchAttempts(channel)) {
      try {
        await this.launch(attempt, preset)
        return
      } catch (err) {
        failures.push(`${attempt.label}: ${errText(err)}`)
        this.reset()
      }
    }

    /*
     * 自带 headless shell 没下载时，`launchAttempts` 的 auto 候选会把它剔除 ——
     * 但那不是「不可用」，是「还没装」。走到这里说明系统浏览器也没试成，此时在线装
     * 一份 headless shell（与 web_fetch / screenshot 同源）再试一次，别让「没装 =
     * 永远用不了」。显式 bundled 偏好也会走到这里（它本就该触发下载）。
     */
    if (channel === 'bundled' || channel === 'auto') {
      try {
        await ensureChromiumReady()
        await this.launch({ label: 'Chromium', options: {} }, preset)
        return
      } catch (err) {
        failures.push(`Chromium: ${errText(err)}`)
        this.reset()
      }
    }

    throw new Error(`No browser is available. ${failures.join('; ')}`)
  }

  /** 一次启动尝试：成功即把本会话的 browser/context/page 装配好并开播；失败抛错由调用方收尾 */
  private async launch(attempt: LaunchAttempt, preset: BrowserViewportPreset): Promise<void> {
    const chromium = await loadChromium()
    this.channelLabel = attempt.label
    const contextOptions = {
      viewport: { width: preset.width, height: preset.height },
      deviceScaleFactor: preset.dpr,
      ignoreHTTPSErrors: true
    }
    const profileDir = browserProfileDirOf(this.id)
    const cdpPort = await this.ensureCdpPort()
    // 出站代理：Chromium 不认 HTTP(S)_PROXY 环境变量，必须在 launch 选项里带 proxy
    const proxy = playwrightProxyOption(getActiveProxy())
    const launchOptions = {
      ...attempt.options,
      ...(proxy ? { proxy } : {}),
      args: [...(attempt.options.args ?? []), `--remote-debugging-port=${cdpPort}`]
    }
    if (profileDir) {
      this.context = await chromium.launchPersistentContext(profileDir, {
        headless: true,
        ...launchOptions,
        ...contextOptions
      })
      this.browser = this.context.browser()
    } else {
      this.browser = await chromium.launch({ headless: true, ...launchOptions })
      this.context = await this.browser.newContext(contextOptions)
    }
    await this.setupClipboard()
    const existing = this.context.pages()
    const page = existing[0] ?? (await this.context.newPage())
    this.page = page
    this.pageDevices.set(page, { ...this.defaultDevice })
    for (const extra of existing.slice(1)) void extra.close().catch(() => {})
    this.bindPage(page)
    this.desktopUserAgent = await this.readUserAgent()
    await this.startScreencastFor(page)
    await this.applyPageEmulation(page)
    this.bindSessionListeners()
    this.pushState()
  }

  /**
   * 页面内 JS 写剪贴板 → 外层系统剪贴板：授剪贴板权限、挂绑定与注入脚本。
   * 失败不影响浏览器启动（只是页面内复制不自动同步）。
   */
  private async setupClipboard(): Promise<void> {
    const context = this.context
    if (!context) return
    await context.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {})
    await context
      .exposeBinding(CLIPBOARD_BINDING, (source, raw: unknown) => {
        this.emitClipboard(source.page, raw)
      })
      .catch(() => {})
    await context.addInitScript({ content: CLIPBOARD_INIT_SCRIPT }).catch(() => {})
  }

  private emitClipboard(page: Page, raw: unknown): void {
    if (this.closed) return
    const payload = clipboardPayloadOf(raw)
    if (!payload) return
    const event: BrowserEvent = {
      type: 'clipboard',
      sessionId: this.id,
      tab: this.panel.id(page),
      ...payload
    }
    subscribers.get(this.id)?.forEach((cb) => cb(event))
  }

  /** 一次尝试失败后的收尾：清空本次尝试装配的句柄（`closed` / `contextBound` 不动） */
  private reset(): void {
    this.browser = null
    this.context = null
    this.page = null
    this.pageStates = new WeakMap<Page, PageState>()
    this.watchedTabs.clear()
    this.pageDevices = new WeakMap<Page, BrowserDevice>()
  }

  async close(reason = 'Closed by the user'): Promise<void> {
    if (this.closed) return
    this.closed = true
    clearTimeout(this.idle)
    this.waiters.forEach((wake) => wake())
    await this.devicePreview.close()
    const pages = this.pages()
    await Promise.all(pages.map((page) => this.detachPage(page)))
    await this.browser?.close().catch(() => {})
    this.browser = null
    this.context = null
    this.page = null
    this.pageStates = new WeakMap<Page, PageState>()
    this.watchedTabs.clear()
    this.lastState = null
    this.handlers.onClosed(this.id, reason)
  }

  isAlive(): boolean {
    return !this.closed && Boolean(this.page) && !this.page!.isClosed()
  }

  /** 把最新一帧再推一次（面板重挂载时补画面） */
  replayLastFrame(tab?: number): void {
    if (this.closed) return
    const page = tab === undefined ? this.page : (this.findPage(tab) ?? null)
    if (!page) return
    const frame = this.pageState(page).lastFrame
    if (frame) this.handlers.onFrame(frame)
  }

  /** 把最近一次状态再推一次（面板重挂载时补状态，配合 `replayLastFrame`） */
  replayLastState(): void {
    if (this.closed || !this.lastState) return
    this.handlers.onState(this.lastState)
  }

  getPage(): Page {
    if (!this.page) throw new Error('The browser has not started.')
    return this.page
  }

  private pageState(page: Page): PageState {
    let state = this.pageStates.get(page)
    if (!state) {
      state = emptyPageState()
      this.pageStates.set(page, state)
    }
    return state
  }

  /** 当前打开的 page 列表（浏览器没起时为空；单元测试只塞了 page 也能走） */
  private pages(): Page[] {
    const context = this.context ?? this.page?.context() ?? null
    if (!context) return []
    try {
      return context.pages().filter((page) => !page.isClosed())
    } catch {
      return []
    }
  }

  private findPage(tab: number): Page | undefined {
    return this.pages().find((page) => this.panel.id(page) === tab)
  }

  private bindSessionListeners(): void {
    if (this.contextBound) return
    this.contextBound = true
    this.context?.on('page', (p) => {
      this.bindPage(p)
      void this.adoptPage(p).catch(() => {})
    })
    this.browser?.on('disconnected', () => {
      if (!this.closed) void this.close('The browser process exited')
    })
  }

  private enqueue(fn: () => Promise<void>) {
    const result = this.switching.then(fn)
    this.switching = result.catch(() => {})
    return result
  }

  private adoptPage(p: Page) {
    return this.enqueue(() => this.activate(p))
  }

  private deviceOf(page: Page | null): BrowserDevice {
    if (!page) return this.defaultDevice
    let device = this.pageDevices.get(page)
    if (!device) {
      device =
        this.page && this.page !== page
          ? { ...this.deviceOf(this.page) }
          : { ...this.defaultDevice }
      this.pageDevices.set(page, device)
    }
    return device
  }

  private displayFor(page: Page | null): BrowserDisplay {
    return { ...this.deviceOf(page), systemScheme: this.systemScheme, ...this.stream }
  }

  private async activate(p: Page) {
    if (this.closed || p.isClosed() || p === this.page) return
    await this.devicePreview.close()
    const previous = this.page
    if (!this.pageDevices.has(p)) this.pageDevices.set(p, { ...this.deviceOf(previous) })
    this.page = p
    this.pushState()
    await p.bringToFront()
    this.bindPage(p)
    // 非活动页若没有可见面板在订阅，就停掉它的推流（CDP 会话留着复用）
    if (previous && previous !== p && !this.shouldStream(previous)) {
      void this.stopScreencastFor(previous).catch(() => {})
    }
    await this.startScreencastFor(p)
    await this.applyPageEmulation(p)
    await this.refreshNavigation(p)
  }

  private bindPage(page: Page): void {
    if (this.boundPages.has(page)) return
    this.boundPages.add(page)
    this.panel.watch(page)
    // 当前文档可能已在注入脚本之前加载好（持久化 context 的首个页面）：补一次
    void page.evaluate(CLIPBOARD_INIT_SCRIPT).catch(() => {})

    page.on('framenavigated', (frame) => {
      if (frame !== page.mainFrame() || page.isClosed()) return
      if (page === this.page) void this.devicePreview.close()
      this.pageState(page).loading = false
      void this.refreshNavigation(page)
    })
    page.on('load', () => {
      if (this.closed || page.isClosed()) return
      const state = this.pageState(page)
      state.loading = false
      if (page === this.page) void this.refreshNavigation(page)
      else
        void this.panel.title(page).then((title) => {
          state.title = title
          this.pushState()
        })
    })
    page.on('domcontentloaded', () => {
      if (this.closed || page.isClosed()) return
      this.pageState(page).loading = false
      if (page === this.page) void this.refreshNavigation(page)
      else this.pushState()
    })
    page.on('close', () => {
      if (this.closed) return
      this.watchedTabs.delete(this.panel.id(page))
      void this.detachPage(page).catch(() => {})
      if (page !== this.page) return this.pushState()
      const next = this.pages().filter((p) => p !== page).at(-1)
      if (next) void this.adoptPage(next).catch(() => {})
      else void this.close('The page was closed')
    })
  }

  private async applyPageEmulation(page: Page): Promise<void> {
    if (page.isClosed()) return
    const device = this.deviceOf(page)
    await page.setViewportSize({ width: device.width, height: device.height })
    await this.applyDeviceScaleFactor(page, device.dpr)
    await this.applyUserAgent(page, device.mode)
    await page.emulateMedia({ colorScheme: device.scheme ?? this.systemScheme })
    const stream = this.pageState(page).cdp
    await stream
      ?.send('Emulation.setTouchEmulationEnabled', { enabled: device.touch })
      .catch(() => {})
  }

  private async refreshNavigation(page: Page | null = this.page): Promise<void> {
    if (!page || page.isClosed()) return
    const state = this.pageState(page)
    const stream = state.cdp
    if (stream) {
      try {
        const history = await stream.send('Page.getNavigationHistory')
        if (state.cdp !== stream) return
        state.canGoBack = history.currentIndex > 0
        state.canGoForward = history.currentIndex < history.entries.length - 1
      } catch {
        // screencast 未启动时没有 CDP 会话，忽略即可
      }
    }
    if (page.isClosed()) return
    const title = await this.panel.title(page)
    if (page.isClosed()) return
    state.title = title
    this.pushState()
  }

  private pushState(): void {
    if (this.closed) return
    this.lastState = this.state()
    this.handlers.onState(this.lastState)
  }

  state(): BrowserSessionState {
    const pages = this.pages()
    const active = this.page && !this.page.isClosed() ? this.page : null
    const tabs = pages.map((page) => {
      const state = this.pageState(page)
      const device = this.deviceOf(page)
      return {
        id: this.panel.id(page),
        title: state.title || this.panel.titleOf(page),
        url: page.url(),
        loading: state.loading,
        canGoBack: state.canGoBack,
        canGoForward: state.canGoForward,
        viewport: { width: device.width, height: device.height },
        viewportMode: device.mode,
        display: this.displayFor(page),
        uploadId: this.panel.uploadId(page)
      }
    })
    const activeState = active ? this.pageState(active) : null
    const device = active ? this.deviceOf(active) : this.defaultDevice
    return {
      type: 'state',
      tabs,
      activeTab: active ? this.panel.id(active) : 0,
      display: this.displayFor(active),
      control: this.control,
      agentBusy: this.busy,
      downloads: this.panel.downloads,
      uploadId: active ? this.panel.uploadId(active) : undefined,
      sessionId: this.id,
      url: active?.url() ?? '',
      title: activeState?.title || (active ? this.panel.titleOf(active) : ''),
      loading: activeState?.loading ?? false,
      canGoBack: activeState?.canGoBack ?? false,
      canGoForward: activeState?.canGoForward ?? false,
      viewport: { width: device.width, height: device.height },
      viewportMode: device.mode,
      channel: this.channelLabel
    }
  }

  /** 该页当前是否应该推流：只有渲染端有可见面板订阅时才推（隐藏标签 / 活动页被隐藏都不推） */
  private shouldStream(page: Page): boolean {
    return (
      !this.closed &&
      !page.isClosed() &&
      (this.watchedTabs.get(this.panel.id(page)) ?? 0) > 0
    )
  }

  private cdpOf(page: Page): Promise<CDPSession | null> {
    const state = this.pageState(page)
    if (state.cdp) return Promise.resolve(state.cdp)
    if (state.pendingCdp) return state.pendingCdp
    const context = this.context ?? page.context()
    if (!context) return Promise.resolve(null)
    const pending = context
      .newCDPSession(page)
      .then((stream) => {
        state.pendingCdp = undefined
        if (this.closed || page.isClosed()) {
          void stream.detach().catch(() => {})
          return null
        }
        state.cdp = stream
        this.panel.watchProgress(stream, page)
        stream.on('Page.screencastFrame', (ev: { data: string; sessionId: number }) => {
          this.onScreencastFrame(page, stream, ev)
        })
        return stream
      })
      .catch(() => {
        state.pendingCdp = undefined
        return null
      })
    state.pendingCdp = pending
    return pending
  }

  private onScreencastFrame(
    page: Page,
    stream: CDPSession,
    ev: { data: string; sessionId: number }
  ): void {
    const state = this.pageState(page)
    if (this.closed || state.cdp !== stream || page.isClosed()) return
    void stream.send('Page.screencastFrameAck', { sessionId: ev.sessionId }).catch(() => {})
    const device = this.deviceOf(page)
    const frame: BrowserFrame = {
      type: 'frame',
      tab: this.panel.id(page),
      sessionId: this.id,
      // ⚠️ CDP 给的是**裸 base64**，必须补 `data:` 前缀：契约要求 `data` 可直接喂
      // `<img src>`。少了前缀，渲染端会把它当成**相对 URL** 去请求
      // `http://<dev-server>/<整屏 base64>` —— 请求行远超 Node 的 16KB maxHeaderSize，
      // dev server 直接回 **431 Request Header Fields Too Large**（实测踩过）。
      data: `data:image/jpeg;base64,${ev.data}`,
      width: device.width,
      height: device.height
    }
    state.lastFrame = frame

    const streaming = this.shouldStream(page)
    const now = Date.now()
    const delay = 1000 / this.stream.fps - (now - state.lastFrameAt)
    if (delay > 0) {
      if (state.trailingFrame === undefined) {
        state.trailingFrame = setTimeout(() => {
          state.trailingFrame = undefined
          state.lastFrameAt = Date.now()
          const latest = this.pageState(page)
          if (!this.closed && latest.lastFrame && this.shouldStream(page)) {
            this.handlers.onFrame(latest.lastFrame)
          }
        }, delay)
      }
      return
    }
    if (state.trailingFrame !== undefined) {
      clearTimeout(state.trailingFrame)
      state.trailingFrame = undefined
    }
    state.lastFrameAt = now
    // 停流命令在途时还可能有帧到达：只缓存当最后一帧，不再转发给已经隐藏的面板
    if (streaming) this.handlers.onFrame(frame)
  }

  private async startScreencastFor(page: Page): Promise<void> {
    if (!this.shouldStream(page)) return
    const state = this.pageState(page)
    if (state.screencasting) return
    if (state.startingScreencast) {
      await state.startingScreencast
      return
    }
    const task = (async () => {
      const stream = await this.cdpOf(page)
      if (!stream || this.closed || page.isClosed() || !this.shouldStream(page)) return
      if (state.cdp !== stream) return
      const device = this.deviceOf(page)
      try {
        await stream.send('Page.startScreencast', {
          format: 'jpeg',
          quality: this.stream.quality,
          maxWidth: device.width,
          maxHeight: device.height,
          everyNthFrame: 1
        })
        if (
          state.cdp === stream &&
          !this.closed &&
          !page.isClosed() &&
          this.shouldStream(page)
        ) {
          state.screencasting = true
          return
        }
        /**
         * 发送等待期间订阅可能已被取消（隐藏 / 切走 / 脱离页面）：此时 startScreencast
         * 已经生效，必须补发 stop，否则 screencasting 记为 false、stopScreencastFor 又
         * 因为看不到 streaming 而跳过，Chromium 会一直为隐藏标签出帧。
         */
        state.screencasting = false
        await stream.send('Page.stopScreencast').catch(() => {})
      } catch {
        // 画面流起不来不影响会话存活；工具侧的导航 / 快照仍可用
      }
    })()
    state.startingScreencast = task
    try {
      await task
    } finally {
      if (state.startingScreencast === task) state.startingScreencast = undefined
    }
  }

  private async stopScreencastFor(page: Page): Promise<void> {
    const state = this.pageState(page)
    if (state.startingScreencast) await state.startingScreencast.catch(() => {})
    if (state.trailingFrame !== undefined) {
      clearTimeout(state.trailingFrame)
      state.trailingFrame = undefined
    }
    const stream = state.cdp
    const streaming = state.screencasting
    state.screencasting = false
    if (stream && streaming) await stream.send('Page.stopScreencast').catch(() => {})
  }

  private async restartScreencastFor(page: Page): Promise<void> {
    await this.stopScreencastFor(page)
    if (this.shouldStream(page)) await this.startScreencastFor(page)
  }

  private async restartStreams(): Promise<void> {
    await Promise.all(
      this.pages()
        .filter((page) => this.shouldStream(page))
        .map((page) => this.restartScreencastFor(page))
    )
  }

  private async detachPage(page: Page): Promise<void> {
    const state = this.pageState(page)
    await this.stopScreencastFor(page).catch(() => {})
    const stream = state.cdp
    state.cdp = null
    state.lastFrame = null
    if (stream) await stream.detach().catch(() => {})
  }

  /** 渲染端告知某颗标签是否可见：只有可见才推流；不可见（无论是不是活动页）立即暂停（多连接按订阅数计） */
  watchTab(tab: number, watching: boolean): void {
    if (this.closed) return
    const page = this.findPage(tab)
    if (!page) {
      this.watchedTabs.delete(tab)
      return
    }
    if (watching) {
      const count = this.watchedTabs.get(tab) ?? 0
      this.watchedTabs.set(tab, count + 1)
      if (count > 0) return
      const state = this.pageState(page)
      if (state.lastFrame && !state.screencasting) this.handlers.onFrame(state.lastFrame)
      void this.startScreencastFor(page)
        .then(() => {
          if (this.closed || page.isClosed() || (this.watchedTabs.get(tab) ?? 0) <= 0) return
          return this.applyPageEmulation(page)
            .catch(() => {})
            .then(() => this.refreshNavigation(page))
        })
        .catch(() => {})
    } else {
      const count = this.watchedTabs.get(tab) ?? 0
      if (count <= 1) this.watchedTabs.delete(tab)
      else {
        this.watchedTabs.set(tab, count - 1)
        return
      }
      void this.stopScreencastFor(page).catch(() => {})
    }
  }

  async setViewportMode(mode: BrowserViewportMode, tab?: number): Promise<void> {
    await this.enqueue(async () => {
      const page = tab === undefined ? this.page : (this.findPage(tab) ?? null)
      if (!page) return
      const device = this.deviceOf(page)
      if (device.mode === mode) return
      const preset = browserViewportPreset(mode)
      this.pageDevices.set(page, {
        ...device,
        width: preset.width,
        height: preset.height,
        dpr: preset.dpr,
        mode: preset.mode,
        touch: preset.mode === 'mobile'
      })
      await this.restartScreencastFor(page)
      await this.applyPageEmulation(page)
      await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {})
      await this.refreshNavigation(page)
      this.pushState()
    })
  }

  activity() {
    clearTimeout(this.idle)
    if (!this.closed && !this.busy && this.stream.idleMinutes) {
      this.idle = setTimeout(
        () => void browserSessions.close(this.id, 'Idle timeout'),
        this.stream.idleMinutes * 60000
      )
      this.idle.unref()
    }
  }

  async waitForControl(signal?: AbortSignal) {
    while (this.control === 'manual' && !this.closed) {
      signal?.throwIfAborted()
      await new Promise<void>((resolve, reject) => {
        const wake = () => {
          this.waiters.delete(wake)
          signal?.removeEventListener('abort', wake)
          clearTimeout(timer)
          resolve()
        }
        const timer = setTimeout(() => {
          reject(new Error('Manual control timeout'))
          wake()
        }, 120000)
        this.waiters.add(wake)
        signal?.addEventListener('abort', wake, { once: true })
      })
    }
    signal?.throwIfAborted()
    if (this.closed) throw new Error('Browser closed')
  }

  agentAction(name: string, box?: BrowserBox) {
    this.panel.log(this.getPage(), { kind: 'agent', level: 'info', text: name, box })
  }

  async agent<T>(name: string, signal: AbortSignal | undefined, run: () => Promise<T>) {
    await this.waitForControl(signal)
    this.busy++
    this.activity()
    this.pushState()
    this.agentAction(name)
    try {
      return await run()
    } finally {
      this.busy--
      this.activity()
      this.pushState()
    }
  }

  acceptsInput(tab?: number) {
    if (this.control === 'observe') return false
    if (tab === undefined) return !!this.page && !this.page.isClosed()
    const page = this.findPage(tab)
    return !!page && !page.isClosed()
  }

  async command(tab: number, cmd: BrowserCommand): Promise<BrowserResult> {
    const page = this.findPage(tab)
    if (!page) throw new Error('Tab changed')
    this.activity()
    if (cmd.op === 'control') {
      if (!['manual', 'shared', 'observe'].includes(cmd.mode)) throw new Error('Invalid mode')
      this.control = cmd.mode
      if (cmd.mode !== 'manual') this.waiters.forEach((wake) => wake())
      this.pushState()
      return {}
    }
    if (cmd.op === 'liveDevices' && !cmd.enabled) {
      await this.devicePreview.close()
      return {}
    }
    // 侧栏标签关闭 / 停止浏览器是用户对标签的生命周期操作，观察模式下也要放行
    // （否则 UI 关掉最后一颗标签时请求被拒、本地标签却已移除，下次对账又会被补回来）。
    const lifecycle = cmd.op === 'stop' || (cmd.op === 'tab' && cmd.action === 'close')
    if (
      !this.acceptsInput(tab) &&
      !lifecycle &&
      ![
        'logs',
        'networkDetail',
        'networkBody',
        'capture',
        'inspect',
        'performance',
        'snapshot',
        'markdown',
        'selection',
        'download',
        'uploadCancel',
        'clearDownloads'
      ].includes(cmd.op)
    )
      throw new Error('Read only')
    switch (cmd.op) {
      case 'stop':
        await browserSessions.close(this.id)
        break
      case 'tab': {
        if (cmd.action === 'new') {
          if (cmd.url && !/^https?:\/\//i.test(cmd.url)) throw new Error('Invalid URL')
          const next = await page.context().newPage()
          await this.adoptPage(next)
          if (cmd.url) await this.navigate(cmd.url, this.panel.id(next))
        } else {
          const target = page
            .context()
            .pages()
            .find((p) => this.panel.id(p) === cmd.id)
          if (!target) throw new Error('Tab closed')
          if (cmd.action === 'close') {
            if (this.pages().length <= 1) {
              await browserSessions.close(this.id, 'The page was closed')
              break
            }
            await target.close()
          } else await this.adoptPage(target)
        }
        break
      }
      case 'display': {
        let applied: BrowserDisplay | undefined
        await this.enqueue(async () => {
          if (this.closed || page.isClosed()) throw new Error('Tab changed')
          if (!cmd.display || typeof cmd.display !== 'object' || Array.isArray(cmd.display)) throw new Error('Invalid display patch')
          const before = this.displayFor(page)
          // 必须在队列内现取：其它客户端可能刚改完尺寸 / 画质，不能在 await 前抓旧快照。
          const d = validateDisplay({ ...before, ...cmd.display })
          applied = d
          if ((Object.keys(before) as (keyof BrowserDisplay)[]).every(key => before[key] === d[key])) return
          const device = this.deviceOf(page)
          const reload = device.mode !== d.mode
          const deviceChanged = device.width !== d.width || device.height !== d.height || device.dpr !== d.dpr ||
            device.mode !== d.mode || device.touch !== d.touch
          const schemeChanged = device.scheme !== d.scheme || this.systemScheme !== d.systemScheme
          const streamChanged = this.stream.quality !== d.quality || this.stream.fps !== d.fps
          this.pageDevices.set(page, {
            width: d.width,
            height: d.height,
            dpr: d.dpr,
            mode: d.mode,
            touch: d.touch,
            scheme: d.scheme
          })
          this.stream = { quality: d.quality, fps: d.fps, idleMinutes: d.idleMinutes }
          this.systemScheme = d.systemScheme
          this.activity()
          if (deviceChanged) await this.applyPageEmulation(page)
          if (schemeChanged) {
            await Promise.all(this.pages().map(p => p.emulateMedia({ colorScheme: this.deviceOf(p).scheme ?? this.systemScheme }).catch(() => {})))
          }
          // 主题 / 休眠只改对应属性，不能重置所有标签视口并重启每一条画面流。
          if (streamChanged) await this.restartStreams()
          else if (deviceChanged) await this.restartScreencastFor(page)
          this.pushState()
          if (reload) await this.reload(tab)
        })
        return { display: applied }
      }
      case 'liveDevices':
        return { images: await this.devicePreview.sample(this.browser!, page.url()) }
      case 'devices':
        return this.enqueueResult(page)
      default:
        return this.panel.run(page, cmd)
    }
    return {}
  }

  private async enqueueResult(page: Page) {
    const images: string[] = []
    await this.enqueue(async () => {
      if (this.closed || page.isClosed()) throw new Error('Tab changed')
      try {
        for (const [width, height] of [
          [390, 844],
          [768, 1024],
          [1280, 800]
        ]) {
          await page.setViewportSize({ width, height })
          images.push(
            'data:image/jpeg;base64,' +
              (await page.screenshot({ type: 'jpeg', quality: 80, scale: 'css', timeout: 4000 })).toString(
                'base64'
              )
          )
        }
      } finally {
        await this.applyPageEmulation(page)
      }
    })
    return { images }
  }

  private async applyDeviceScaleFactor(page: Page, dpr: number): Promise<void> {
    const stream = this.pageState(page).cdp
    if (!stream) return
    const device = this.deviceOf(page)
    await stream
      .send('Emulation.setDeviceMetricsOverride', {
        width: device.width,
        height: device.height,
        deviceScaleFactor: dpr,
        mobile: false
      })
      .catch(() => {})
  }

  private async applyUserAgent(page: Page, mode: BrowserViewportMode): Promise<void> {
    const stream = this.pageState(page).cdp
    if (!stream) return
    await stream
      .send('Emulation.setUserAgentOverride', {
        userAgent: browserUserAgent(mode, this.desktopUserAgent),
        ...(mode === 'mobile' ? { platform: MOBILE_PLATFORM } : {})
      })
      .catch(() => {})
  }

  private async readUserAgent(): Promise<string> {
    const ua = await this.page?.evaluate(() => navigator.userAgent).catch(() => '')
    return (ua ?? '').replace(/HeadlessChrome/g, 'Chrome')
  }

  private resolvePage(tab?: number): Page | null {
    if (tab === undefined) {
      return this.page && !this.page.isClosed() ? this.page : null
    }
    return this.findPage(tab) ?? null
  }

  async navigate(url: string, tab?: number): Promise<void> {
    const page = this.resolvePage(tab)
    if (!page) throw new Error('The browser has not started.')
    const target = normalizeUrl(url)
    const state = this.pageState(page)
    state.loading = true
    this.pushState()
    try {
      await page.goto(target, { waitUntil: 'domcontentloaded', timeout: 30_000 })
    } catch {
      // 导航失败不算会话失败
    } finally {
      state.loading = false
      await this.refreshNavigation(page)
    }
  }

  async goBack(tab?: number): Promise<void> {
    const page = this.resolvePage(tab)
    if (!page) return
    await page.goBack({ waitUntil: 'domcontentloaded' }).catch(() => {})
    await this.refreshNavigation(page)
  }

  async goForward(tab?: number): Promise<void> {
    const page = this.resolvePage(tab)
    if (!page) return
    await page.goForward({ waitUntil: 'domcontentloaded' }).catch(() => {})
    await this.refreshNavigation(page)
  }

  async reload(tab?: number): Promise<void> {
    const page = this.resolvePage(tab)
    if (!page) return
    await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {})
    await this.refreshNavigation(page)
  }

  /**
   * 外部 MCP（Playwright MCP）操作标签后同步活动页：
   * `browser_tabs select/close/new` 的结果文本会标出当前标签，`select` 也带 index。
   * 只同步默认 context 的页面；隔离 context 的标签引擎面板不跟踪（操作本身仍可用）。
   */
  async syncExternalTabs(
    resultText?: string,
    action?: string,
    index?: number
  ): Promise<void> {
    if (this.closed || !this.context) return
    const pages = this.context.pages().filter((p) => !p.isClosed())
    if (!pages.length) return
    const pick = (tabIndex: number, url?: string): Page | undefined => {
      const byIndex = pages[tabIndex]
      if (byIndex && (!url || byIndex.url() === url)) return byIndex
      const byUrl = url ? pages.find((p) => p.url() === url) : undefined
      return byUrl ?? byIndex
    }
    let target: Page | undefined
    if (resultText) {
      for (const rawLine of resultText.split('\n')) {
        const match = /^-\s*(\d+):\s*\(current\)\s*\[.*\]\((.*)\)/.exec(rawLine.trim())
        if (!match) continue
        target = pick(Number(match[1]), match[2])
        break
      }
    }
    if (!target && action === 'select' && typeof index === 'number' && Number.isInteger(index)) {
      target = pick(index)
    }
    if (!target) target = this.page && pages.includes(this.page) ? this.page : pages[0]
    if (target !== this.page) await this.adoptPage(target)
    else this.pushState()
  }

  /** Playwright MCP 的 browser_resize 改了当前页视口：回写设备状态并重开推流 */
  async syncExternalViewport(): Promise<void> {
    const page = this.page
    if (this.closed || !page || page.isClosed()) return
    const size = page.viewportSize()
    if (!size) return
    const current = this.deviceOf(page)
    if (current.width === size.width && current.height === size.height) {
      this.pushState()
      return
    }
    await this.enqueue(async () => {
      if (this.closed || page.isClosed()) return
      this.pageDevices.set(page, {
        ...this.deviceOf(page),
        width: size.width,
        height: size.height
      })
      await this.restartScreencastFor(page)
      await this.applyPageEmulation(page).catch(() => {})
      this.pushState()
    })
  }

  /** Playwright MCP 的 browser_emulate_media 改了配色方案：只记录，后续面板重放不覆盖 */
  syncExternalScheme(colorScheme: unknown): void {
    const scheme =
      colorScheme === 'light' || colorScheme === 'dark'
        ? colorScheme
        : colorScheme === null || colorScheme === 'no-override'
          ? null
          : undefined
    if (scheme === undefined) return
    const page = this.page
    if (this.closed || !page || page.isClosed()) return
    const device = this.deviceOf(page)
    if (device.scheme === scheme) return
    this.pageDevices.set(page, { ...device, scheme })
    this.pushState()
  }

  async dispatchInput(
    input: import('@fizz/workspace/browser-types').BrowserInputEvent,
    tab?: number
  ): Promise<void> {
    const page = this.resolvePage(tab)
    if (!page) return
    const state = this.pageState(page)
    const stream = state.cdp ?? (await this.cdpOf(page))
    if (!stream) return
    if (input.kind === 'mouse') {
      state.buttonsMask = nextButtonsMask(state.buttonsMask, input.type, input.button)
    }
    const command = toCdpCommand(input, state.buttonsMask)
    if (!command) return
    await stream.send(command.method as never, command.params as never).catch(() => {})
  }
}

/** 用户可能只敲了域名 —— 补 http://（cURL 导入同款处理） */
export function normalizeUrl(input: string): string {
  const trimmed = input.trim()
  if (!trimmed) return 'about:blank'
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return trimmed
  if (trimmed.startsWith('//')) return `https:${trimmed}`
  return `https://${trimmed}`
}

function errText(err: unknown): string {
  // 只回第一行（Call log 太啰嗦），但要先剥掉 playwright 附带的终端样式
  return pageErrorMessage(err).split('\n')[0]
}

// ---------------------------------------------------------------------------
// 会话池
// ---------------------------------------------------------------------------

export class BrowserSessionManager {
  private sessions = new Map<string, BrowserSession>()

  get(id: string): BrowserSession | undefined {
    return this.sessions.get(id)
  }

  has(id: string): boolean {
    return this.sessions.has(id)
  }

  list(): string[] {
    return [...this.sessions.keys()]
  }

  create(id: string, handlers: BrowserSessionHandlers): BrowserSession {
    const existing = this.sessions.get(id)
    if (existing) return existing
    const session = new BrowserSession(id, handlers)
    this.sessions.set(id, session)
    return session
  }

  async close(id: string, reason?: string): Promise<void> {
    const session = this.sessions.get(id)
    if (!session) return
    this.sessions.delete(id)
    await session.close(reason)
  }

  /**
   * 关闭会话并**删除**它的持久化 profile（Cookie / 登录态 / 本地存储一并清除）。
   *
   * 两处调用：会话被删除（`api/conversations/[id]/route.ts`）与用户点「清除网站数据」
   * （`api/conversations/[id]/browser-data/route.ts`）。**顺序不能反** —— 先 `close`
   * 再删目录，否则 Windows 上文件被占着，`rm` 会只成功一半、留下坏 profile。
   */
  async purge(id: string, reason = 'Conversation deleted'): Promise<void> {
    const hadSession = this.sessions.has(id)
    await this.close(id, reason).catch(() => {})
    releaseBrowserCdpEndpoint(id)
    // 浏览器从未启动过就没有 session 对象，但工具装配时可能已经起了 Playwright MCP 子进程：
    // 补发一次 closed 让订阅者（桥接层）也能收掉它，不留孤儿进程。
    if (!hadSession) emitBrowserClosed({ sessionId: id, reason })
    await removeBrowserProfileDir(browserProfileDirOf(id))
  }

  /** 应用退出时调用：不留孤儿浏览器进程 */
  async closeAll(): Promise<void> {
    const all = [...this.sessions.values()]
    this.sessions.clear()
    await Promise.all(all.map((s) => s.close('Application exiting').catch(() => {})))
    for (const id of [...cdpPorts.keys()]) releaseBrowserCdpEndpoint(id)
  }
}

/**
 * 清掉**所有会话**的网站数据（设置页里那颗兜底按钮）。
 *
 * 只关会话、不写「应用退出」：那个 reason 会让面板以为宿主要退出了（见
 * `apps/server/src/server/browser-runtime.ts` 的卸载流程），面板会自己收起。
 * 目录清单取自**磁盘**而不是会话池，残留的孤儿 profile 也一并清掉。
 */
export async function purgeAllBrowserProfiles(reason = 'Website data cleared'): Promise<void> {
  for (const id of browserSessions.list()) {
    await browserSessions.close(id, reason).catch(() => undefined)
  }
  for (const dir of browserProfileDirs()) {
    await removeBrowserProfileDir(dir)
  }
}

export const browserSessions = new BrowserSessionManager()
