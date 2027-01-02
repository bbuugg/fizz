import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { app, BrowserWindow, ipcMain, screen, type Rectangle } from 'electron'
import type { WidgetSpec, WidgetState, WidgetStatus } from '@fizz/plugin'
import { WINDOW_IPC, type WidgetEvent, type WidgetRequest } from '../shared/window'

type Pref = { enabled: boolean; bounds?: Rectangle; pinned?: boolean; pass?: WidgetState['pass'] }
type Live = { win: BrowserWindow; pass: WidgetState['pass']; ready: boolean; startup?: NodeJS.Timeout; hit: number; ignored: boolean }

/**
 * 宿主内置辅助窗口（host window）规格。
 *
 * 插件挂件窗口由 `widget` 面的同步清单驱动、每个面可多开；宿主内置窗口（如桌面悬浮
 * 命令面板）是固定单例、由宿主代码控制显隐。两类窗口共用同一套桌面窗口管理器：
 * 创建参数、preload 隔离、崩溃/加载失败回收、多屏 refit、退出清理都走同一份实现，
 * 不各写一套 BrowserWindow 生命周期。
 */
export interface HostWindowSpec {
  /** 窗口标识（唯一） */
  key: string
  /** 传给 preload 的启动参数（如 `--fizz-launcher`） */
  args: string[]
  width: number
  height: number
  transparent: boolean
  alwaysOnTop: boolean
  resizable: boolean
  movable?: boolean
  minimizable?: boolean
  maximizable?: boolean
  /** 每次显示前按所在显示器工作区计算位置；不传则居中 */
  place?: (workArea: Rectangle) => Rectangle
  /** 失焦自动隐藏（悬浮命令面板用） */
  hideOnBlur?: boolean
  /** 系统关闭是否放行（真正退出时返回 true）；不传 = 直接放行 */
  allowSystemClose?: () => boolean
  /** 显示后（已定位、show、focus、置顶）回调 */
  onShown?: (win: BrowserWindow) => void
  /** 启动超时 / 渲染崩溃 / 加载失败后回调（窗口已被销毁，下次 show 会重建） */
  onFailed?: (reason: string) => void
}

export interface HostWindowHandle {
  ensure(): boolean
  show(): boolean
  hide(): void
  destroy(): void
  isVisible(): boolean
  window(): BrowserWindow | null
}

export interface DesktopWindowManager {
  /** 注册宿主内置辅助窗口（由同一管理器负责生命周期） */
  registerHostWindow(spec: HostWindowSpec): HostWindowHandle
  /** 销毁所有窗口（主窗口关闭 / 退出时由管理器自己调用） */
  shutdown(): void
}

interface HostEntry {
  spec: HostWindowSpec
  win: BrowserWindow | null
  startup?: NodeJS.Timeout
}

interface ManagedWindowOptions {
  args: string[]
  bounds: Rectangle
  transparent: boolean
  alwaysOnTop: boolean
  resizable: boolean
  hasShadow?: boolean
  minWidth?: number
  minHeight?: number
  maxWidth?: number
  maxHeight?: number
  movable?: boolean
  minimizable?: boolean
  maximizable?: boolean
  fullscreenable?: boolean
}
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(v)))

/** 主进程只处理 DIP，显示器可有负原点。恢复、换屏、缩放和键盘移动共用边界。 */
export function fitWidget(area: Rectangle, spec: WidgetSpec, rect?: Rectangle, slot = 0): Rectangle {
  const size = spec.options?.defaultSize
  const width = clamp(rect?.width ?? size?.width ?? 280, 64, Math.min(area.width, 4096))
  const height = clamp(rect?.height ?? size?.height ?? 180, 64, Math.min(area.height, 4096))
  return { width, height,
    x: clamp(rect?.x ?? area.x + area.width - width - 24 - slot * 28, area.x, area.x + area.width - width),
    y: clamp(rect?.y ?? area.y + 24 + slot * 28, area.y, area.y + area.height - height) }
}

function readPrefs(path: string) {
  const prefs = new Map<string, Pref>()
  try {
    const records = JSON.parse(readFileSync(path, 'utf8')) as Record<string, Pref>
    for (const [key, value] of Object.entries(records)) {
      if (typeof value?.enabled !== 'boolean') continue
      const r = value.bounds
      prefs.set(key, { enabled: value.enabled,
        bounds: r && [r.x, r.y, r.width, r.height].every(Number.isSafeInteger) ? r : undefined,
        pinned: typeof value.pinned === 'boolean' ? value.pinned : undefined,
        pass: value.pass && ['auto', 'always', 'never'].includes(value.pass) ? value.pass : undefined })
    }
  } catch { /* 首次运行或偏好损坏：不自动开启任何窗口。 */ }
  return prefs
}

