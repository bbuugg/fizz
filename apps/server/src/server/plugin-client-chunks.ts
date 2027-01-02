/** 插件分包只允许清单列出的内容寻址 JS；所有读取均限额，安装前校验完整产物。 */
import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, open } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { PluginClientChunk, PluginClientChunkManifest } from '@fizz/contracts/agent-api'

export const MAX_CLIENT_BYTES = 10 * 1024 * 1024
const MAX_TOTAL_BYTES = 20 * 1024 * 1024
const MAX_CHUNKS = 512
const CHUNK_PATH = /^client-chunks\/[A-Za-z0-9_-]+\.js$/
const HASH = /^[a-f0-9]{64}$/
export const CLIENT_SPLIT_MARKER = '/* Fizz split bundle v1 */'
const digest = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex')
/** 产物参与内容哈希；Windows 检出（core.autocrlf）会把换行改成 CRLF，校验前统一按 LF 归一化，避免合法产物被误判。 */
const normalizeEol = (bytes: Buffer) => bytes.includes(0x0d) ? Buffer.from(bytes.toString('utf8').replace(/\r\n/g, '\n')) : bytes

export async function readClientFile(file: string, max = MAX_CLIENT_BYTES): Promise<Buffer> {
  const info = await lstat(file)
  if (!info.isFile() || info.isSymbolicLink()) throw new Error('插件前端产物必须是普通文件')
  const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
  try {
    const stat = await handle.stat()
    if (!stat.isFile()) throw new Error('插件前端产物必须是普通文件')
    if (stat.size > max) throw new Error(`插件前端产物过大（上限 ${Math.round(max / 1024)}KB）`)
    // 只读 max+1，防止读取期间文件增长导致不受限分配。
    const buffer = Buffer.alloc(Math.min(stat.size + 1, max + 1))
    let offset = 0
    while (offset < buffer.length) {
      const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset)
      if (!bytesRead) break
      offset += bytesRead
    }
    if (offset > max || offset !== stat.size) throw new Error('插件前端产物在读取时已变化，请重试')
    return buffer.subarray(0, offset)
  } finally { await handle.close() }
}

export function parseClientChunkManifest(value: unknown): PluginClientChunkManifest {
  const fail = (): never => { throw new Error('插件分包清单不合法，请重新构建插件') }
  if (!value || typeof value !== 'object') return fail()
  const manifest = value as PluginClientChunkManifest
  if (manifest.version !== 1 || !Array.isArray(manifest.chunks) ||
    !manifest.chunks.length || manifest.chunks.length > MAX_CHUNKS ||
    !HASH.test(manifest.entrySha256) || !CHUNK_PATH.test(manifest.entry)) return fail()
  const names = new Set<string>()
  let total = 0
  for (const chunk of manifest.chunks) {
    if (!chunk || typeof chunk.file !== 'string' || !CHUNK_PATH.test(chunk.file) || names.has(chunk.file) ||
      !Number.isSafeInteger(chunk.bytes) || chunk.bytes <= 0 || chunk.bytes > MAX_CLIENT_BYTES ||
      !HASH.test(chunk.sha256) || !Array.isArray(chunk.imports) || chunk.imports.length > MAX_CHUNKS ||
      !chunk.imports.every(name => typeof name === 'string' && CHUNK_PATH.test(name))) return fail()
    names.add(chunk.file)
    total += chunk.bytes
  }
  if (total > MAX_TOTAL_BYTES || !names.has(manifest.entry)) return fail()
  for (const chunk of manifest.chunks) if (chunk.imports.some(name => !names.has(name))) return fail()
  return manifest
}

export async function readClientChunkManifest(clientFile: string, code: Buffer): Promise<PluginClientChunkManifest | undefined> {
  if (!code.toString('utf8', 0, CLIENT_SPLIT_MARKER.length).startsWith(CLIENT_SPLIT_MARKER)) return undefined
  const bytes = await readClientFile(join(dirname(clientFile), 'client.manifest.json'), 256 * 1024)
  const manifest = parseClientChunkManifest(JSON.parse(bytes.toString('utf8')))
  if (manifest.entrySha256 !== digest(normalizeEol(code))) throw new Error('插件入口与分包清单不匹配，请重新构建或安装插件')
  return manifest
}

export async function readClientChunk(clientFile: string, chunk: PluginClientChunk): Promise<Buffer> {
  if (!CHUNK_PATH.test(chunk.file)) throw new Error('非法插件分包路径')
  const root = dirname(clientFile)
  const dir = await lstat(join(root, 'client-chunks'))
  if (!dir.isDirectory() || dir.isSymbolicLink()) throw new Error('插件分包目录不能是符号链接')
  const bytes = normalizeEol(await readClientFile(join(root, chunk.file)))
  if (bytes.length !== chunk.bytes || digest(bytes) !== chunk.sha256) {
    throw new Error(`插件分包损坏或已更新，请重新安装或刷新插件列表：${chunk.file}`)
  }
  return bytes
}

export async function validateClientChunks(clientFile?: string): Promise<void> {
  if (!clientFile) return
  const code = await readClientFile(clientFile)
  const manifest = await readClientChunkManifest(clientFile, code)
  if (!manifest) return
  for (const chunk of manifest.chunks) await readClientChunk(clientFile, chunk)
}
