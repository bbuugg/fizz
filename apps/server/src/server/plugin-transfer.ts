/**
 * 插件数据的导入 / 导出编排：插件只提供数据集处理器，宿主统一做校验、打包与错误隔离。
 *
 * 范围严格限定在**当前插件**：独立单文件 JSON 信封，不混入全局迁移包（hosts / scripts /
 * models）。导出 / 导入都要挂载插件长驻运行时（`getPluginRuntime`），停用或安全模式下
 * 直接拒绝；单个数据集导入失败只记在该数据集的结果里，不中断其余数据集。
 *
 * 大小限制按 UTF-8 JSON 字节算；HTTP 层用 base64 传文件（desktop IPC 桥只支持字符串）。
 */
import { Buffer } from 'node:buffer'
import {
  PLUGIN_DATA_PACKAGE_KIND,
  PLUGIN_DATA_PACKAGE_VERSION,
  parsePluginDataPackage,
  type PluginDataExportResult,
  type PluginDataImportResult,
  type PluginDataImportResultItem,
  type PluginDataInspectResult,
  type PluginDataPackage,
  type PluginDataTransferDeclaration
} from '@fizz/contracts'
import type { PluginDataTransferExportResult, PluginDataTransferImportResult } from '@fizz/plugin'
import { discoverServerPlugins } from './plugin-roots'
import { getPluginRuntime } from './plugin-runtime'

/** 单个插件数据包（UTF-8 JSON）体积上限 */
const MAX_PACKAGE_BYTES = 8 * 1024 * 1024
/** 单个数据集处理器调用的超时（与插件工具/钩子同量级） */
const CALL_TIMEOUT_MS = 30_000

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

async function requirePlugin(
  pluginId: string,
  options: { requireEnabled: boolean; requireDeclarations: boolean }
) {
  if (!pluginId || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(pluginId)) {
    throw new Error('插件 id 不合法')
  }
  const descriptor = (await discoverServerPlugins()).find((item) => item.id === pluginId)
  if (!descriptor) throw new Error('插件不存在或已卸载')
  const declarations = descriptor.manifest.dataTransfer ?? []
  if (options.requireDeclarations && declarations.length === 0) {
    throw new Error('这个插件没有声明可导入导出的数据（plugin.json 的 dataTransfer）')
  }
  if (options.requireEnabled && !descriptor.enabled) {
    throw new Error('插件已停用，请先启用后再导入导出')
  }
  return { descriptor, declarations }
}

/** 勾选的数据集 id 列表：去重保序，必须有 1–32 项 */
function parseSelectedIds(raw: unknown): string[] {
  if (!Array.isArray(raw) || raw.length === 0) throw new Error('请至少选择一个数据集')
  if (raw.length > 32) throw new Error('一次最多选择 32 个数据集')
  const out: string[] = []
  for (const item of raw) {
    if (typeof item !== 'string' || !item.trim()) throw new Error('数据集 id 不合法')
    const id = item.trim()
    if (!out.includes(id)) out.push(id)
  }
  return out
}

function declarationOf(declarations: PluginDataTransferDeclaration[], id: string): PluginDataTransferDeclaration {
  const declaration = declarations.find((item) => item.id === id)
  if (!declaration) throw new Error(`数据集「${id}」未在这个插件中声明`)
  return declaration
}

function decodePackageBase64(raw: unknown): Buffer {
  if (typeof raw !== 'string' || !raw.trim()) throw new Error('缺少数据包内容')
  // 先按 base64 字符串长度粗筛，避免先把超大内容解码进内存
  if (raw.length > Math.ceil(MAX_PACKAGE_BYTES * 4 / 3) + 16) {
    throw new Error(`数据包太大（上限 ${MAX_PACKAGE_BYTES} 字节）`)
  }
  const buf = Buffer.from(raw, 'base64')
  if (!buf.length) throw new Error('数据包内容为空')
  if (buf.length > MAX_PACKAGE_BYTES) throw new Error(`数据包太大（上限 ${MAX_PACKAGE_BYTES} 字节）`)
  return buf
}

