/** Win32：不打开目标，读取链接自身的 WIN32_FIND_DATAW.dwReserved0 重解析标记。 */
import { toNamespacedPath } from 'node:path'

interface FindApi {
  find(path: string, data: Buffer): Promise<number | bigint>
  close(handle: number | bigint): void
}

async function loadApi(): Promise<FindApi> {
  const { default: koffi } = await import('koffi')
  const kernel = koffi.load('kernel32.dll')
  const find = kernel.func('__stdcall', 'FindFirstFileW', 'intptr_t', ['str16', 'void *'])
  const close = kernel.func('__stdcall', 'FindClose', 'int', ['intptr_t'])
  return {
    find: (path, data) => new Promise((resolve, reject) => {
      find.async(path, data, (err: Error | null, handle: number | bigint) => err ? reject(err) : resolve(handle))
    }),
    close: handle => close(handle)
  }
}

export async function queryJunction(path: string, api: FindApi): Promise<boolean> {
  const data = Buffer.alloc(592)
  const handle = await api.find(path, data)
  if (handle === -1 || handle === -1n) return false
  try {
    // FILE_ATTRIBUTE_DIRECTORY | FILE_ATTRIBUTE_REPARSE_POINT，IO_REPARSE_TAG_MOUNT_POINT。
    return (data.readUInt32LE(0) & 0x410) === 0x410 && data.readUInt32LE(36) === 0xa0000003
  } finally {
    api.close(handle)
  }
}

let api: Promise<FindApi> | undefined
export async function junctionMetadata(path: string): Promise<{ junction?: boolean }> {
  if (process.platform !== 'win32') return {}
  try {
    api ??= loadApi()
    if (await queryJunction(toNamespacedPath(path), await api)) return { junction: true }
  } catch { /* 原生模块不可用或文件刚被移除时，保留通用链接标记。 */ }
  return {}
}
