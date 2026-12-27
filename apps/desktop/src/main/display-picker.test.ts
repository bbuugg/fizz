/**
 * 防回归：桌面端屏幕选择器并发打开时，旧请求必须被显式取消而不是悬空，
 * 且旧请求的失败不得取消新打开的选择器。
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  getSources: vi.fn(),
  setDisplayMediaRequestHandler: vi.fn(),
  handleIpc: vi.fn()
}))

vi.mock('electron', () => ({
  BrowserWindow: { getFocusedWindow: () => null },
  desktopCapturer: { getSources: mocks.getSources },
  ipcMain: { handle: mocks.handleIpc },
  session: { defaultSession: { setDisplayMediaRequestHandler: mocks.setDisplayMediaRequestHandler } },
  webContents: { fromFrame: () => null }
}))

import { installDisplayMediaPicker } from './display-picker'
import { DISPLAY_PICKER_IPC } from '../shared/display-picker'

interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (error: unknown) => void
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

const source = {
  id: 'screen:1',
  name: 'Screen 1',
  thumbnail: { isEmpty: () => true }
}

let currentWindow: { isDestroyed: () => boolean; webContents: unknown } | null = null
let handler: (request: Record<string, unknown>, callback: (streams: unknown) => void) => void
let respondHandler: (event: unknown, requestId: unknown, sourceId: unknown, options?: unknown) => void

beforeAll(() => {
  installDisplayMediaPicker({ getParentWindow: () => currentWindow as never })
  handler = mocks.setDisplayMediaRequestHandler.mock.calls[0]![0]
  respondHandler = mocks.handleIpc.mock.calls.find(([channel]) => channel === DISPLAY_PICKER_IPC.respond)![1]
})

beforeEach(() => {
  mocks.getSources.mockReset()
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})

function makeWindow() {
  const target = { isDestroyed: () => false, send: vi.fn() }
  const window = { isDestroyed: () => false, webContents: target }
  currentWindow = window
  return { window, target }
}

describe('桌面端屏幕选择器并发', () => {
  it('并发打开时旧请求被显式取消，迟到的来源列表不会覆盖新选择器', async () => {
    const first = deferred<typeof source[]>()
    const second = deferred<typeof source[]>()
    mocks.getSources.mockImplementationOnce(() => first.promise).mockImplementationOnce(() => second.promise)
    const { target } = makeWindow()
    const cb1 = vi.fn()
    const cb2 = vi.fn()

    handler({ videoRequested: true, audioRequested: false, frame: null }, cb1)
    handler({ videoRequested: true, audioRequested: false, frame: null }, cb2)
    // 第二个请求发起时，仍在抓来源的第一个请求立即按取消回调
    expect(cb1).toHaveBeenCalledWith(null)
    expect(cb1).toHaveBeenCalledTimes(1)

    second.resolve([source])
    await flush()
    expect(target.send).toHaveBeenCalledTimes(1)
    const requestId = (target.send.mock.calls[0]![1] as { requestId: number }).requestId

    // 旧请求迟到返回：不得再发一次选择器请求
    first.resolve([source])
    await flush()
    expect(target.send).toHaveBeenCalledTimes(1)
    expect(cb1).toHaveBeenCalledTimes(1)

    // 新选择器仍能正常回传选择结果
    respondHandler({ sender: target }, requestId, 'screen:1')
    expect(cb2).toHaveBeenCalledWith({ video: source })
  })

  it('旧请求抓取失败只回调自己，不会取消已经打开的新选择器', async () => {
    const first = deferred<typeof source[]>()
    const second = deferred<typeof source[]>()
    mocks.getSources.mockImplementationOnce(() => first.promise).mockImplementationOnce(() => second.promise)
    const { target } = makeWindow()
    const cb1 = vi.fn()
    const cb2 = vi.fn()

    handler({ videoRequested: true, audioRequested: false, frame: null }, cb1)
    handler({ videoRequested: true, audioRequested: false, frame: null }, cb2)
    second.resolve([source])
    await flush()
    const requestId = (target.send.mock.calls[0]![1] as { requestId: number }).requestId

    first.reject(new Error('capture failed'))
    await flush()
    expect(cb1).toHaveBeenCalledTimes(1)
    expect(cb2).not.toHaveBeenCalled()

    respondHandler({ sender: target }, requestId, 'screen:1')
    expect(cb2).toHaveBeenCalledWith({ video: source })
  })
})
