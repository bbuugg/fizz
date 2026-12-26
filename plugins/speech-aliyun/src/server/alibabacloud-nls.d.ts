declare module 'alibabacloud-nls' {
  export interface SpeechTranscriptionConfig {
    url: string
    appkey: string
    token: string
  }

  export class SpeechTranscription {
    constructor(config: SpeechTranscriptionConfig)
    defaultStartParams(): Record<string, unknown>
    on(event: string, handler: (message: string) => void): void
    start(
      param: Record<string, unknown>,
      enablePing?: boolean,
      pingInterval?: number
    ): Promise<string>
    close(param?: Record<string, unknown>): Promise<string>
    shutdown(): void
    sendAudio(data: Buffer): boolean
  }
}
