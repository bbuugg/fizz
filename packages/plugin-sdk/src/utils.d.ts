type ClassValue = string | number | boolean | null | undefined | Record<string, unknown> | ClassValue[]
export declare function cn(...values: ClassValue[]): string
/** 复用宿主的外链分发：桌面打开系统浏览器，web 使用浏览器兜底。 */
export declare function openExternal(url: string): Promise<{ ok: boolean; error?: string }>
/** 通过宿主公共下载实现保存 Blob，保留文件名并延后释放对象 URL。 */
export declare function triggerBlobDownload(blob: Blob, fileName: string): void
