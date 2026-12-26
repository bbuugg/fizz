/**
 * 命令 / 脚本历史真源：<工作区>/.fizz/trigger-runs/<运行 ID>/{meta.json,output.jsonl}。
 * 不随任务规则删除；日志串行追加、单次 10 MiB，写队列 256 KiB，列表与正文分离分页。
 * 历史目录不跟随符号链接；只接受不含路径语义的 ID。元数据临时文件 + rename 原子替换。
 */
import { constants } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { lstat, mkdir, open, opendir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { TriggerRunLog, TriggerRunLogPage, TriggerRunPage, TriggerRunRecord, TriggerRunSummary } from '@fizz/contracts/types'

export const TRIGGER_RUN_MAX_BYTES = 10 * 1024 * 1024
const MAX_PENDING_BYTES = 256 * 1024
const PAGE_BYTES = 64 * 1024
const active = new Set<string>()

export class TriggerRunError extends Error {
  constructor(public status: number, message: string) { super(message) }
}
const missing = (err: unknown): boolean => (err as NodeJS.ErrnoException)?.code === 'ENOENT'
function checkId(id: string): void {
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(id)) throw new TriggerRunError(400, '运行 ID 非法')
}

async function directory(path: string, create: boolean): Promise<void> {
  if (create) await mkdir(path).catch(err => { if (err.code !== 'EEXIST') throw err })
  const info = await lstat(path)
  if (!info.isDirectory() || info.isSymbolicLink()) throw new TriggerRunError(400, '历史目录不能是符号链接或普通文件')
}

async function rootFor(workspacePath: string, create = false): Promise<string> {
  const root = await realpath(workspacePath)
  const fizz = join(root, '.fizz')
  await directory(fizz, create)
  if (create) {
    // 与会话存储相同：新建时防止把命令输出和凭据意外提交；绝不覆盖用户已有规则。
    await writeFile(join(fizz, '.gitignore'), '*\n', { flag: 'wx', mode: 0o600 })
      .catch(err => { if (err.code !== 'EEXIST') throw err })
  }
  const path = join(fizz, 'trigger-runs')
  await directory(path, create)
  if (create) await writeFile(join(path, '.gitignore'), '*\n', { flag: 'wx', mode: 0o600 })
    .catch(err => { if (err.code !== 'EEXIST') throw err })
  return path
}

async function runDir(workspacePath: string, id: string): Promise<string> {
  checkId(id)
  const dir = join(await rootFor(workspacePath), id)
  await directory(dir, false)
  return dir
}

async function safeFile(path: string): Promise<void> {
  const info = await lstat(path)
  if (!info.isFile() || info.isSymbolicLink() || info.nlink > 1) throw new TriggerRunError(400, '历史文件必须是独立普通文件')
}

async function saveMeta(dir: string, record: TriggerRunRecord): Promise<void> {
  await directory(dir, false)
  const temp = join(dir, `meta-${randomUUID()}.tmp`)
  const file = await open(temp, 'wx', 0o600)
  try {
    try { await file.writeFile(JSON.stringify(record)); await file.sync() } finally { await file.close() }
    await rename(temp, join(dir, 'meta.json'))
  } catch (err) { await rm(temp, { force: true }); throw err }
}

async function readMeta(dir: string): Promise<TriggerRunRecord> {
  const path = join(dir, 'meta.json')
  await safeFile(path)
  // 脚本最多 100 × 4096 字符参数，执行命令快照会再存一份；需容纳 JSON 转义后的合法输入。
  if ((await lstat(path)).size > 8 * 1024 * 1024) throw new TriggerRunError(400, '历史元数据过大')
  const record: TriggerRunRecord = JSON.parse(await readFile(path, 'utf8'))
  if (!record || record.id !== basename(dir) || !Number.isSafeInteger(record.startedAt) ||
    typeof record.triggerId !== 'string' || typeof record.triggerName !== 'string' ||
    !['manual', 'schedule'].includes(record.source) ||
    !['running', 'done', 'failed', 'canceled', 'timeout', 'interrupted'].includes(record.status) ||
    !record.action || !['command', 'script'].includes(record.action.type)) throw new TriggerRunError(400, '历史元数据损坏')
  if (record.status === 'running' && !active.has(dir)) {
    // 懒恢复：服务重启后首次读历史即修正，绝不据此重跑有副作用的命令。
    record.status = 'interrupted'
    record.reason = 'service-interrupted'
    record.error = '服务中断，执行结果未知'
    // 不伪造结束时间：无法知道进程何时退出。
    await saveMeta(dir, record)
  }
  return record
}

export interface TriggerRunWriter {
  append: (stream: TriggerRunLog['stream'], text: string) => void
  finish: (patch: Pick<TriggerRunRecord, 'status'> & Partial<Pick<TriggerRunRecord, 'command' | 'exitCode' | 'reason' | 'error'>>) => Promise<void>
}

