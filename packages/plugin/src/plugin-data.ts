/** 插件详情「清除数据」的选择项；不包括插件代码、启停记录或浏览器端的自定义存储。 */
export const PLUGIN_DATA_CATEGORIES = ['settings', 'secrets', 'storage'] as const
export type PluginDataCategory = typeof PLUGIN_DATA_CATEGORIES[number]
export interface ClearPluginDataInput {
  pluginId: string
  taskId: string
  categories: PluginDataCategory[]
}
export function parsePluginDataCategories(value: unknown): PluginDataCategory[] {
  if (!Array.isArray(value) || !value.length || value.length > PLUGIN_DATA_CATEGORIES.length ||
    value.some(item => !PLUGIN_DATA_CATEGORIES.includes(item as PluginDataCategory)) || new Set(value).size !== value.length) {
    throw new Error('请选择有效且不重复的数据清理类别')
  }
  return [...value] as PluginDataCategory[]
}

// ---------------------------------------------------------------------------
// 插件数据导入 / 导出（插件设置页内的数据结构）
// ---------------------------------------------------------------------------

const PLUGIN_DATA_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
const PLUGIN_DATA_DIRECTIONS = ['both', 'export', 'import'] as const
export type PluginDataDirection = (typeof PLUGIN_DATA_DIRECTIONS)[number]

/** `plugin.json` 的 `dataTransfer` 声明项：插件设置页据此列出可导入导出的数据集 */
export interface PluginDataTransferDeclaration {
  id: string
  title: string
  description?: string
  /** 缺省 both；export 只导出、import 只导入 */
  direction: PluginDataDirection
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function knownFields(value: Record<string, unknown>, allowed: readonly string[], label: string): void {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) throw new Error(`${label} 里有未知字段「${key}」`)
  }
}

function parseDataId(value: unknown, label: string): string {
  const id = typeof value === 'string' ? value.trim() : ''
  if (!PLUGIN_DATA_ID_RE.test(id)) {
    throw new Error(`${label} 的 id 不合法（要匹配 [A-Za-z0-9][A-Za-z0-9._-]*，最长 64）`)
  }
  return id
}

function optionalText(value: unknown, max: number, label: string): string | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'string') throw new Error(`${label} 必须是字符串`)
  const text = value.trim()
  if (!text) return undefined
  if (text.length > max) throw new Error(`${label} 太长（上限 ${max} 字符）`)
  return text
}

/** 校验并归一化 `plugin.json` 的 `dataTransfer` 声明（不执行插件代码） */
export function parsePluginDataTransferDeclarations(raw: unknown): PluginDataTransferDeclaration[] {
  if (!Array.isArray(raw)) throw new Error('dataTransfer 必须是数组')
  if (raw.length > 32) throw new Error('dataTransfer 最多 32 项')
  const out: PluginDataTransferDeclaration[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (!isRecord(item)) throw new Error('dataTransfer 的每一项必须是对象')
    knownFields(item, ['id', 'title', 'description', 'direction'], 'dataTransfer')
    const id = parseDataId(item.id, 'dataTransfer')
    if (seen.has(id)) throw new Error(`dataTransfer 里有重复的数据集「${id}」`)
    seen.add(id)
    const title = typeof item.title === 'string' ? item.title.trim() : ''
    if (!title || title.length > 100) throw new Error(`dataTransfer「${id}」的 title 不合法`)
    const description = optionalText(item.description, 500, `dataTransfer「${id}」的 description`)
    const directionRaw = item.direction === undefined ? 'both' : item.direction
    if (typeof directionRaw !== 'string' || !PLUGIN_DATA_DIRECTIONS.includes(directionRaw as PluginDataDirection)) {
      throw new Error(`dataTransfer「${id}」的 direction 只能是 ${PLUGIN_DATA_DIRECTIONS.join('、')}`)
    }
    out.push({
      id,
      title,
      ...(description ? { description } : {}),
      direction: directionRaw as PluginDataDirection
    })
  }
  return out
}

/** 插件导出的单文件 JSON 信封标识 */
export const PLUGIN_DATA_PACKAGE_KIND = 'plugin-data'
export const PLUGIN_DATA_PACKAGE_VERSION = 1

export interface PluginDataPackageDataset {
  id: string
  title?: string
  itemCount?: number
  summary?: string
  /** 插件自定义数据；宿主只透传与校验 JSON 可序列化 */
  data: unknown
}