function parsePackageForPlugin(raw: unknown, pluginId: string): PluginDataPackage {
  const buf = decodePackageBase64(raw)
  let parsed: unknown
  try {
    parsed = JSON.parse(buf.toString('utf8'))
  } catch {
    throw new Error('数据包不是合法 JSON')
  }
  const pkg = parsePluginDataPackage(parsed)
  if (pkg.pluginId !== pluginId) {
    throw new Error(`这是插件「${pkg.pluginId}」的数据包，不能导入到当前插件`)
  }
  return pkg
}

function withCallTimeout<T>(label: string, task: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label}超时（>${CALL_TIMEOUT_MS}ms）`)), CALL_TIMEOUT_MS)
    timer.unref?.()
  })
  return Promise.race([task, timeout]).finally(() => {
    if (timer) clearTimeout(timer)
  }) as Promise<T>
}

function normalizeExportResult(
  raw: PluginDataTransferExportResult,
  title: string
): { data: unknown; itemCount?: number; summary?: string } {
  if (!isRecord(raw) || !Object.prototype.hasOwnProperty.call(raw, 'data') || raw.data === undefined) {
    throw new Error(`数据集「${title}」的导出结果缺少 data`)
  }
  if (raw.itemCount !== undefined && (typeof raw.itemCount !== 'number' || !Number.isInteger(raw.itemCount) || raw.itemCount < 0)) {
    throw new Error(`数据集「${title}」的 itemCount 必须是非负整数`)
  }
  if (raw.summary !== undefined && typeof raw.summary !== 'string') {
    throw new Error(`数据集「${title}」的 summary 必须是字符串`)
  }
  const summary = typeof raw.summary === 'string' ? raw.summary.trim() : ''
  if (summary.length > 500) throw new Error(`数据集「${title}」的 summary 太长（上限 500 字符）`)
  return {
    data: raw.data,
    ...(raw.itemCount !== undefined ? { itemCount: raw.itemCount } : {}),
    ...(summary ? { summary } : {})
  }
}

function normalizeImportResult(raw: PluginDataTransferImportResult | void, title: string): PluginDataTransferImportResult {
  if (raw === undefined || raw === null) return {}
  if (!isRecord(raw)) throw new Error(`数据集「${title}」的导入结果必须是对象`)
  const out: PluginDataTransferImportResult = {}
  for (const key of ['added', 'updated', 'skipped'] as const) {
    const value = raw[key]
    if (value === undefined) continue
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
      throw new Error(`数据集「${title}」的 ${key} 必须是非负整数`)
    }
    out[key] = value
  }
  if (raw.message !== undefined) {
    if (typeof raw.message !== 'string') throw new Error(`数据集「${title}」的 message 必须是字符串`)
    const message = raw.message.trim()
    if (message.length > 500) throw new Error(`数据集「${title}」的 message 太长（上限 500 字符）`)
    if (message) out.message = message
  }
  return out
}

function stamp(now = new Date()): string {
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`
}

