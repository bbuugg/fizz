/** 防回归：清单暂缺不能清布局，副本互不控制；全程模拟 Electron 和偏好文件。 */
import { EventEmitter } from 'node:events'
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { fitWidget, registerDesktopWidgets } from './desktop-widgets'
import { WINDOW_IPC } from '../shared/window'

const mocks = vi.hoisted(() => ({ on: vi.fn(), handle: vi.fn(), write: vi.fn(), read: vi.fn() }))
vi.mock('node:fs', () => ({ readFileSync: mocks.read, writeFileSync: mocks.write, renameSync: vi.fn() }))
vi.mock('electron', () => ({
  get BrowserWindow() { return FakeWindow }, ipcMain: mocks, app: { on: vi.fn(), getPath: () => '/fake' },
  screen: { on: vi.fn(), getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 800, height: 600 } }) }
}))
class FakeWindow extends EventEmitter {
  webContents = Object.assign(new EventEmitter(), { mainFrame: {}, send: vi.fn(), setWindowOpenHandler: vi.fn(), isDestroyed: () => false })
  isDestroyed = () => false
  isAlwaysOnTop = () => false
  getBounds = () => ({ x: 40, y: 60, width: 220, height: 150 })
  setBounds = vi.fn()
  setAlwaysOnTop = vi.fn()
  setIgnoreMouseEvents = vi.fn()
  destroy = vi.fn(() => this.emit('closed'))
  showInactive = vi.fn()
}
const key = 'time:view:face'
const owner = new FakeWindow()
const windows: FakeWindow[] = []
const revealMain = vi.fn()
function send(request: unknown, win = owner) {
  mocks.on.mock.calls.find(([channel]) => channel === WINDOW_IPC.widget)![1](
    { sender: win.webContents, senderFrame: win.webContents.mainFrame }, request)
}
function sync(rev = '1') { send({ type: 'sync', specs: rev ? [{ key, rev }] : [] }) }
beforeEach(() => {
  vi.useFakeTimers(); vi.clearAllMocks(); windows.length = 0
  owner.removeAllListeners(); owner.webContents.removeAllListeners()
  registerDesktopWidgets(() => owner as unknown as Electron.BrowserWindow, () => ({}), w => windows.push(w as unknown as FakeWindow), revealMain)
  sync(); send({ type: 'command', key, action: 'open' })
})
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers() })
it('暂停后恢复；重复同步不重建，升级才重建；明确卸载才删除', () => {
  windows[0].emit('move'); sync(''); sync(); sync()
  expect(windows).toHaveLength(2)
  sync('2'); expect(windows).toHaveLength(3)
  send({ type: 'forget', pluginId: 'time' }); sync()
  expect(windows[2].destroy).toHaveBeenCalledOnce()
  expect(windows).toHaveLength(3)
})
it('子窗口无法增开或关闭别的窗口，副本独立恢复', () => {
  const add = { type: 'command', key, action: 'add' }
  send(add, windows[0]); expect(windows).toHaveLength(1)
  send(add); expect(windows).toHaveLength(2)
  send({ type: 'close', key }, windows[1]); expect(windows[0].destroy).not.toHaveBeenCalled()
  sync(''); sync(); expect(windows).toHaveLength(3)
})
it('超时回收，显式重试后 ready 不会被旧超时关闭', () => {
  vi.advanceTimersByTime(21000); expect(windows[0].destroy).toHaveBeenCalledOnce()
  send({ type: 'command', key, action: 'open' }); send({ type: 'ready' }, windows[1])
  vi.advanceTimersByTime(21000); expect(windows[1].destroy).not.toHaveBeenCalled()
})
it('重启时从磁盘恢复两份窗口，删除副本不改变默认窗口', () => {
  send({ type: 'command', key, action: 'add' })
  const saved = mocks.write.mock.lastCall![1]
  const copy = Object.keys(JSON.parse(saved)).find(k => k.includes('#'))!
  owner.emit('closed')
  mocks.on.mockClear(); mocks.read.mockReturnValueOnce(saved); windows.length = 0
  registerDesktopWidgets(() => owner as unknown as Electron.BrowserWindow, () => ({}), w => windows.push(w as unknown as FakeWindow))
  sync(); expect(windows).toHaveLength(2)
  send({ type: 'command', key: copy, action: 'remove' })
  expect(windows[0].destroy).not.toHaveBeenCalled()
  expect(windows[1].destroy).toHaveBeenCalledOnce()
  expect(Object.keys(JSON.parse(mocks.write.mock.lastCall![1]))).toEqual([key])
})
it('只操作发送方，拒绝坏坐标和非法穿透模式，避免越界', () => {
  send({ type: 'command', key, action: 'add' })
  const child = windows[1]
  send({ type: 'position', x: NaN, y: 0 }, child)
  send({ type: 'size', width: 5000, height: 100 }, child)
  send({ type: 'pass', pass: 'bad' }, child)
  expect(child.setIgnoreMouseEvents).not.toHaveBeenCalled()
  expect(child.setBounds).not.toHaveBeenCalled()
  send({ type: 'position', key, x: 9999, y: -9 }, child)
  expect(child.setBounds).toHaveBeenCalledWith({ x: 580, y: 0, width: 220, height: 150 })
  expect(windows[0].setBounds).not.toHaveBeenCalled()
  send({ type: 'pin', pinned: true }, child)
  expect(child.setAlwaysOnTop).toHaveBeenCalledWith(true)
  send({ type: 'pass', pass: 'auto' }, child)
  send({ type: 'hit', active: true }, child)
  expect(child.setIgnoreMouseEvents.mock.calls).toEqual([[true], [false]])
})
it('崩溃后相同清单不重复拉起，升级重试；主窗口退出时全部回收', () => {
  windows[0].webContents.emit('render-process-gone'); sync()
  expect(windows).toHaveLength(1)
  sync('2'); expect(windows).toHaveLength(2)
  owner.emit('closed'); expect(windows[1].destroy).toHaveBeenCalledOnce()
})
it('负原点和超大窗口限制在显示器工作区', () => {
  const area = { x: -800, y: -60, width: 800, height: 580 }
  expect(fitWidget(area, { key, rev: '' }, { x: 22, y: 22, width: 900, height: 800 })).toEqual(area)
})
it('挂件请求设置时拉回主窗口并转发插件设置命令，非法参数忽略', () => {
  send({ type: 'command', key, action: 'add' })
  const child = windows[1]
  revealMain.mockClear(); owner.webContents.send.mockClear()
  send({ type: 'settings', pluginId: 'time', title: '时间挂件' }, child)
  expect(revealMain).toHaveBeenCalledOnce()
  expect(owner.webContents.send).toHaveBeenCalledWith(WINDOW_IPC.launcherExecute, {
    type: 'open-plugin-settings', pluginId: 'time', title: '时间挂件'
  })
  revealMain.mockClear(); owner.webContents.send.mockClear()
  send({ type: 'settings', pluginId: '  ', title: 'x' }, child)
  send({ type: 'settings', pluginId: 'time' }, child)
  expect(revealMain).not.toHaveBeenCalled()
  expect(owner.webContents.send).not.toHaveBeenCalled()
})
