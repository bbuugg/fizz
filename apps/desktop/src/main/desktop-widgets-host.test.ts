/**
 * 宿主内置窗口（悬浮命令面板等）走桌面窗口管理器统一生命周期的回归测试：
 * 创建参数 / preload 参数、显示定位、失焦隐藏、系统关闭拦截、崩溃回收后重建、
 * 管理器 shutdown 清理，全部由同一套管理器负责，不再由 launcher 自建 BrowserWindow。
 */
import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { registerDesktopWidgets } from './desktop-widgets'

const screenMock = vi.hoisted(() => ({
  on: vi.fn(),
  getCursorScreenPoint: () => ({ x: 400, y: 300 }),
  getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1280, height: 800 } }),
  getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 1280, height: 800 } })
}))

vi.mock('node:fs', () => ({
  readFileSync: vi.fn(() => {
    throw new Error('no prefs')
  }),
  writeFileSync: vi.fn(),
  renameSync: vi.fn()
}))
vi.mock('electron', () => ({
  get BrowserWindow() {
    return FakeWindow
  },
  ipcMain: { on: vi.fn(), handle: vi.fn() },
  app: { on: vi.fn(), getPath: () => '/fake' },
  screen: screenMock
}))

class FakeWindow extends EventEmitter {
  static instances: FakeWindow[] = []
  options: Record<string, unknown>
  bounds: { x: number; y: number; width: number; height: number }
  destroyed = false
  visible = false
  focused = false
  webContents = Object.assign(new EventEmitter(), {
    mainFrame: {},
    send: vi.fn(),
    setWindowOpenHandler: vi.fn(),
    isDestroyed: () => this.destroyed
  })
  constructor(options: Record<string, unknown> = {}) {
    super()
    this.options = options
    this.bounds = {
      x: Number(options.x ?? 0),
      y: Number(options.y ?? 0),
      width: Number(options.width ?? 0),
      height: Number(options.height ?? 0)
    }
    FakeWindow.instances.push(this)
  }
  isDestroyed = (): boolean => this.destroyed
  setBounds(b: { x: number; y: number; width: number; height: number }): void {
    this.bounds = b
  }
  getBounds(): { x: number; y: number; width: number; height: number } {
    return this.bounds
  }
  show(): void {
    this.visible = true
  }
  hide(): void {
    this.visible = false
  }
  focus(): void {
    this.focused = true
  }
  moveTop(): void {}
  isVisible(): boolean {
    return this.visible
  }
  isMinimized(): boolean {
    return false
  }
  restore(): void {}
  destroy(): void {
    if (this.destroyed) return
    this.destroyed = true
    this.emit('closed')
  }
}

describe('桌面窗口管理器 · 宿主内置窗口', () => {
  it('统一管理创建/定位/失焦隐藏/关闭拦截/崩溃重建/退出清理', () => {
    const owner = new FakeWindow()
    FakeWindow.instances.length = 0
    const load = vi.fn()
    const manager = registerDesktopWidgets(
      () => owner as unknown as Electron.BrowserWindow,
      () => ({}),
      load
    )
    const onShown = vi.fn()
    const onFailed = vi.fn()
    let allowClose = false
    const handle = manager.registerHostWindow({
      key: 'host:launcher',
      args: ['--fizz-launcher'],
      width: 560,
      height: 600,
      transparent: true,
      alwaysOnTop: true,
      resizable: false,
      hideOnBlur: true,
      place: (area) => ({ x: area.x + 360, y: area.y + 128, width: 560, height: 600 }),
      allowSystemClose: () => allowClose,
      onShown,
      onFailed
    })

    // ensure 只创建不显示；参数与 preload 附加参数由管理器统一传入
    expect(handle.ensure()).toBe(true)
    expect(FakeWindow.instances).toHaveLength(1)
    const win = FakeWindow.instances[0]!
    expect(win.options).toMatchObject({
      width: 560,
      height: 600,
      frame: false,
      skipTaskbar: true,
      transparent: true,
      alwaysOnTop: true,
      resizable: false
    })
    expect((win.options.webPreferences as { additionalArguments: string[] }).additionalArguments).toEqual([
      '--fizz-launcher'
    ])
    expect(load).toHaveBeenCalledWith(win)
    expect(win.visible).toBe(false)

    // 显示：按 place 定位、置前、通知渲染端
    const setBounds = vi.spyOn(win, 'setBounds')
    expect(handle.show()).toBe(true)
    expect(setBounds).toHaveBeenCalledWith({ x: 360, y: 128, width: 560, height: 600 })
    expect(win.visible).toBe(true)
    expect(win.focused).toBe(true)
    expect(onShown).toHaveBeenCalledWith(win)

    // 失焦自动隐藏
    win.emit('blur')
    expect(win.visible).toBe(false)

    // 系统关闭：非退出时拦截并隐藏；退出时放行
    const blocked = { prevented: false, preventDefault() { this.prevented = true } }
    win.emit('close', blocked)
    expect(blocked.prevented).toBe(true)
    expect(win.visible).toBe(false)
    allowClose = true
    const allowed = { prevented: false, preventDefault() { this.prevented = true } }
    win.emit('close', allowed)
    expect(allowed.prevented).toBe(false)

    // 渲染进程崩溃：管理器销毁窗口并回调；下次 show 重新创建
    win.webContents.emit('render-process-gone')
    expect(onFailed).toHaveBeenCalledWith('渲染进程崩溃')
    expect(win.destroyed).toBe(true)
    expect(handle.show()).toBe(true)
    expect(FakeWindow.instances).toHaveLength(2)

    // 管理器 shutdown 一并回收宿主窗口
    manager.shutdown()
    expect(FakeWindow.instances[1]!.destroyed).toBe(true)
    expect(handle.isVisible()).toBe(false)
  })
})
