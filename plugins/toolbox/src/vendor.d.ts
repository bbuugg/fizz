/** 未提供声明的浏览器端依赖；调用方保留输入校验。 */
declare module 'gif.js' {
  export default class GIF {
    constructor(options: Record<string, unknown>)
    activeWorkers: Worker[]
    freeWorkers: Worker[]
    emit(event: string, ...args: unknown[]): boolean
    addFrame(frame: CanvasRenderingContext2D | HTMLCanvasElement | HTMLImageElement, options?: Record<string, unknown>): void
    on(event: 'finished', callback: (blob: Blob) => void): void
    on(event: 'progress', callback: (progress: number) => void): void
    on(event: 'abort', callback: () => void): void
    on(event: 'error', callback: (error: Error) => void): void
    render(): void
    abort(): void
  }
}
declare module '@fizz/agent-kit/features/files/MonacoEditor' {
  import type { ComponentType, ReactNode } from 'react'
  const MonacoEditor: ComponentType<{
    value?: string; onChange?: (value: string) => void; language?: string; readOnly?: boolean;
    showLanguageSelector?: boolean; onLanguageChange?: (value: string) => void;
    toolbar?: ReactNode; actions?: ReactNode; showLineNumbersToggle?: boolean; showWordWrapToggle?: boolean;
    showCopyButton?: boolean; showDownloadButton?: boolean; onDownload?: () => void; showHeader?: boolean;
  }>
  export default MonacoEditor
}

declare module 'imagetracerjs' { const ImageTracer: any; export default ImageTracer }