export async function startTriggerRun(workspacePath: string, input: Omit<TriggerRunRecord, 'status' | 'logBytes' | 'logTruncated'>): Promise<TriggerRunWriter> {
  checkId(input.id)
  const root = await rootFor(workspacePath, true)
  const dir = join(root, input.id)
  // 同 ID 不覆盖旧记录，也不悄悄追加到上次执行的日志。
  await mkdir(dir, { mode: 0o700 })
  active.add(dir)
  const record: TriggerRunRecord = { ...input, status: 'running', logBytes: 0, logTruncated: false }
  let output: Awaited<ReturnType<typeof open>> | undefined
  try {
    output = await open(join(dir, 'output.jsonl'), 'wx', 0o600)
    await saveMeta(dir, record)
  } catch (err) { await output?.close(); active.delete(dir); throw err }
  const file = output
  let pending: string[] = []
  let pendingBytes = 0
  let draining: Promise<void> | undefined
  let failure: unknown
  let closed = false
  const drain = (): void => {
    if (draining || failure) return
    draining = (async () => {
      while (pending.length) {
        const batch = pending.join('')
        pending = []
        pendingBytes = 0
        await file.writeFile(batch)
      }
    })().catch(err => { failure = err; pending = []; pendingBytes = 0 }).finally(() => { draining = undefined })
  }
  const append: TriggerRunWriter['append'] = (stream, text) => {
    if (closed || failure || record.logTruncated) return
    // JSON 转义后每条也远小于读取页，跨 chunk 不丢换行，stdout / stderr 顺序不重排。
    for (let offset = 0; offset < text.length; offset += 2000) {
      const line = JSON.stringify({ at: Date.now(), stream, text: text.slice(offset, offset + 2000) } satisfies TriggerRunLog) + '\n'
      const bytes = Buffer.byteLength(line)
      if (record.logBytes + bytes > TRIGGER_RUN_MAX_BYTES || pendingBytes + bytes > MAX_PENDING_BYTES) {
        record.logTruncated = true
        return
      }
      record.logBytes += bytes
      pendingBytes += bytes
      pending.push(line)
      drain()
    }
  }
  return {
    append,
    finish: async patch => {
      closed = true
      try {
        while (draining) await draining
        if (failure) throw failure
        await file.sync()
        await rootFor(workspacePath)
        Object.assign(record, patch, { finishedAt: Date.now() })
        await saveMeta(dir, record)
      } finally {
        await file.close().finally(() => active.delete(dir))
      }
    }
  }
}

/** 元数据分页，最多持有 51 条；不将任何 output.jsonl 放进列表，也不缓存全部历史。 */
export async function listTriggerRuns(workspacePath: string, triggerId?: string, cursor?: string): Promise<TriggerRunPage> {
  let root: string
  try { root = await rootFor(workspacePath) } catch (err) { if (missing(err)) return { runs: [] }; throw err }
  const runs: TriggerRunSummary[] = []
  const key = (r: TriggerRunSummary): string => `${String(r.startedAt).padStart(16, '0')}:${r.id}`
  for await (const entry of await opendir(root)) {
    if (!entry.isDirectory() || !/^[a-zA-Z0-9_-]{1,100}$/.test(entry.name)) continue
    try {
      const record = await readMeta(join(root, entry.name))
      if (triggerId && record.triggerId !== triggerId) continue
      if (cursor && key(record) >= cursor) continue
      const { id, triggerId: owner, triggerName, workspaceId, source, startedAt, finishedAt, status } = record
      runs.push({ id, triggerId: owner, triggerName, workspaceId, source, startedAt, finishedAt, status })
      // 与 cursor 使用同一套码点顺序，不能 localeCompare（大小写 / '-' / '_' 的排序不同）。
      runs.sort((a, b) => key(a) === key(b) ? 0 : key(a) > key(b) ? -1 : 1)
      if (runs.length > 51) runs.pop()
    } catch (err) {
      // 半写 / 手改损坏的一条不能遮掉所有历史；权限和 I/O 故障不能伪装成空列表。
      if (!missing(err) && !(err instanceof SyntaxError) && !(err instanceof TriggerRunError)) throw err
    }
  }
  const hasMore = runs.length > 50
  runs.length = Math.min(runs.length, 50)
  return { runs, ...(hasMore ? { nextCursor: key(runs[runs.length - 1]!) } : {}) }
}

export async function getTriggerRunLogs(workspacePath: string, id: string, offset = 0): Promise<TriggerRunLogPage> {
  if (!Number.isSafeInteger(offset) || offset < 0) throw new TriggerRunError(400, '日志偏移非法')
  const dir = await runDir(workspacePath, id)
  const run = await readMeta(dir)
  const path = join(dir, 'output.jsonl')
  await safeFile(path)
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW)
  try {
    const size = Math.min((await file.stat()).size, TRIGGER_RUN_MAX_BYTES)
    if (offset > size) throw new TriggerRunError(400, '日志偏移超出范围')
    if (offset > 0) {
      const previous = Buffer.alloc(1)
      await file.read(previous, 0, 1, offset - 1)
      if (previous[0] !== 10) throw new TriggerRunError(400, '日志偏移不是记录边界')
    }
    const buffer = Buffer.alloc(Math.min(PAGE_BYTES, size - offset))
    const { bytesRead } = await file.read(buffer, 0, buffer.length, offset)
    const end = buffer.subarray(0, bytesRead).lastIndexOf(10) + 1
    const logs = end ? buffer.subarray(0, end).toString('utf8').trimEnd().split('\n').map(line => {
      const log = JSON.parse(line) as TriggerRunLog
      if (!log || typeof log.at !== 'number' || typeof log.text !== 'string' || !['stdout', 'stderr', 'system'].includes(log.stream)) throw new TriggerRunError(400, '日志记录损坏')
      return log
    }) : []
    if (!end && bytesRead === PAGE_BYTES) throw new TriggerRunError(400, '日志记录损坏或过大')
    // 崩溃留下的最后半条 JSONL 不可解析，跳过尾部，不让读取 / 下载卡在同一偏移死循环。
    const nextOffset = offset + (end || (run.status === 'running' ? 0 : bytesRead))
    return { run, logs, nextOffset, hasMore: nextOffset < size && (end > 0 || run.status !== 'running') }
  } finally { await file.close() }
}

export async function deleteTriggerRun(workspacePath: string, id: string): Promise<void> {
  const dir = await runDir(workspacePath, id)
  if (active.has(dir)) throw new TriggerRunError(409, '正在运行的记录不能删除')
  await readMeta(dir)
  await rm(dir, { recursive: true })
}
