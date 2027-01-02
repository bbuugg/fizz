/** 数据导入 / 导出（主机 / 脚本 / 模型配置）类型。 */

// ---------- 数据导入 / 导出（左下角菜单：主机 / 脚本）----------
//
// 照搬 dogi 的 `TransferPayload`（`src/shared/types.ts`）：**一套外壳、两类数据共用**，
// 靠 `kind` 区分，分组与条目分开存。格式与 dogi 逐字段一致，所以
// **dogi 导出的 `hosts.json` 能直接导进来**，反向也能被 dogi 读回去。

/**
 * 可导入 / 导出的数据类型（一种类型 = 一个 JSON 文件 / zip 里的一个条目）。
 *
 * `hosts` 这个 kind 名与 dogi **保持一致**，否则 dogi 导出的文件会被判成
 * 「内容类型与文件名不符」而拒收。「脚本 / 模型配置」是 fizz 自己的扩展。
 */
export type TransferKind = 'hosts' | 'scripts' | 'models'

/** 导出的文件形态：`zip` = 一个压缩包（可含多类）；`json` = 单类一份纯 JSON */
export type TransferFormat = 'zip' | 'json'

/**
 * 单个 JSON 文件的结构（zip 里的一个条目，或 `format: 'json'` 时的整个文件）。
 *
 * `groups` / `items` 刻意是 `unknown[]`：各类数据的条目形状各不相同，这里只做
 * 「是不是数组」这一层校验，具体字段由 `@fizz/workspace` 的 transfer 模块逐类收敛。
 */
export interface TransferPayload {
  /** 数据格式版本（不兼容时拒绝导入） */
  version: 1
  kind: TransferKind
  exportedAt: number
  /** 分组（主机无分组 / 脚本分组） */
  groups: unknown[]
  /** 条目：主机配置 / 脚本 */
  items: unknown[]
}

/** 解析出的一个「可导入项」：对应 zip 里的一个文件（或单文件 JSON 的那一份） */
export interface TransferEntry {
  kind: TransferKind
  /** zip 内的文件名，如 `hosts.json`；单文件 JSON 时是用户选的文件名 */
  file: string
  /** 条目数（不含分组） */
  itemCount: number
  /** 分组数 */
  groupCount: number
}

/** 导出结果：文件内容以 **base64** 回传（desktop 的 IPC 桥 body 只支持字符串，见 `ApiSendInput`） */
export interface TransferExportResult {
  /** 建议的文件名（含扩展名） */
  fileName: string
  /** 该文件的 MIME（`application/zip` / `application/json`） */
  mime: string
  /** 文件内容，base64（不含 `data:` 前缀） */
  dataBase64: string
  /** 各类型实际导出的条目数（分组不计入） */
  counts: Partial<Record<TransferKind, number>>
}

/** 解析导入包的结果：先给摘要让用户挑，再调 apply 真正写库 */
export interface TransferInspectResult {
  /** 识别出的容器形态 */
  format: 'zip' | 'json'
  /** 包里有哪些可导入项 */
  entries: TransferEntry[]
}

/** 执行导入的结果：按类型分别报「新增 / 覆盖更新 / 跳过」的条数（分组不计入） */
export interface TransferImportResult {
  /** 各类型新增的条目数 */
  added: Partial<Record<TransferKind, number>>
  /** 各类型覆盖更新（id 已存在）的条目数 */
  updated: Partial<Record<TransferKind, number>>
  /** 各类型因结构不合法而跳过的条目数（不中断整批） */
  skipped: Partial<Record<TransferKind, number>>
}
