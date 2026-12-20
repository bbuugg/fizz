/**
 * 接口请求插件的共享类型（服务端半与前端半都用）。
 *
 * 纯类型文件，不依赖任何包 —— 插件服务端半由 jiti 直接执行、前端半由 Vite 打包，
 * 两边都不该为了一份类型去引宿主的 @fizz/contracts。
 */

export type ApiBodyType = 'none' | 'raw' | 'x-www-form-urlencoded' | 'form-data'

export type ApiProtocol = 'http' | 'ws'

export interface ApiHeaderPair {
  key: string
  value: string
  enabled?: boolean
}

export interface ApiFormField {
  key: string
  value: string
  /** 文件字段：`dataBase64` 是本次发送携带的内容（不落盘） */
  isFile?: boolean
  fileName?: string
  dataBase64?: string
  enabled?: boolean
}

export interface ApiGroup {
  id: string
  name: string
  parentId?: string
  createdAt: number
  updatedAt: number
}

export interface ApiRequestEntry {
  id: string
  name: string
  method: string
  url: string
  headers: ApiHeaderPair[]
  body: string
  bodyType?: ApiBodyType
  bodyUrlencoded?: ApiHeaderPair[]
  bodyFormFields?: ApiFormField[]
  protocol?: ApiProtocol
  subprotocols?: string[]
  rejectUnauthorized?: boolean
  groupId?: string
  createdAt: number
  updatedAt: number
}

export interface ApiHistoryEntry {
  id: string
  method: string
  url: string
  headers: ApiHeaderPair[]
  body: string
  bodyType?: ApiBodyType
  bodyUrlencoded?: ApiHeaderPair[]
  bodyFormFields?: ApiFormField[]
  status: number
  statusText: string
  timeMs: number
  at: number
}

export interface ApiHttpRequest {
  method: string
  url: string
  headers?: Record<string, string>
  body?: string
  bodyType?: ApiBodyType
  urlencoded?: ApiHeaderPair[]
  formFields?: ApiFormField[]
  timeoutMs?: number
  rejectUnauthorized?: boolean
}

export interface ApiHttpResponse {
  ok: boolean
  status: number
  statusText: string
  headers: Record<string, string>
  body: string
  timeMs: number
  error?: string
}

export interface ApiData {
  groups: ApiGroup[]
  requests: ApiRequestEntry[]
  history: ApiHistoryEntry[]
}

/** WebSocket 调试中继协议（前端半 → 插件 WS 端点） */
export type WsRelayClientMessage =
  | {
      type: 'connect'
      options: {
        url: string
        headers?: Record<string, string>
        protocols?: string[]
        rejectUnauthorized?: boolean
      }
    }
  | { type: 'send'; data: string; encoding: 'text' | 'base64' }
  | { type: 'close'; code?: number; reason?: string }

/** 插件 WS 端点 → 前端半的调试事件 */
export type WsEvent =
  | { connId: string; type: 'open'; protocol: string; warning?: string }
  | {
      connId: string
      type: 'message'
      data: string
      encoding: 'text' | 'base64'
      bytes: number
      at: number
    }
  | { connId: string; type: 'close'; code: number; reason: string; at: number }
  | { connId: string; type: 'error'; message: string }
