/**
 * 桌面版屏幕共享：注册 `setDisplayMediaRequestHandler` 并把来源列表交给主窗口渲染端选择。
 *
 * ⚠️ 不注册这个 handler 时，Electron 渲染进程里的 `navigator.mediaDevices.getDisplayMedia()`
 * 会直接以 `NotSupportedError: Not supported` 拒绝 —— 视频会议插件「共享屏幕」按钮报的
 * 「屏幕共享开启失败：Not supported」就是这个原因（浏览器版没有这层壳，所以正常）。
 *
 * 选择器复用主窗口里的 React 组件（`renderer/DisplayPickerHost.tsx`，同一套 Fizz Dialog /
 * 主题 / 文案），主进程只负责：抓 `desktopCapturer` 来源 → 发给发起请求的 webContents
 * → 等渲染端回传选中的 `DesktopCapturerSource` / null（取消）。
 */
import {
  BrowserWindow,
  desktopCapturer,
  ipcMain,
  session,
  webContents,
  type DesktopCapturerSource,
  type WebContents
} from 'electron'
import {
  DISPLAY_PICKER_IPC,
  type DisplayPickerRespondOptions,
  type DisplayPickerSourceInfo
} from '../shared/display-picker'

type DisplayCallback = (
  streams: {
    video: DesktopCapturerSource
    audio?: 'loopback' | 'loopbackWithMute'
  } | null
) => void

interface PendingPick {
  requestId: number
  callback: DisplayCallback
  sources: DesktopCapturerSource[]
  target: WebContents
  canShareSystemAudio: boolean
}

/** 仍在 `getSources()` 阶段、尚未写入 `pending` 的请求 */
interface OpeningPick {
  requestId: number
  respond: DisplayCallback
}

interface PickerOptions {
  getParentWindow?: () => BrowserWindow | null
}

const THUMBNAIL_SIZE = { width: 320, height: 180 }
let pending: PendingPick | null = null
let opening: OpeningPick | null = null
let requestSeq = 0
let ipcRegistered = false

/** 同一个请求的 callback 只回调一次，避免被取代与异步失败各调一遍 */
function onceCallback(callback: DisplayCallback): DisplayCallback {
  let called = false
  return (streams) => {
    if (called) return
    called = true
    try {
      callback(streams)
    } catch {
      // 请求方 frame 已销毁
    }
  }
}

function sourceKind(source: DesktopCapturerSource): 'screen' | 'window' {
  return source.id.startsWith('window:') ? 'window' : 'screen'
}

function toSourceInfo(source: DesktopCapturerSource): DisplayPickerSourceInfo {
  let thumbnail = ''
  try {
    thumbnail = source.thumbnail.isEmpty() ? '' : source.thumbnail.toDataURL()
  } catch {
    thumbnail = ''
  }
  return {
    id: source.id,
    name: source.name || sourceKind(source),
    kind: sourceKind(source),
    thumbnail
  }
}

/** 结束当前待选（sourceId 为空 = 取消），只回一次 callback */
function finishPick(sourceId: string | null, options?: DisplayPickerRespondOptions): void {
  const current = pending
  if (!current) return
  pending = null
  const chosen = sourceId ? current.sources.find((s) => s.id === sourceId) ?? null : null
  let audio: 'loopback' | 'loopbackWithMute' | undefined
  if (chosen && current.canShareSystemAudio && options?.systemAudio !== false) {
    // Windows loopback：默认保留本地播放；勾选“静音本地播放”时用 loopbackWithMute 防回声
    audio = options?.muteLocalAudio ? 'loopbackWithMute' : 'loopback'
  }
  try {
    current.callback(chosen ? { video: chosen, ...(audio ? { audio } : {}) } : null)
  } catch {
    // 请求方 frame 已销毁
  }
}

function registerPickerIpc(): void {
  if (ipcRegistered) return
  ipcRegistered = true
  ipcMain.handle(
    DISPLAY_PICKER_IPC.respond,
    (event, requestId: unknown, sourceId: unknown, options: unknown) => {
      const current = pending
      if (!current || event.sender !== current.target) return
      if (typeof requestId !== 'number' || requestId !== current.requestId) return
      const opts =
        options && typeof options === 'object' && !Array.isArray(options)
          ? (options as DisplayPickerRespondOptions)
          : undefined
      finishPick(typeof sourceId === 'string' && sourceId ? sourceId : null, opts)
    }
  )
}

function pickerTarget(frame: Electron.WebFrameMain | null, opts: PickerOptions): WebContents | null {
  if (frame) {
    try {
      const fromFrame = webContents.fromFrame(frame)
      if (fromFrame && !fromFrame.isDestroyed()) return fromFrame
    } catch {
      // frame 已销毁
    }
  }
  const parent = opts.getParentWindow?.() ?? BrowserWindow.getFocusedWindow()
  if (parent && !parent.isDestroyed()) return parent.webContents
  return null
}

async function openPicker(
  callback: DisplayCallback,
  target: WebContents,
  canShareSystemAudio: boolean,
  opts: PickerOptions
): Promise<void> {
  const requestId = ++requestSeq
  const respond = onceCallback(callback)
  // 同一时刻只保留一个选择器：已打开的和仍在抓来源的旧请求都按取消处理
  if (pending) finishPick(null)
  if (opening) {
    const previous = opening
    opening = null
    previous.respond(null)
  }
  const current: OpeningPick = { requestId, respond }
  opening = current
  try {
    const sources = await desktopCapturer.getSources({
      types: ['screen', 'window'],
      thumbnailSize: THUMBNAIL_SIZE,
      fetchWindowIcons: false
    })
    // 已被更新的请求取代（取消已回调）：不能再写 pending 或发请求
    if (opening !== current) return
    opening = null
    if (!sources.length || target.isDestroyed()) {
      respond(null)
      return
    }
    pending = { requestId, callback: respond, sources, target, canShareSystemAudio }
    target.send(DISPLAY_PICKER_IPC.request, {
      requestId,
      sources: sources.map(toSourceInfo),
      canShareSystemAudio
    })
  } catch (err) {
    if (opening === current) opening = null
    // 只清理属于本请求的 pending；并发失败不得取消新打开的选择器
    if (pending?.requestId === requestId) finishPick(null)
    else respond(null)
    console.warn('[display-picker] 打开屏幕/窗口选择器失败：', err)
  }
}

/** 给默认 session 装上 getDisplayMedia 处理器（app ready 后调用一次） */
export function installDisplayMediaPicker(opts: PickerOptions): void {
  registerPickerIpc()
  session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
    if (!request.videoRequested) {
      callback(null)
      return
    }
    let settled = false
    const respond: DisplayCallback = (streams) => {
      if (settled) return
      settled = true
      try {
        callback(streams)
      } catch {
        // 请求方 frame 已销毁
      }
    }
    const target = pickerTarget(request.frame, opts)
    if (!target) {
      respond(null)
      return
    }
    // Electron 系统音频 loopback 目前仅 Windows 支持
    const canShareSystemAudio = request.audioRequested && process.platform === 'win32'
    void openPicker(respond, target, canShareSystemAudio, opts)
  })
}
