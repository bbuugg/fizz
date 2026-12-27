/**
 * 插件数据导入 / 导出处理器：`ctx.dataTransfer` 的实体。
 *
 * 插件在 `plugin.json` 的 `dataTransfer` 里静态声明可迁移的数据集，再在 apply 里按 id
 * 注册处理器。宿主设置页据此渲染勾选 / 预览 / 结果，文件由宿主统一打包，插件只负责自己
 * 数据结构的校验与合并。
 *
 * 边界：
 * - 只能注册已声明过的 id，方向必须与声明一致；声明了但没注册时宿主会报不可用；
 * - 导出值必须是可 JSON 序列化的数据；是否包含设置值 / 凭据由插件自己决定，宿主不自动打包
 *   存储目录或密钥；
 * - 处理器在长驻 runtime 里执行；process 插件由 process-host / process-runner 经
 *   ProcessWire 代理，调用方（服务端路由）直接使用这里的方法。
 */
import type { PluginDataTransferDeclaration } from '@fizz/contracts'
import { Service } from '../service'
import type { Context } from '../context'
import type { Dispose } from '../types'

const DATASET_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
const MAX_DATASETS = 32

export interface PluginDataTransferExportResult {
  /** 插件导出的数据（任意可 JSON 序列化的值） */
  data: unknown
  /** 可选：条目数，供设置页与导入预览展示 */
  itemCount?: number
  /** 可选：一句摘要，供预览展示 */
  summary?: string
}

export interface PluginDataTransferImportContext {
  pluginId: string
  datasetId: string
  /** 宿主信封版本（目前恒为 1） */
  packageVersion: number
  pluginVersion?: string
  exportedAt: number
}

export interface PluginDataTransferImportResult {
  added?: number
  updated?: number
  skipped?: number
  message?: string
}

export interface PluginDataTransferHandler {
  export?: () => PluginDataTransferExportResult | Promise<PluginDataTransferExportResult>
  import?: (
    data: unknown,
    context: PluginDataTransferImportContext
  ) => PluginDataTransferImportResult | void | Promise<PluginDataTransferImportResult | void>
}

export interface PluginDataTransferEntry {
  id: string
  canExport: boolean
  canImport: boolean
}

export class PluginDataTransferService extends Service {
  private readonly handlers = new Map<string, PluginDataTransferHandler>()

  constructor(
    ctx: Context,
    private readonly declarations?: readonly PluginDataTransferDeclaration[]
  ) {
    super(ctx)
  }

  get name(): string {
    return 'dataTransfer'
  }

  /** 注册一个数据集的导出 / 导入处理器（只能注册 manifest 里声明过的 id） */
  provide(id: string, handler: PluginDataTransferHandler): Dispose {
    const datasetId = typeof id === 'string' ? id.trim() : ''
    if (!DATASET_ID_RE.test(datasetId)) {
      throw new Error(`dataTransfer 数据集 id 不合法：「${String(id)}」`)
    }
    if (!handler || typeof handler !== 'object' || Array.isArray(handler)) {
      throw new Error(`dataTransfer「${datasetId}」的处理器必须是对象（{ export, import }）`)
    }
    for (const key of Object.keys(handler)) {
      if (key !== 'export' && key !== 'import') {
        throw new Error(`dataTransfer「${datasetId}」的处理器里有未知字段「${key}」`)
      }
    }
    const canExport = typeof handler.export === 'function'
    const canImport = typeof handler.import === 'function'
    if (!canExport && !canImport) {
      throw new Error(`dataTransfer「${datasetId}」至少需要提供 export 或 import`)
    }
    if (this.handlers.has(datasetId)) {
      throw new Error(`dataTransfer「${datasetId}」的处理器重复注册`)
    }
    if (this.handlers.size >= MAX_DATASETS) {
      throw new Error(`dataTransfer 处理器最多 ${MAX_DATASETS} 个`)
    }
    if (this.declarations !== undefined) {
      const declaration = this.declarations.find((item) => item.id === datasetId)
      if (!declaration) {
        throw new Error(`dataTransfer「${datasetId}」未在 plugin.json 的 dataTransfer 中声明`)
      }
      if (declaration.direction === 'export' && canImport) {
        throw new Error(`dataTransfer「${datasetId}」声明为只导出，不能注册 import`)
      }
      if (declaration.direction === 'import' && canExport) {
        throw new Error(`dataTransfer「${datasetId}」声明为只导入，不能注册 export`)
      }
    }
    this.handlers.set(datasetId, handler)
    return this.bind(() => {
      if (this.handlers.get(datasetId) === handler) this.handlers.delete(datasetId)
    })
  }

  /** 已注册的数据集（保持注册顺序） */
  list(): PluginDataTransferEntry[] {
    return [...this.handlers.entries()].map(([id, handler]) => ({
      id,
      canExport: typeof handler.export === 'function',
      canImport: typeof handler.import === 'function'
    }))
  }

  canExport(id: string): boolean {
    return typeof this.handlers.get(id)?.export === 'function'
  }

  canImport(id: string): boolean {
    return typeof this.handlers.get(id)?.import === 'function'
  }

  async exportDataset(id: string): Promise<PluginDataTransferExportResult> {
    const handler = this.handlers.get(id)
    if (!handler || typeof handler.export !== 'function') {
      throw new Error(`数据集「${id}」没有注册导出处理`)
    }
    return await handler.export()
  }

  async importDataset(
    id: string,
    data: unknown,
    context: PluginDataTransferImportContext
  ): Promise<PluginDataTransferImportResult | void> {
    const handler = this.handlers.get(id)
    if (!handler || typeof handler.import !== 'function') {
      throw new Error(`数据集「${id}」没有注册导入处理`)
    }
    return await handler.import(data, context)
  }
}