export function registerDesktopWidgets(owner: () => BrowserWindow | null, preferences: () => Electron.WebPreferences, load: (win: BrowserWindow) => void, revealMain?: () => void): DesktopWindowManager {
  const file = join(app.getPath('userData'), 'desktop-widgets.json')
  const prefs = readPrefs(file)
  const live = new Map<string, Live>(), failed = new Set<string>()
  const hostWindows = new Map<string, HostEntry>()
  let specs = new Map<string, WidgetSpec>(), status: WidgetStatus = 'idle'
  let parent: BrowserWindow | null = null
  let saveTimer: NodeJS.Timeout | undefined, poll: NodeJS.Timeout | undefined

  /** 所有辅助窗口（插件挂件 + 宿主内置窗口）共用同一套创建参数与 preload 隔离 */
  function createManagedWindow(o: ManagedWindowOptions): BrowserWindow {
    const win = new BrowserWindow({
      ...o.bounds,
      show: false,
      frame: false,
      skipTaskbar: true,
      transparent: o.transparent,
      hasShadow: o.hasShadow ?? !o.transparent,
      backgroundColor: o.transparent ? '#00000000' : '#ffffff',
      alwaysOnTop: o.alwaysOnTop,
      resizable: o.resizable,
      fullscreenable: o.fullscreenable ?? false,
      maximizable: o.maximizable ?? false,
      ...(o.minWidth !== undefined ? { minWidth: o.minWidth } : {}),
      ...(o.minHeight !== undefined ? { minHeight: o.minHeight } : {}),
      ...(o.maxWidth !== undefined ? { maxWidth: o.maxWidth } : {}),
      ...(o.maxHeight !== undefined ? { maxHeight: o.maxHeight } : {}),
      ...(o.movable !== undefined ? { movable: o.movable } : {}),
      ...(o.minimizable !== undefined ? { minimizable: o.minimizable } : {}),
      webPreferences: { ...preferences(), webviewTag: false, additionalArguments: o.args }
    })
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.webContents.on('will-navigate', (event) => event.preventDefault())
    return win
  }

  /** 绑定主窗口生命周期：主窗口真正关闭 / 整页导航 / 渲染器崩溃时回收所有辅助窗口 */
  function attachOwner(): void {
    const current = owner()
    if (!current || parent === current) return
    parent = current
    parent.once('closed', () => { shutdown(); parent = null })
    parent.webContents.on('did-start-navigation', info => { if (info.isMainFrame && !info.isSameDocument) shutdown() })
    parent.webContents.on('render-process-gone', shutdown)
  }

  function hostBounds(spec: HostWindowSpec, area?: Rectangle): Rectangle {
    const target = area ?? screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea
    if (spec.place) return spec.place(target)
    const width = Math.min(spec.width, target.width)
    const height = Math.min(spec.height, target.height)
    return {
      x: Math.round(target.x + (target.width - width) / 2),
      y: Math.round(target.y + (target.height - height) / 2),
      width,
      height
    }
  }

  function destroyHost(entry: HostEntry): void {
    clearTimeout(entry.startup)
    entry.startup = undefined
    const win = entry.win
    entry.win = null
    if (win && !win.isDestroyed()) win.destroy()
  }

  function registerHostWindow(spec: HostWindowSpec): HostWindowHandle {
    if (hostWindows.has(spec.key)) throw new Error(`宿主窗口已注册：${spec.key}`)
    const entry: HostEntry = { spec, win: null }
    hostWindows.set(spec.key, entry)
    const ensure = (): BrowserWindow | null => {
      if (entry.win && !entry.win.isDestroyed()) return entry.win
      attachOwner()
      const win = createManagedWindow({
        args: spec.args,
        bounds: hostBounds(spec),
        transparent: spec.transparent,
        alwaysOnTop: spec.alwaysOnTop,
        resizable: spec.resizable,
        movable: spec.movable,
        minimizable: spec.minimizable,
        maximizable: spec.maximizable,
        fullscreenable: false
      })
      entry.win = win
      const fail = (reason: string): void => {
        if (entry.win !== win) return
        clearTimeout(entry.startup)
        entry.startup = undefined
        entry.win = null
        if (!win.isDestroyed()) win.destroy()
        spec.onFailed?.(reason)
      }
      entry.startup = setTimeout(() => fail('启动超时'), 20000)
      win.webContents.once('did-finish-load', () => { clearTimeout(entry.startup); entry.startup = undefined })
      win.webContents.once('render-process-gone', () => fail('渲染进程崩溃'))
      win.webContents.on('did-fail-load', (_e, _code, _desc, _url, isMain) => { if (isMain) fail('页面加载失败') })
      win.once('closed', () => {
        clearTimeout(entry.startup)
        entry.startup = undefined
        if (entry.win === win) entry.win = null
      })
      if (spec.hideOnBlur) {
        win.on('blur', () => { if (!win.isDestroyed() && win.isVisible()) win.hide() })
      }
      if (spec.allowSystemClose) {
        win.on('close', (event) => {
          if (spec.allowSystemClose?.()) return
          event.preventDefault()
          win.hide()
        })
      }
      load(win)
      return win
    }
    return {
      ensure: () => !!ensure(),
      show: () => {
        const win = ensure()
        if (!win) return false
        win.setBounds(hostBounds(spec))
        if (win.isMinimized()) win.restore()
        win.show()
        win.focus()
        win.moveTop()
        spec.onShown?.(win)
        return true
      },
      hide: () => {
        const win = entry.win
        if (win && !win.isDestroyed() && win.isVisible()) win.hide()
      },
      destroy: () => destroyHost(entry),
      isVisible: () => {
        const win = entry.win
        return !!win && !win.isDestroyed() && win.isVisible()
      },
      window: () => {
        const win = entry.win
        return win && !win.isDestroyed() ? win : null
      }
    }
  }
  function save() {
    clearTimeout(saveTimer)
    try {
      writeFileSync(file + '.tmp', JSON.stringify(Object.fromEntries(prefs)))
      renameSync(file + '.tmp', file)
    } catch (err) { console.warn('无法保存桌面挂件偏好', err) }
  }
  function send(win: BrowserWindow | null, event: WidgetEvent) {
    if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send(WINDOW_IPC.widget, event)
  }
  function publish() {
    const windows: WidgetState[] = []
    for (const [key, pref] of prefs) {
      if (!specs.has(key)) continue
      const item = live.get(key)
      windows.push({ key, enabled: !!item, pinned: item?.win.isAlwaysOnTop() ?? pref.pinned ?? false,
        pass: item?.pass ?? pref.pass ?? 'never', failed: failed.has(key) })
    }
    send(owner(), { type: 'state', windows })
  }
  function ignore(item: Live, value: boolean) {
    if (item.ignored === value) return
    item.win.setIgnoreMouseEvents(value)
    item.ignored = value
  }
  // 全部自动穿透挂件共用一个时钟；只向光标所在窗口发探针。渲染器卡住后放行。
  function updatePoll() {
    const needed = [...live.values()].some(item => item.pass === 'auto')
    if (!needed) { clearInterval(poll); poll = undefined; return }
    poll ??= setInterval(() => {
      const cursor = screen.getCursorScreenPoint()
      for (const item of live.values()) {
        if (item.pass !== 'auto' || !item.ready || item.win.isDestroyed()) continue
        const bounds = item.win.getContentBounds(), zoom = item.win.webContents.getZoomFactor()
        const x = cursor.x - bounds.x, y = cursor.y - bounds.y
        if (x >= 0 && x < bounds.width && y >= 0 && y < bounds.height) {
          send(item.win, { type: 'cursor', x: x / zoom, y: y / zoom })
        }
        ignore(item, Date.now() - item.hit > 200)
      }
    }, 50)
  }
  function stop(key: string) {
    const item = live.get(key)
    live.delete(key)
    clearTimeout(item?.startup)
    if (item && !item.win.isDestroyed()) item.win.destroy()
    updatePoll()
  }
  function disable(key: string, error = false) {
    const pref = prefs.get(key)
    if (pref && !error) pref.enabled = false
    stop(key)
    if (error) failed.add(key); else failed.delete(key)
    save(); publish()
  }
  function open(spec: WidgetSpec, pref: Pref) {
    const { key, options: opts } = spec
    if (!parent || live.has(key)) return
    failed.delete(key)
    try {
      const area = screen.getDisplayMatching(pref.bounds ?? parent.getBounds()).workArea
      const transparent = opts?.transparent !== false
      const win = createManagedWindow({
        args: [`--fizz-widget=${encodeURIComponent(key)}`],
        bounds: fitWidget(area, spec, pref.bounds, live.size),
        transparent,
        alwaysOnTop: pref.pinned ?? opts?.alwaysOnTop === true,
        resizable: opts?.resizable !== false,
        minWidth: 64,
        minHeight: 64,
        maxWidth: 4096,
        maxHeight: 4096,
        fullscreenable: false,
        maximizable: false
      })
      pref.bounds = win.getBounds()
      const item: Live = { win, pass: pref.pass ?? opts?.clickThrough ?? 'never', ready: false, hit: 0, ignored: false }
      live.set(key, item)
      const crash = () => { if (live.get(key) === item) disable(key, true) }
      item.startup = setTimeout(crash, 20000)
      win.once('closed', () => {
        clearTimeout(item.startup)
        if (live.get(key) === item) disable(key)
      })
      win.webContents.once('render-process-gone', crash)
      win.webContents.on('did-fail-load', (_e, _code, _msg, _url, main) => { if (main) crash() })
      const remember = () => {
        if (win.isDestroyed() || live.get(key) !== item) return
        pref.bounds = win.getBounds()
        clearTimeout(saveTimer); saveTimer = setTimeout(save, 300)
      }
      win.on('move', remember); win.on('resize', remember)
      ignore(item, item.pass !== 'never')
      updatePoll()
      load(win)
    } catch (err) { console.warn('桌面挂件启动失败', err); disable(key, true) }
  }
  function refit() {
    for (const [key, item] of live) {
      const rect = item.win.getBounds()
      item.win.setBounds(fitWidget(screen.getDisplayMatching(rect).workArea, specs.get(key)!, rect))
    }
    for (const entry of hostWindows.values()) {
      const win = entry.win
      if (!win || win.isDestroyed() || !win.isVisible()) continue
      const area = screen.getDisplayMatching(win.getBounds()).workArea
      win.setBounds(hostBounds(entry.spec, area))
    }
  }
  screen.on('display-removed', refit)
  screen.on('display-metrics-changed', refit)
  function shutdown() {
    for (const key of live.keys()) stop(key)
    for (const entry of hostWindows.values()) destroyHost(entry)
    specs.clear(); failed.clear(); save()
  }
  app.on('before-quit', shutdown)
  ipcMain.handle(WINDOW_IPC.widgetInfo, event => {
    if (event.senderFrame === event.sender.mainFrame) {
      for (const { win } of live.values()) if (win.webContents === event.sender) {
        return { bounds: win.getBounds(), displays: screen.getAllDisplays().map(d => d.workArea) }
      }
    }
    throw new Error('Not a widget window')
  })
  ipcMain.on(WINDOW_IPC.widget, (event, request: WidgetRequest) => {
    if (!request || event.senderFrame !== event.sender.mainFrame) return
    if (event.sender !== owner()?.webContents) {
      // 子窗口没有创建/管理其它窗口的权限，身份只由 webContents 决定。
      for (const [key, item] of live) if (item.win.webContents === event.sender) {
        if (request.type === 'ready' && !item.ready) {
          clearTimeout(item.startup)
          item.ready = true
          send(item.win, { type: 'status', status })
          item.win.showInactive()
        }
        if (request.type === 'hit') {
          if (item.pass === 'auto') {
            item.hit = request.active === true ? Date.now() : 0
            ignore(item, !item.hit)
          }
          return
        }
        if (request.type === 'close' || request.type === 'failed') return disable(key, request.type === 'failed')
        if (request.type === 'settings') {
          // 挂件窗口没有设置页：把主窗口拉回前台，再让它切到该插件设置详情页。
          if (typeof request.pluginId !== 'string' || !request.pluginId.trim() ||
            typeof request.title !== 'string') return
          revealMain?.()
          const main = owner()
          if (main && !main.isDestroyed() && !main.webContents.isDestroyed()) {
            main.webContents.send(WINDOW_IPC.launcherExecute, {
              type: 'open-plugin-settings',
              pluginId: request.pluginId,
              title: request.title
            })
          }
          return
        }
        const spec = specs.get(key)!, pref = prefs.get(key)!
        if (request.type === 'size' || request.type === 'position') {
          const rect = item.win.getBounds()
          let area = screen.getDisplayMatching(rect).workArea
          if (request.type === 'size') {
            if (spec.options?.resizable === false || ![request.width, request.height].every(n => Number.isSafeInteger(n) && n >= 64 && n <= 4096)) return
            rect.width = request.width; rect.height = request.height
          } else {
            if (spec.options?.draggable === false || ![request.x, request.y].every(n => Number.isSafeInteger(n) && Math.abs(n) <= 1e6)) return
            rect.x = request.x; rect.y = request.y
            area = screen.getDisplayMatching(rect).workArea
          }
          item.win.setBounds(fitWidget(area, spec, rect))
        } else if (request.type === 'pin' && typeof request.pinned === 'boolean') {
          item.win.setAlwaysOnTop(pref.pinned = request.pinned)
        } else if (request.type === 'pass' && ['auto', 'always', 'never'].includes(request.pass)) {
          item.pass = pref.pass = request.pass
          ignore(item, item.pass !== 'never'); updatePoll()
        } else if (request.type === 'move' && spec.options?.draggable !== false && [request.dx, request.dy].every(Number.isFinite)) {
          const rect = item.win.getBounds(), area = screen.getDisplayMatching(rect).workArea
          item.win.setBounds(fitWidget(area, spec, { ...rect, x: rect.x + request.dx, y: rect.y + request.dy }))
        } else return
        pref.bounds = item.win.getBounds()
        clearTimeout(saveTimer); saveTimer = setTimeout(save, 300)
        if (request.type === 'pin' || request.type === 'pass') publish()
        break
      }
      return
    }
    if (request.type === 'snapshot') return publish()
    if (request.type === 'forget' && typeof request.pluginId === 'string') {
      for (const key of prefs.keys()) if (key.startsWith(`${request.pluginId}:view:`)) {
        stop(key); prefs.delete(key); failed.delete(key); specs.delete(key)
      }
      save(); publish(); return
    }
    if (request.type === 'status') {
      if (!['idle', 'working', 'approval'].includes(request.status)) return
      status = request.status
      for (const { win } of live.values()) send(win, { type: 'status', status })
      return
    }
    if (request.type === 'sync') {
      attachOwner()
      if (!Array.isArray(request.specs) || request.specs.some(s => !s || typeof s.key !== 'string' || typeof s.rev !== 'string')) return
      if (request.specs.some(s => s.key.includes('#'))) return
      const next = new Map(request.specs.map(spec => [spec.key, spec]))
      // 清单缺项也可能是停用、热更新或读取失败。只有明确卸载或删除副本才可删除偏好。
      for (const key of prefs.keys()) {
        const definition = next.get(key.split('#')[0])
        if (definition && key.includes('#')) next.set(key, { ...definition, key })
      }
      const previous = specs
      specs = next
      for (const key of previous.keys()) if (!next.has(key)) { stop(key); failed.delete(key) }
      for (const [key, spec] of next) {
        if (JSON.stringify(previous.get(key)) === JSON.stringify(spec)) continue
        stop(key)
        const pref = prefs.get(key)
        if (pref?.enabled) open(spec, pref)
      }
      publish(); return
    }
    if (request.type !== 'command') return
    const { key, action } = request, spec = specs.get(key)
    if (!spec || !parent) return
    if (action === 'add' && !key.includes('#')) {
      if ([...specs.keys()].filter(id => id.startsWith(key + '#')).length >= 7) return
      const id = `${key}#${randomUUID()}`
      const copy = { ...spec, key: id }, pref = { enabled: true }
      specs.set(id, copy); prefs.set(id, pref); open(copy, pref)
      save(); publish(); return
    }
    if (action === 'remove' && key.includes('#')) {
      stop(key); failed.delete(key); specs.delete(key); prefs.delete(key)
      save(); publish(); return
    }
    if (action === 'close') return disable(key)
    const pref = prefs.get(key) ?? { enabled: false }
    if (action === 'open') {
      pref.enabled = true; prefs.set(key, pref); open(spec, pref)
    } else {
      const item = live.get(key)
      if (!item) return
      const { win } = item, rect = win.getBounds(), display = screen.getDisplayMatching(rect)
      if (action === 'pin') win.setAlwaysOnTop(pref.pinned = !win.isAlwaysOnTop())
      if (action === 'pass') {
        item.pass = pref.pass = item.pass === 'never' ? 'auto' : item.pass === 'auto' ? 'always' : 'never'
        ignore(item, item.pass !== 'never'); updatePoll()
      }
      if (action === 'reset') win.setBounds(fitWidget(screen.getDisplayMatching(parent.getBounds()).workArea, spec))
      if (action === 'display') {
        const displays = screen.getAllDisplays()
        const area = displays[(displays.findIndex(d => d.id === display.id) + 1) % displays.length].workArea
        win.setBounds(fitWidget(area, spec, { ...rect, x: area.x + rect.x - display.workArea.x, y: area.y + rect.y - display.workArea.y }))
      }
      if ((action === 'larger' || action === 'smaller') && spec.options?.resizable !== false) {
        const k = action === 'larger' ? 1.2 : 1 / 1.2
        win.setBounds(fitWidget(display.workArea, spec, { ...rect, width: rect.width * k, height: rect.height * k }))
      }
    }
    save(); publish()
  })

  return { registerHostWindow, shutdown }
}
