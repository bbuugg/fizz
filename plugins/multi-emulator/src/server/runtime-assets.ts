/**
 * 按白名单读取随插件分发的独立运行时（DOS / Flash / J2ME）。
 *
 * 运行时体积较大（Ruffle WASM ~14MB），不内联进前端 bundle，
 * 改由前端通过 RPC 按需取用；运行时 id 只接受白名单值，文件路径不来自请求。
 */
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { RuntimeId } from '../systems'

const VENDOR_ROOT = new URL('../../vendor/', import.meta.url)

export interface RuntimeAsset {
  runtime: RuntimeId
  /** 相对运行时目录的文件路径 -> base64 */
  files: Record<string, string>
}

const RUNTIME_FILES: Record<RuntimeId, readonly string[]> = {
  dos: ['js-dos.js', 'wdosbox.js', 'wdosbox.wasm.gz'],
  flash: ['ruffle.js', 'ruffle_web_bg.wasm.gz'],
  j2me: []
}

/** 运行时 id 与 vendor 目录名映射（DOS 运行时目录沿用 jsdos）。 */
const RUNTIME_DIR: Record<RuntimeId, string> = { dos: 'jsdos', flash: 'ruffle', j2me: 'j2me' }

const cache = new Map<RuntimeId, Promise<RuntimeAsset>>()

export function isRuntimeId(value: unknown): value is RuntimeId {
  return value === 'dos' || value === 'flash' || value === 'j2me'
}

async function listJ2meFiles(dir: string, prefix = ''): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true })
  const files: string[] = []
  for (const entry of entries) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name
    if (entry.isDirectory()) {
      files.push(...await listJ2meFiles(join(dir, entry.name), rel))
    } else if (entry.isFile()) {
      // 许可与说明文件不进入 iframe；运行时文件全部保留。
      if (rel === 'LICENSE' || rel === 'README.md') continue
      files.push(rel)
    }
  }
  return files.sort()
}

async function readRuntimeAsset(runtime: RuntimeId): Promise<RuntimeAsset> {
  const root = new URL(`${RUNTIME_DIR[runtime]}/`, VENDOR_ROOT)
  let paths: readonly string[]
  if (runtime === 'j2me') {
    paths = await listJ2meFiles(fileURLToPath(root))
  } else {
    paths = RUNTIME_FILES[runtime]
  }
  const files: Record<string, string> = {}
  for (const path of paths) {
    const bytes = await readFile(new URL(path, root))
    files[path] = bytes.toString('base64')
  }
  return { runtime, files }
}

export function loadRuntimeAssets(runtime: unknown): Promise<RuntimeAsset> {
  if (!isRuntimeId(runtime)) return Promise.reject(new Error('不支持的模拟器平台'))
  const cached = cache.get(runtime)
  if (cached) return cached
  const pending = readRuntimeAsset(runtime)
  cache.set(runtime, pending)
  pending.catch(() => {
    if (cache.get(runtime) === pending) cache.delete(runtime)
  })
  return pending
}
