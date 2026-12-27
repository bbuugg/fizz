import { randomUUID } from 'node:crypto'
import { lstat, mkdir, open, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'

const MAX_BYTES = 128 * 1024
const queues = new Map<string, Promise<unknown>>()

function validName(file: string): boolean {
  return /^[\p{L}\p{N}_-]{1,120}\.md$/u.test(file) && !/^(con|prn|aux|nul|com\d|lpt\d)\./i.test(file)
}

async function stat(path: string) {
  return lstat(path).catch((err: NodeJS.ErrnoException) => {
    if (err.code !== 'ENOENT') throw err
    return null
  })
}

async function directory(root: string, create = false) {
  if (!isAbsolute(root)) throw new Error('Memory root unavailable')
  let dir = root
  for (const part of ['.fizz', 'memory']) {
    dir = join(dir, part)
    if (create) await mkdir(dir, { mode: 0o700 }).catch((err: NodeJS.ErrnoException) => {
      if (err.code !== 'EEXIST') throw err
    })
    const info = await stat(dir)
    if (!info && !create) return null
    if (!info?.isDirectory()) throw new Error('Invalid memory directory or symbolic link')
  }
  return dir
}

async function check(path: string) {
  const info = await stat(path)
  if (info && (!info.isFile() || info.nlink !== 1)) throw new Error('Expected an unlinked regular Markdown file')
  return info
}

export async function readMemory(root: string, file: string, prefixBytes?: number) {
  if (!validName(file)) throw new Error('Invalid memory filename')
  const dir = await directory(root)
  if (!dir) return null
  const path = join(dir, file)
  const info = await check(path)
  if (!info) return null
  if (!prefixBytes && info.size > MAX_BYTES) throw new Error('Memory exceeds 128 KiB')
  const handle = await open(path, 'r')
  try {
    const bytes = Buffer.alloc(Math.min(prefixBytes ?? MAX_BYTES, info.size))
    const { bytesRead } = await handle.read(bytes)
    return bytes.toString('utf8', 0, bytesRead)
  } finally {
    await handle.close()
  }
}

export async function listMemory(root: string) {
  const dir = await directory(root)
  if (!dir) return []
  const entries = await readdir(dir, { withFileTypes: true })
  return entries.filter(e => e.isFile() && validName(e.name)).map(e => e.name).sort()
}

export async function searchMemory(root: string, query: string, limit = 5) {
  const needle = query.toLowerCase()
  const results: { file: string; excerpt: string }[] = []
  for (const file of await listMemory(root)) {
    const text = await readMemory(root, file)
    if (!text) continue
    const offset = text.toLowerCase().indexOf(needle)
    if (offset < 0 && !file.toLowerCase().includes(needle)) continue
    const start = Math.max(0, offset - 100)
    results.push({ file, excerpt: text.slice(start, start + 300) })
    if (results.length >= limit) break
  }
  return results
}

/** 对同一目录串行读改写。写临时文件再替换，让并发读者只看到完整版本。 */
export async function changeMemory(root: string, file: string, update: (previous: string | null) => string | null) {
  if (!validName(file)) throw new Error('Invalid memory filename')
  const previous = queues.get(root) ?? Promise.resolve()
  const pending = previous.catch(() => {}).then(async () => {
    const content = update(await readMemory(root, file))
    if (content !== null && Buffer.byteLength(content) > MAX_BYTES) throw new Error('Memory exceeds 128 KiB')
    const dir = await directory(root, content !== null)
    if (!dir) throw new Error('Memory not found')
    const path = join(dir, file)
    await check(path)
    if (content === null) return rm(path)
    const temp = join(dir, `.${randomUUID()}.tmp`)
    try {
      await writeFile(temp, content, { flag: 'wx', mode: 0o600 })
      await rename(temp, path)
    } finally {
      await rm(temp, { force: true })
    }
  })
  queues.set(root, pending)
  try {
    await pending
  } finally {
    if (queues.get(root) === pending) queues.delete(root)
  }
}
