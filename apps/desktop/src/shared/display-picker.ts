/**
 * 桌面版「共享屏幕」来源选择器的 IPC 契约（main / preload / renderer 共用）。
 *
 * 主进程 `getDisplayMedia` 处理器抓取屏幕 / 窗口来源后，把列表发给发起请求的渲染端；
 * 渲染端用应用自己的 Dialog 组件弹出选择器，并把选中的来源（或 null = 取消）回传。
 * 选择器因此吃应用同一套主题、字号、圆角与交互语言，不再另起一个 data URL 窗口。
 */
export const DISPLAY_PICKER_IPC = {
  /** main → renderer：展示来源选择 */
  request: 'agent-display-picker:request',
  /** renderer → main：回传选择（sourceId 为 null 表示取消） */
  respond: 'agent-display-picker:respond'
} as const

export interface DisplayPickerSourceInfo {
  id: string
  name: string
  kind: 'screen' | 'window'
  /** 缩略图 data URL；抓不到时为空串 */
  thumbnail: string
}

export interface DisplayPickerRequestMessage {
  requestId: number
  sources: DisplayPickerSourceInfo[]
  /** 是否允许在共享画面时同时共享系统声音（Windows + 页面请求了 audio） */
  canShareSystemAudio: boolean
}

export interface DisplayPickerRespondOptions {
  /** 共享系统声音（缺省 true）；仅 `canShareSystemAudio` 为真时生效 */
  systemAudio?: boolean
  /** 本地静音（防回声）：用 `loopbackWithMute` 捕获，避免外放回声 */
  muteLocalAudio?: boolean
}

export interface DisplayPickerBridge {
  /** 订阅主进程发来的选择请求；返回退订函数 */
  onRequest(cb: (request: DisplayPickerRequestMessage) => void): () => void
  /** 回传选择结果：传 sourceId 确认共享，传 null = 取消 */
  respond(
    requestId: number,
    sourceId: string | null,
    options?: DisplayPickerRespondOptions
  ): Promise<void>
}
