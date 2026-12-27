/** 纯展示契约：UI 不依赖任何模型 SDK，也不把运行时消息协议带进浏览器。 */
export interface ToolDisplay {
  type: `tool-${string}`
  state: 'input-streaming' | 'input-available' | 'approval-requested' | 'approval-responded' |
    'output-available' | 'output-error' | 'output-denied'
  input: unknown
  output: unknown
  errorText?: string
}
export interface AttachmentDisplay {
  type: 'file'
  url: string
  mediaType: string
  filename?: string
}
export type ChatDisplayStatus = 'submitted' | 'streaming' | 'ready' | 'error'
export type MessageDisplayRole = 'system' | 'user' | 'assistant'
