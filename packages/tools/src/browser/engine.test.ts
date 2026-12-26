/**
 * 防回归：内置浏览器必须在**启动前**就给出稳定的 CDP 端点并把它传给 Chromium
 * （最新 @playwright/mcp 需要 --cdp-endpoint 指向这个地址）；浏览器关闭后同会话重启
 * 沿用同一端口，避免 MCP 子进程记着的端点点失效；外部 MCP 改标签 / 视口 / 配色后
 * 引擎状态要跟着同步回面板。
 *
 * 不拉真实浏览器：`playwright` 与 `node:net` 全部 mock，只验证参数与状态同步。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mock = vi.hoisted(() => ({
  nextPort: 41000,
  launch: vi.fn(),
  launchPersistentContext: vi.fn()
}))

vi.mock('node:net', () => ({
  createServer: () => {
    const port = mock.nextPort++
    const server = {
      unref: () => undefined,
      once: () => server,
      listen: (_port: number, _host: string, cb?: () => void) => {
        cb?.()
      },
      address: () => ({ port }),
      close: (cb?: (err?: Error) => void) => {
        cb?.()
      }
    }
    return server
  }
}))

vi.mock('playwright', () => ({
  chromium: {
    launch: mock.launch,
    launchPersistentContext: mock.launchPersistentContext
  }
}))

vi.mock('../playwright-browsers', () => ({
  ensureChromiumReady: vi.fn(async () => undefined)
}))

import {
  BrowserSession,
  browserSessions,
  prepareBrowserCdpEndpoint,
  releaseBrowserCdpEndpoint,
  subscribeBrowser
} from './engine'
import { setBrowserProfilesRoot } from './profiles'

interface FakePageOptions {
  url?: string
  title?: string
  viewport?: { width: number; height: number }
}

interface FakeCdp {
  id: number
  on: (...args: unknown[]) => void
  send: (method: string) => Promise<unknown>
  detach: () => Promise<void>
  calls: unknown[][]
}

interface FakePage {
  isClosed: () => boolean
  url: () => string
  title: () => Promise<string>
  evaluate: () => Promise<string>
  on: (event: string, cb: (...args: unknown[]) => void) => void
  bringToFront: () => Promise<void>
  setViewportSize: (size: { width: number; height: number }) => Promise<void>
  viewportSize: () => { width: number; height: number }
  emulateMedia: (...args: unknown[]) => Promise<void>
  goto: (url: string) => Promise<void>
  reload: () => Promise<void>
  context: () => FakeContext
  close: () => Promise<void>
  setUrl: (url: string) => void
  setTitle: (title: string) => void
  emit: (event: string, ...args: unknown[]) => void
}

interface FakeContext {
  pages: () => FakePage[]
  newPage: () => Promise<FakePage>
  newCDPSession: (page?: FakePage) => Promise<FakeCdp>
  cdps: FakeCdp[]
  grantPermissions: (...args: unknown[]) => Promise<void>
  exposeBinding: (...args: unknown[]) => Promise<void>
  addInitScript: (...args: unknown[]) => Promise<void>
  on: (...args: unknown[]) => void
  addPages: (...next: FakePage[]) => void
}

function fakePage(context: FakeContext, opts: FakePageOptions = {}): FakePage {
  let url = opts.url ?? 'about:blank'
  let title = opts.title ?? 'Test page'
  let viewport = opts.viewport ?? { width: 1280, height: 720 }
  let closed = false
  const listeners = new Map<string, Array<(...args: unknown[]) => void>>()
  const page: FakePage = {
    isClosed: () => closed,
    url: () => url,
    title: async () => title,
    evaluate: async () => 'Mozilla/5.0 HeadlessChrome/120',
    on: vi.fn((event: string, cb: (...args: unknown[]) => void) => {
      const list = listeners.get(event) ?? []
      list.push(cb)
      listeners.set(event, list)
    }),
    bringToFront: vi.fn(async () => undefined),
    setViewportSize: vi.fn(async (size: { width: number; height: number }) => {
      viewport = size
    }),
    viewportSize: () => viewport,
    emulateMedia: vi.fn(async () => undefined),
    goto: vi.fn(async (next: string) => {
      url = next
    }),
    reload: vi.fn(async () => undefined),
    context: () => context,
    close: vi.fn(async () => {
      if (closed) return
      closed = true
      for (const cb of listeners.get('close') ?? []) cb()
    }),
    setUrl: (next: string) => {
      url = next
    },
    setTitle: (next: string) => {
      title = next
    },
    emit: (event: string, ...args: unknown[]) => {
      for (const cb of listeners.get(event) ?? []) cb(...args)
    }
  }
  return page
}

function fakeContext(): FakeContext {
  const pages: FakePage[] = []
  const cdps: FakeCdp[] = []
  let cdpCount = 0
  const context: FakeContext = {
    pages: () => pages.slice(),
    newPage: vi.fn(async () => {
      const page = fakePage(context)
      pages.push(page)
      return page
    }),
    cdps,
    newCDPSession: vi.fn(async () => {
      const calls: unknown[][] = []
      const cdp: FakeCdp = {
        id: ++cdpCount,
        on: vi.fn(),
        calls,
        send: vi.fn(async (method: string, ...args: unknown[]) => {
          calls.push([method, ...args])
          return method === 'Page.getNavigationHistory'
            ? { currentIndex: 0, entries: [{ url: '' }] }
            : {}
        }),
        detach: vi.fn(async () => undefined)
      }
      cdps.push(cdp)
      return cdp
    }),
    grantPermissions: vi.fn(async () => undefined),
    exposeBinding: vi.fn(async () => undefined),
    addInitScript: vi.fn(async () => undefined),
    on: vi.fn(),
    addPages: (...next: FakePage[]) => {
      pages.push(...next)
    }
  }
  return context
}

function fakeBrowser(context: FakeContext) {
  return {
    newContext: vi.fn(async () => context),
    on: vi.fn(),
    close: vi.fn(async () => undefined)
  }
}

let context: FakeContext

beforeEach(() => {
  vi.clearAllMocks()
  setBrowserProfilesRoot(null)
  context = fakeContext()
  mock.launch.mockImplementation(async () => fakeBrowser(context))
})

afterEach(() => {
  setBrowserProfilesRoot(null)
})

function handlers() {
  return { onFrame: vi.fn(), onState: vi.fn(), onClosed: vi.fn() }
}

describe('浏览器 CDP 端点', () => {
  it('双客户端的 display patch 在队列内合并，主题更新不能拿旧尺寸覆盖新预设', async () => {
    const id = 'agent-browser:display-patches'
    const h = handlers()
    const session = new BrowserSession(id, h)
    await session.start('bundled')
    const tab = session.state().activeTab
    const page = context.pages()[0]!
    await Promise.all([
      session.command(tab, { op: 'display', display: { width: 375, height: 667, dpr: 2, mode: 'mobile', touch: true } }),
      session.command(tab, { op: 'display', display: { systemScheme: 'dark' } })
    ])
    expect(session.state().display).toMatchObject({ width: 375, height: 667, dpr: 2, systemScheme: 'dark' })
    const updates = h.onState.mock.calls.length
    vi.mocked(page.setViewportSize).mockClear()
    vi.mocked(page.emulateMedia).mockClear()
    await session.command(tab, { op: 'display', display: { systemScheme: 'dark' } })
    expect(page.setViewportSize).not.toHaveBeenCalled()
    expect(page.emulateMedia).not.toHaveBeenCalled()
    expect(h.onState).toHaveBeenCalledTimes(updates)
    await session.close()
    releaseBrowserCdpEndpoint(id)
  })

  it('只改主题 / 休眠不重启画面流，不重设视口，不触碰另一标签的尺寸', async () => {
    const id = 'agent-browser:display-streams'
    const session = new BrowserSession(id, handlers())
    await session.start('bundled')
    const tab = session.state().activeTab
    const page = context.pages()[0]!
    session.watchTab(tab, true)
    await vi.waitFor(() => expect(context.cdps).toHaveLength(1))
    await vi.waitFor(() => expect(context.cdps[0].calls.some(([method]) => method === 'Page.startScreencast')).toBe(true))
    context.cdps[0].calls.length = 0
    vi.mocked(page.setViewportSize).mockClear()
    await session.command(tab, { op: 'display', display: { systemScheme: 'dark' } })
    await session.command(tab, { op: 'display', display: { idleMinutes: 10 } })
    expect(page.setViewportSize).not.toHaveBeenCalled()
    expect(context.cdps[0].calls.some(([method]) => method === 'Page.stopScreencast')).toBe(false)
    await session.close()
    releaseBrowserCdpEndpoint(id)
  })

  it('启动前预留稳定端点，重启沿用同一端口，释放后换新端口', async () => {
    const id = 'agent-browser:cdp-stable'
    const endpoint = await prepareBrowserCdpEndpoint(id)
    expect(endpoint).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/)
    expect(await prepareBrowserCdpEndpoint(id)).toBe(endpoint)
    const port = new URL(endpoint).port

    const first = new BrowserSession(id, handlers())
    expect(first.cdpEndpoint).toBe(endpoint)
    await first.start('bundled')
    expect(mock.launch).toHaveBeenCalledTimes(1)
    const firstOptions = mock.launch.mock.calls[0]![0] as { args?: string[] }
    expect(firstOptions.args).toContain(`--remote-debugging-port=${port}`)
    await first.close()

    const second = new BrowserSession(id, handlers())
    expect(second.cdpEndpoint).toBe(endpoint)
    await second.start('bundled')
    expect(mock.launch).toHaveBeenCalledTimes(2)
    const secondOptions = mock.launch.mock.calls[1]![0] as { args?: string[] }
    expect(secondOptions.args).toContain(`--remote-debugging-port=${port}`)
    await second.close()

    releaseBrowserCdpEndpoint(id)
    const fresh = await prepareBrowserCdpEndpoint(id)
    expect(fresh).not.toBe(endpoint)
  })

  it('外部 MCP 改视口 / 配色 / 切换标签后同步引擎状态', async () => {
    const id = 'agent-browser:sync'
    const session = new BrowserSession(id, handlers())
    const first = fakePage(context, { url: 'https://one.test', title: 'One' })
    context.addPages(first)
    await session.start('bundled')

    first.setViewportSize({ width: 900, height: 500 })
    await session.syncExternalViewport()
    expect(session.state().display.width).toBe(900)
    expect(session.state().display.height).toBe(500)

    session.syncExternalScheme('dark')
    expect(session.state().display.scheme).toBe('dark')

    const second = fakePage(context, { url: 'https://two.test', title: 'Two' })
    context.addPages(second)
    await session.syncExternalTabs('- 1: (current) [Two](https://two.test)', 'select', 1)
    expect(session.state().url).toBe('https://two.test')
    expect(second.bringToFront).toHaveBeenCalled()

    // 关闭当前标签后按 MCP 标记的 current 行切回第一页
    await session.syncExternalTabs('- 0: (current) [One](https://one.test)')
    expect(session.state().url).toBe('https://one.test')
    await session.close()
    releaseBrowserCdpEndpoint(id)
  })

  it('跟随系统时用客户端上报的 systemScheme 模拟配色，手动指定优先', async () => {
    const id = 'agent-browser:system-scheme'
    const session = new BrowserSession(id, handlers())
    await session.start('bundled')
    const page = context.pages()[0]!
    const emulate = page.emulateMedia as ReturnType<typeof vi.fn>
    expect(emulate).toHaveBeenLastCalledWith({ colorScheme: 'light' })

    const activeTab = session.state().activeTab
    await session.command(activeTab, {
      op: 'display',
      display: { ...session.state().display, scheme: null, systemScheme: 'dark' }
    })
    expect(session.state().display.systemScheme).toBe('dark')
    expect(emulate).toHaveBeenLastCalledWith({ colorScheme: 'dark' })

    await session.command(activeTab, {
      op: 'display',
      display: { ...session.state().display, scheme: 'light', systemScheme: 'dark' }
    })
    expect(session.state().display.scheme).toBe('light')
    expect(emulate).toHaveBeenLastCalledWith({ colorScheme: 'light' })

    await session.close()
    releaseBrowserCdpEndpoint(id)
  })

  it('多标签按 tab 独立操作，切换活动页后非活动页可订阅画面，关闭最后一个标签会停浏览器', async () => {
    const id = 'agent-browser:multi-tab'
    const h = handlers()
    const session = browserSessions.create(id, h)
    await session.start('bundled')
    const first = context.pages()[0]!
    const firstTab = session.state().tabs[0]!.id

    await session.command(firstTab, { op: 'tab', action: 'new' })
    const tabs = session.state().tabs
    expect(tabs).toHaveLength(2)
    const second = context.pages()[1]!
    const secondTab = tabs.find((tab) => tab.id !== firstTab)!.id
    expect(session.state().activeTab).toBe(secondTab)

    // 命令按传入的 tab 寻址，不要求必须是活动页
    await session.navigate('https://one.test', firstTab)
    await session.navigate('https://two.test', secondTab)
    expect(first.url()).toBe('https://one.test')
    expect(second.url()).toBe('https://two.test')

    // 视口按标签独立
    await session.command(firstTab, {
      op: 'display',
      display: { ...session.state().display, width: 800, height: 600 }
    })
    const after = session.state().tabs
    expect(after.find((tab) => tab.id === firstTab)!.viewport).toEqual({ width: 800, height: 600 })
    expect(after.find((tab) => tab.id === secondTab)!.viewport).toEqual({ width: 1280, height: 800 })

    // 活动页被隐藏时同样不推流：没有 watch 前连 CDP screencast 会话都不建
    expect(context.cdps).toHaveLength(0)
    session.watchTab(firstTab, true)
    session.watchTab(firstTab, true)
    await vi.waitFor(() => expect(context.cdps).toHaveLength(1))
    const firstCdp = context.cdps[0]!
    const starts = () =>
      firstCdp.calls.filter(([method]) => method === 'Page.startScreencast').length
    const stops = () =>
      firstCdp.calls.filter(([method]) => method === 'Page.stopScreencast').length
    await vi.waitFor(() => expect(starts()).toBe(1))
    session.watchTab(firstTab, false)
    expect(stops()).toBe(0)
    session.watchTab(firstTab, false)
    await vi.waitFor(() => expect(stops()).toBe(1))

    // 关闭非最后一个标签只关那一页；关闭最后一个标签停止整个浏览器会话
    await session.command(secondTab, { op: 'tab', action: 'close', id: firstTab })
    expect(first.isClosed()).toBe(true)
    expect(session.state().tabs.map((tab) => tab.id)).toEqual([secondTab])
    await session.command(secondTab, { op: 'tab', action: 'close', id: secondTab })
    await vi.waitFor(() => expect(h.onClosed).toHaveBeenCalledWith(id, 'The page was closed'))
    browserSessions.close(id).catch(() => {})
    releaseBrowserCdpEndpoint(id)
  })

  it('watch(false) 落在 startScreencast 发送等待期间时补发 stop，且不再转发残留帧', async () => {
    const id = 'agent-browser:watch-race'
    const h = handlers()
    const session = browserSessions.create(id, h)
    await session.start('bundled')
    const tab = session.state().tabs[0]!.id
    const calls: unknown[][] = []
    let releaseStart!: () => void
    const startGate = new Promise<void>((resolve) => {
      releaseStart = resolve
    })
    let frameListener: ((ev: { data: string; sessionId: number }) => void) | undefined
    context.newCDPSession = async (): Promise<FakeCdp> => ({
      id: 1,
      calls,
      on: (...args: unknown[]) => {
        const [event, cb] = args
        if (event === 'Page.screencastFrame' && typeof cb === 'function') {
          frameListener = cb as (ev: { data: string; sessionId: number }) => void
        }
      },
      send: async (method: string, ...args: unknown[]) => {
        calls.push([method, ...args])
        if (method === 'Page.startScreencast') await startGate
        return method === 'Page.getNavigationHistory'
          ? { currentIndex: 0, entries: [{ url: '' }] }
          : {}
      },
      detach: async () => undefined
    })

    session.watchTab(tab, true)
    await vi.waitFor(() => expect(calls.some(([method]) => method === 'Page.startScreencast')).toBe(true))
    // 在 startScreencast 的 await 期间取消订阅：原来的实现会漏发 stop
    session.watchTab(tab, false)
    releaseStart()
    await vi.waitFor(() => expect(calls.some(([method]) => method === 'Page.stopScreencast')).toBe(true))

    // 停流在途到达的帧只缓存，不再发给隐藏面板
    frameListener?.({ data: 'AAAA', sessionId: 1 })
    expect(h.onFrame).not.toHaveBeenCalled()

    await session.close()
    releaseBrowserCdpEndpoint(id)
  })

  it('浏览器从未启动过时 purge 也补发 closed，便于桥接层收掉 MCP 子进程', async () => {
    const id = 'agent-browser:purge-empty'
    const events: string[] = []
    const unsubscribe = subscribeBrowser(id, (event) => events.push(event.type))
    await browserSessions.purge(id, '会话已删除')
    unsubscribe()
    releaseBrowserCdpEndpoint(id)
    expect(events).toContain('closed')
  })
})