/** 导出当前插件选中的数据集成单文件 JSON（base64 回传） */
export async function exportPluginData(pluginId: string, datasetsRaw: unknown): Promise<PluginDataExportResult> {
  const { descriptor, declarations } = await requirePlugin(pluginId, {
    requireEnabled: true,
    requireDeclarations: true
  })
  const selected = parseSelectedIds(datasetsRaw)
  for (const id of selected) {
    const declaration = declarationOf(declarations, id)
    if (declaration.direction === 'import') {
      throw new Error(`数据集「${declaration.title}」只支持导入，不支持导出`)
    }
  }
  const runtime = await getPluginRuntime(descriptor)
  const exportedAt = Date.now()
  const datasets: PluginDataPackage['datasets'] = []
  for (const id of selected) {
    const declaration = declarationOf(declarations, id)
    if (!runtime.dataTransfer.canExport(id)) {
      throw new Error(`数据集「${declaration.title}」没有注册导出处理`)
    }
    let raw: PluginDataTransferExportResult
    try {
      raw = await withCallTimeout(
        `数据集「${declaration.title}」导出`,
        runtime.dataTransfer.exportDataset(id)
      )
      const normalized = normalizeExportResult(raw, declaration.title)
      datasets.push({ id, title: declaration.title, ...normalized })
    } catch (err) {
      throw new Error(`数据集「${declaration.title}」导出失败：${messageOf(err)}`)
    }
  }
  let text: string
  try {
    text = JSON.stringify({
      kind: PLUGIN_DATA_PACKAGE_KIND,
      version: PLUGIN_DATA_PACKAGE_VERSION,
      pluginId: descriptor.id,
      pluginVersion: descriptor.manifest.version,
      exportedAt,
      datasets
    } satisfies PluginDataPackage)
  } catch {
    throw new Error('导出数据无法序列化为 JSON')
  }
  const bytes = Buffer.byteLength(text, 'utf8')
  if (bytes > MAX_PACKAGE_BYTES) {
    throw new Error(`导出数据太大（${bytes} 字节，上限 ${MAX_PACKAGE_BYTES}）`)
  }
  return {
    fileName: `fizz-${descriptor.id}-data-${stamp()}.json`,
    mime: 'application/json',
    dataBase64: Buffer.from(text, 'utf8').toString('base64'),
    exportedAt,
    datasets: datasets.map(({ id, title, itemCount, summary }) => ({
      id,
      ...(title ? { title } : {}),
      ...(itemCount !== undefined ? { itemCount } : {}),
      ...(summary ? { summary } : {})
    }))
  }
}

/** 预览数据包内容（只解析信封，不执行插件代码、不回传 data） */
export async function inspectPluginData(pluginId: string, dataBase64: unknown): Promise<PluginDataInspectResult> {
  const { descriptor } = await requirePlugin(pluginId, {
    requireEnabled: false,
    requireDeclarations: true
  })
  const pkg = parsePackageForPlugin(dataBase64, descriptor.id)
  return {
    pluginId: pkg.pluginId,
    ...(pkg.pluginVersion ? { pluginVersion: pkg.pluginVersion } : {}),
    exportedAt: pkg.exportedAt,
    datasets: pkg.datasets.map(({ id, title, itemCount, summary }) => ({
      id,
      ...(title ? { title } : {}),
      ...(itemCount !== undefined ? { itemCount } : {}),
      ...(summary ? { summary } : {})
    }))
  }
}

/** 把数据包里选中的数据集导入当前插件 */
export async function applyPluginData(
  pluginId: string,
  dataBase64: unknown,
  datasetsRaw: unknown
): Promise<PluginDataImportResult> {
  const { descriptor, declarations } = await requirePlugin(pluginId, {
    requireEnabled: true,
    requireDeclarations: true
  })
  const pkg = parsePackageForPlugin(dataBase64, descriptor.id)
  const selected = parseSelectedIds(datasetsRaw)
  const incoming = new Map(pkg.datasets.map((dataset) => [dataset.id, dataset]))
  for (const id of selected) {
    const declaration = declarationOf(declarations, id)
    if (declaration.direction === 'export') {
      throw new Error(`数据集「${declaration.title}」只支持导出，不支持导入`)
    }
    if (!incoming.has(id)) throw new Error(`数据包里没有数据集「${id}」`)
  }
  const runtime = await getPluginRuntime(descriptor)
  const results: PluginDataImportResultItem[] = []
  for (const id of selected) {
    const declaration = declarationOf(declarations, id)
    const dataset = incoming.get(id)!
    if (!runtime.dataTransfer.canImport(id)) {
      results.push({ id, title: declaration.title, error: '数据集没有注册导入处理' })
      continue
    }
    try {
      const raw = await withCallTimeout(
        `数据集「${declaration.title}」导入`,
        runtime.dataTransfer.importDataset(id, dataset.data, {
          pluginId: descriptor.id,
          datasetId: id,
          packageVersion: pkg.version,
          ...(pkg.pluginVersion ? { pluginVersion: pkg.pluginVersion } : {}),
          exportedAt: pkg.exportedAt
        })
      )
      results.push({ id, title: declaration.title, ...normalizeImportResult(raw, declaration.title) })
    } catch (err) {
      results.push({ id, title: declaration.title, error: messageOf(err) })
    }
  }
  return { results }
}