export interface PluginDataPackage {
  kind: typeof PLUGIN_DATA_PACKAGE_KIND
  version: typeof PLUGIN_DATA_PACKAGE_VERSION
  pluginId: string
  pluginVersion?: string
  exportedAt: number
  datasets: PluginDataPackageDataset[]
}

/** 校验导入包的 JSON 信封；不合法时抛出可直接展示给用户的错误 */
export function parsePluginDataPackage(raw: unknown): PluginDataPackage {
  if (!isRecord(raw)) throw new Error('插件数据包必须是 JSON 对象')
  knownFields(raw, ['kind', 'version', 'pluginId', 'pluginVersion', 'exportedAt', 'datasets'], '插件数据包')
  if (raw.kind !== PLUGIN_DATA_PACKAGE_KIND) throw new Error('这不是插件数据包（kind 不符）')
  if (raw.version !== PLUGIN_DATA_PACKAGE_VERSION) {
    throw new Error(`插件数据包版本不支持（需要 ${PLUGIN_DATA_PACKAGE_VERSION}，收到 ${String(raw.version)}）`)
  }
  const pluginId = parseDataId(raw.pluginId, '插件数据包')
  if (typeof raw.exportedAt !== 'number' || !Number.isFinite(raw.exportedAt)) {
    throw new Error('插件数据包的 exportedAt 不合法')
  }
  const pluginVersion = optionalText(raw.pluginVersion, 64, '插件数据包的 pluginVersion')
  if (!Array.isArray(raw.datasets) || !raw.datasets.length || raw.datasets.length > 32) {
    throw new Error('插件数据包必须包含 1–32 个数据集')
  }
  const datasets: PluginDataPackageDataset[] = []
  const seen = new Set<string>()
  for (const item of raw.datasets) {
    if (!isRecord(item)) throw new Error('插件数据包的数据集必须是对象')
    knownFields(item, ['id', 'title', 'itemCount', 'summary', 'data'], '插件数据包的数据集')
    const id = parseDataId(item.id, '插件数据包的数据集')
    if (seen.has(id)) throw new Error(`插件数据包里有重复的数据集「${id}」`)
    seen.add(id)
    if (!Object.prototype.hasOwnProperty.call(item, 'data')) throw new Error(`插件数据包的数据集「${id}」缺少 data`)
    const title = optionalText(item.title, 100, `数据集「${id}」的 title`)
    const summary = optionalText(item.summary, 500, `数据集「${id}」的 summary`)
    let itemCount: number | undefined
    if (item.itemCount !== undefined) {
      if (typeof item.itemCount !== 'number' || !Number.isInteger(item.itemCount) || item.itemCount < 0) {
        throw new Error(`数据集「${id}」的 itemCount 必须是非负整数`)
      }
      itemCount = item.itemCount
    }
    datasets.push({
      id,
      ...(title ? { title } : {}),
      ...(itemCount !== undefined ? { itemCount } : {}),
      ...(summary ? { summary } : {}),
      data: item.data
    })
  }
  return {
    kind: PLUGIN_DATA_PACKAGE_KIND,
    version: PLUGIN_DATA_PACKAGE_VERSION,
    pluginId,
    ...(pluginVersion ? { pluginVersion } : {}),
    exportedAt: raw.exportedAt,
    datasets
  }
}

/** 数据集元信息（导出结果、导入预览共用） */
export interface PluginDataDatasetMeta {
  id: string
  title?: string
  itemCount?: number
  summary?: string
}

/** POST /api/plugins/:id/transfer/export 的响应 */
export interface PluginDataExportResult {
  fileName: string
  mime: string
  /** 单文件 JSON 内容，base64（desktop IPC 桥只吃字符串） */
  dataBase64: string
  exportedAt: number
  datasets: PluginDataDatasetMeta[]
}

/** POST /api/plugins/:id/transfer/inspect 的响应（不执行插件代码，不回传 data） */
export interface PluginDataInspectResult {
  pluginId: string
  pluginVersion?: string
  exportedAt: number
  datasets: PluginDataDatasetMeta[]
}

export interface PluginDataImportResultItem extends PluginDataDatasetMeta {
  added?: number
  updated?: number
  skipped?: number
  message?: string
  error?: string
}

/** POST /api/plugins/:id/transfer/apply 的响应：按数据集回报导入结果 */
export interface PluginDataImportResult {
  results: PluginDataImportResultItem[]
}
