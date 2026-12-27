/**
 * 按白名单读取随插件分发的 EmulatorJS 核心与构建报告。
 *
 * 核心体积较大（fbneo ~8MB），不内联进前端 bundle，改由前端通过 RPC 按需取用；
 * 平台 id 只接受 `src/systems.ts` 里列出的值，核心文件名不来自请求，杜绝路径穿越。
 */
import { readFile } from 'node:fs/promises'
import { getSystem, isSystemId, type SystemId } from '../systems'

const VENDOR_ROOT = new URL('../../vendor/emulatorjs/', import.meta.url)

export interface CoreAsset {
  system: SystemId
  core: string
  report: string
  base64: string
}

const cache = new Map<SystemId, Promise<CoreAsset>>()

async function readCoreAsset(system: SystemId): Promise<CoreAsset> {
  const def = getSystem(system)
  const core = def.core
  if (def.kind !== 'emulatorjs' || !core) throw new Error('不支持的模拟器平台')
  const [coreBytes, report] = await Promise.all([
    readFile(new URL(`cores/${core}-legacy-wasm.data`, VENDOR_ROOT)),
    readFile(new URL(`reports/${core}.json`, VENDOR_ROOT), 'utf8')
  ])
  return { system, core, report, base64: coreBytes.toString('base64') }
}

export function loadCoreAssets(system: unknown): Promise<CoreAsset> {
  if (!isSystemId(system) || getSystem(system).kind !== 'emulatorjs') {
    return Promise.reject(new Error('不支持的模拟器平台'))
  }
  const cached = cache.get(system)
  if (cached) return cached
  const pending = readCoreAsset(system)
  cache.set(system, pending)
  pending.catch(() => {
    if (cache.get(system) === pending) cache.delete(system)
  })
  return pending
}
