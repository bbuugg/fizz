/**
 * 共享文件浏览器的类型与数据源契约。
 *
 * 「一份面板 + 多种数据后端」照抄 `features/files/files-source.ts` 的成熟先例：
 * 面板只认 `BrowserSource`，本地文件管理器与 SFTP 各实现一份，能力用**可选方法是否存在**
 * 判定（没实现 = 不渲染入口），不另起一张能力布尔矩阵。
 *
 * ⚠️ 这里**不出现** `FmEntry` / `SftpEntry`：两种后端的字段差（`hidden` / `isLink`）
 * 在各自的 adapter 里归一化成 `BrowserEntry`，共享层只认这一种形状。
 */

/** 共享浏览器的一条目录项（本地 / 远端同形） */
import type { FmExtractOptions } from '@fizz/workspace/archive'
import type { LocalLinkMetadata } from '@fizz/workspace/message-types'

export interface BrowserEntry extends LocalLinkMetadata {
  name: string
  /** 绝对路径（远端是 POSIX 绝对路径） */
  path: string
  isDir: boolean
  size: number
  mtime: number
  /** 以 `.` 开头；缺省时共享层按 `name` 自行推断 */
  hidden?: boolean
  /** 符号链接 / Windows 目录联接（属性弹窗用） */
  isLink?: boolean
  linkInfo?: import('@fizz/workspace/message-types').FileLinkInfo
  /** POSIX 权限位（lstat 的 st_mode）；没有就不画权限列 */
  mode?: number
  /** 属主 / 属组（数字；远端才有） */
  uid?: number
  gid?: number
}

/** 一次列目录的结果 */
export interface BrowserListing {
  /** 归一化后的目录路径（回填面包屑） */
  path: string
  entries: BrowserEntry[]
  /** 条目过多被服务端截断（界面要明说） */
  truncated?: boolean
}

/** 盘符 / 常用位置 */
export interface BrowserPlace {
  id: string
  label: string
  path: string
}

export interface BrowserRoots {
  home: string
  drives: BrowserPlace[]
  places: BrowserPlace[]
}

export type BrowserView = 'grid' | 'list'

/** 删除的两种语义：进回收站 / 直接删掉 */
export type BrowserRemoveMode = 'trash' | 'permanent'

/** 批量动作的进度（「正在复制 3 / 12」） */
export interface OpProgress {
  label: string
  done: number
  total: number
}

/** 预览只读能力；URL 由弹窗释放，不提供的方法不得回落到本机文件 API。 */
export interface BrowserPreviewSource {
  read(path: string, signal: AbortSignal): Promise<{ content: string; encoding: 'utf8' | 'base64'; truncated: boolean }>
  mediaUrl(path: string, signal: AbortSignal, size?: number): Promise<string>
  download(entry: BrowserEntry): Promise<void>
  archive?(path: string): Promise<Pick<import('@fizz/workspace').FmArchiveResult, 'entries' | 'truncated'>>
}

/** 可整批托管给数据源的耗时动作；远端未提供时保留原有逐项执行。 */
export type BrowserBackgroundOperation =
  | { op: 'copy' | 'move'; paths: string[]; to: string }
  | { op: 'trash' | 'delete'; paths: string[] }
  | { op: 'batchRename'; paths: string[]; base: string }

/**
 * 文件浏览器的数据源。
 *
 * 能力约定（与 FilesSource 一致）：
 * - 没实现 `roots` = 没有盘符/常用位置下拉；
 * - 没实现 `createFile` = 不显示「新建文件」；
 * - 没实现 `compress` / `extract` / `downloadUrl` = 不显示对应菜单项；
 * - `canTrash` = 删除默认进回收站，否则只有「永久删除」。
 */
export interface BrowserSource {
  inspectLink?: import('./file-link').InspectLink
  /** 身份：变化时才重新初始化（本地是 `local`，SFTP 是 `sftp:<hostId>`） */
  key: string
  /** 打开面板时进入的目录（本地是 home；SFTP 是 realpath 兜底） */
  startPath(): Promise<string>
  list(dir: string): Promise<BrowserListing>
  /** 在目录下拼一项（本地保留 `\` / `/` 风格，远端固定 `/`） */
  join(dir: string, name: string): string
  /** 主目录（没有 roots 时给工具栏那颗房子按钮用） */
  home?(): Promise<string>
  roots?(): Promise<BrowserRoots>
  /** 提交即返回；最终状态、日志及取消由全局后台任务负责。 */
  enqueueOperation?(operation: BrowserBackgroundOperation): Promise<void>
  mkdir?(parent: string, name: string): Promise<void>
  createFile?(parent: string, name: string): Promise<void>
  rename?(path: string, name: string): Promise<void>
  /** 批量重命名（本地走服务端一次完成；SFTP 不提供） */
  batchRename?(paths: string[], base: string): Promise<void>
  remove?(path: string, mode: BrowserRemoveMode): Promise<void>
  copy?(path: string, destDir: string): Promise<void>
  move?(path: string, destDir: string): Promise<void>
  download?(entries: BrowserEntry[]): Promise<void>
  preview?: BrowserPreviewSource
  /** 上传进度由各适配器写入全局传输清单。 */
  upload?(files: File[], dir: string): Promise<void>
  /** 媒体直链（缩略图）；远端没有 */
  mediaUrl?(path: string): Promise<string>
  downloadUrl?(dir: string, url: string, name?: string): Promise<boolean>
  compress?(paths: string[], to: string): Promise<boolean>
  extract?(archive: string, to: string, options?: FmExtractOptions): Promise<boolean>
  /** 删除默认进回收站 */
  canTrash?: boolean
}
