/** 防回归：永久历史不依赖内存任务表；输出分流、分页、重启中断、容量和路径边界均独立验证。只写临时目录。 */
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { TriggerRunRecord } from '@fizz/contracts/types'
import { deleteTriggerRun, getTriggerRunLogs, listTriggerRuns, startTriggerRun, TRIGGER_RUN_MAX_BYTES } from './trigger-run-store'

let root: string
const input = (id = 'run-1', startedAt = 100): Omit<TriggerRunRecord, 'status' | 'logBytes' | 'logTruncated'> => ({
  id, startedAt, triggerId: 'trigger-1', triggerName: 'backup', workspaceId: 'w', source: 'manual', cwd: '/work',
  action: { type: 'command', command: 'backup', authorized: true, timeoutMs: 1000 }
})
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'fizz-run-')) })
afterEach(async () => { await rm(root, { recursive: true, force: true }) })

describe('trigger run store', () => {
  it('在工作区 .fizz 下保存元数据、原始换行和两路输出，重读不依赖规则或后台任务', async () => {
    const writer = await startTriggerRun(root, input())
    writer.append('stdout', 'first\nsecond')
    writer.append('stderr', 'error\r\n')
    await writer.finish({ status: 'failed', exitCode: 7, error: 'bad' })
    expect(await readFile(join(root, '.fizz', '.gitignore'), 'utf8')).toBe('*\n')
    const page = await getTriggerRunLogs(root, 'run-1')
    expect(page.logs.map(log => [log.stream, log.text])).toEqual([['stdout', 'first\nsecond'], ['stderr', 'error\r\n']])
    expect(page.run).toMatchObject({ status: 'failed', exitCode: 7, error: 'bad', action: input().action })
    const list = await listTriggerRuns(root)
    expect(list.runs).toHaveLength(1)
    expect(list.runs[0]).not.toHaveProperty('logs')
    await deleteTriggerRun(root, 'run-1')
    expect((await listTriggerRuns(root)).runs).toEqual([])
  })
  it('运行中不能清理，不把本进程仍在执行的记录误判为中断', async () => {
    const writer = await startTriggerRun(root, input())
    try {
      await expect(deleteTriggerRun(root, 'run-1')).rejects.toMatchObject({ status: 409 })
      expect((await getTriggerRunLogs(root, 'run-1')).run.status).toBe('running')
    } finally { await writer.finish({ status: 'done', exitCode: 0 }) }
  })
  it('重启遗留的 running 修正为结果未知，不伪造结束时间或重跑命令', async () => {
    const writer = await startTriggerRun(root, input())
    await writer.finish({ status: 'done' })
    const meta = join(root, '.fizz', 'trigger-runs', 'run-1', 'meta.json')
    await writeFile(meta, JSON.stringify({ ...input(), status: 'running', logBytes: 0, logTruncated: false }))
    const run = (await listTriggerRuns(root)).runs[0]!
    expect(run.status).toBe('interrupted')
    expect(run.finishedAt).toBeUndefined()
    expect(JSON.parse(await readFile(meta, 'utf8')).status).toBe('interrupted')
  })
  it('同 ID 不覆盖历史；路径穿越被拒绝，查询空历史不创建 .fizz', async () => {
    expect((await listTriggerRuns(root)).runs).toEqual([])
    await expect(readFile(join(root, '.fizz', '.gitignore'))).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(startTriggerRun(root, input('../escape'))).rejects.toMatchObject({ status: 400 })
    const writer = await startTriggerRun(root, input())
    await writer.finish({ status: 'done' })
    await expect(startTriggerRun(root, input())).rejects.toMatchObject({ code: 'EEXIST' })
    await expect(getTriggerRunLogs(root, '../escape')).rejects.toMatchObject({ status: 400 })
  })
  it.skipIf(process.platform === 'win32')('拒绝 .fizz、运行目录及日志文件的符号链接', async () => {
    const outside = join(root, 'outside')
    await mkdir(outside)
    await symlink(outside, join(root, '.fizz'))
    await expect(startTriggerRun(root, input())).rejects.toMatchObject({ status: 400 })
    await rm(join(root, '.fizz'))
    const writer = await startTriggerRun(root, input())
    await writer.finish({ status: 'done' })
    const log = join(root, '.fizz', 'trigger-runs', 'run-1', 'output.jsonl')
    await rm(log)
    await writeFile(join(outside, 'secret'), 'secret')
    await symlink(join(outside, 'secret'), log)
    await expect(getTriggerRunLogs(root, 'run-1')).rejects.toMatchObject({ status: 400 })
    await symlink(outside, join(root, '.fizz', 'trigger-runs', 'escape'))
    await expect(deleteTriggerRun(root, 'escape')).rejects.toMatchObject({ status: 400 })
  })
  it('列表按时间倒序分页，支持只看任务或查看工作区全部历史', async () => {
    for (let index = 0; index < 53; index++) {
      const writer = await startTriggerRun(root, { ...input(`run-${index}`, 100 + index), triggerId: index === 0 ? 'deleted-trigger' : 'trigger-1' })
      await writer.finish({ status: 'done' })
    }
    const first = await listTriggerRuns(root)
    expect(first.runs).toHaveLength(50)
    expect(first.runs[0]?.id).toBe('run-52')
    const second = await listTriggerRuns(root, undefined, first.nextCursor)
    expect(second.runs.map(run => run.id)).toEqual(['run-2', 'run-1', 'run-0'])
    expect(second.nextCursor).toBeUndefined()
    expect((await listTriggerRuns(root, 'deleted-trigger')).runs.map(run => run.id)).toEqual(['run-0'])
  })
  it('日志按记录边界分页，不重复不丢 UTF-8 输出；不接受任意字节偏移', async () => {
    const writer = await startTriggerRun(root, input())
    const text = '中文🌟\n'.repeat(8000)
    writer.append('stdout', text)
    await writer.finish({ status: 'done' })
    let offset = 0
    let result = ''
    for (let index = 0; index < 20; index++) {
      const page = await getTriggerRunLogs(root, 'run-1', offset)
      result += page.logs.map(log => log.text).join('')
      expect(page.nextOffset).toBeGreaterThan(offset)
      offset = page.nextOffset
      if (!page.hasMore) break
    }
    expect(result).toBe(text)
    await expect(getTriggerRunLogs(root, 'run-1', 2)).rejects.toMatchObject({ status: 400 })
    await expect(getTriggerRunLogs(root, 'run-1', -1)).rejects.toMatchObject({ status: 400 })
  })
  it('过量输出有界，明确记录截断，不让写队列无限膨胀', async () => {
    const writer = await startTriggerRun(root, input())
    writer.append('stdout', 'x'.repeat(TRIGGER_RUN_MAX_BYTES + 1000))
    await writer.finish({ status: 'done' })
    const page = await getTriggerRunLogs(root, 'run-1')
    expect(page.run.logTruncated).toBe(true)
    expect(page.run.logBytes).toBeLessThanOrEqual(TRIGGER_RUN_MAX_BYTES)
    expect(Buffer.byteLength(await readFile(join(root, '.fizz', 'trigger-runs', 'run-1', 'output.jsonl'), 'utf8'))).toBe(page.run.logBytes)
  })
  it('读取运行中的半条 JSONL 时等待补齐，不跳过字节或用错误边界续读', async () => {
    const writer = await startTriggerRun(root, input())
    const log = join(root, '.fizz', 'trigger-runs', 'run-1', 'output.jsonl')
    try {
      const line = JSON.stringify({ at: 1, stream: 'stdout', text: 'hello' })
      await writeFile(log, line.slice(0, 10))
      const partial = await getTriggerRunLogs(root, 'run-1')
      expect(partial.nextOffset).toBe(0)
      expect(partial.hasMore).toBe(false)
      await writeFile(log, line.slice(10) + '\n', { flag: 'a' })
      const complete = await getTriggerRunLogs(root, 'run-1', partial.nextOffset)
      expect(complete.logs[0]?.text).toBe('hello')
      expect(complete.nextOffset).toBe(Buffer.byteLength(line + '\n'))
    } finally { await writer.finish({ status: 'done' }) }
  })
  it('异常退出留下的半条日志不会使分页或下载陷入死循环', async () => {
    const writer = await startTriggerRun(root, input())
    writer.append('stdout', 'saved\n')
    await writer.finish({ status: 'done' })
    const log = join(root, '.fizz', 'trigger-runs', 'run-1', 'output.jsonl')
    await writeFile(log, '{"at":', { flag: 'a' })
    const first = await getTriggerRunLogs(root, 'run-1')
    const tail = await getTriggerRunLogs(root, 'run-1', first.nextOffset)
    expect(tail.logs).toEqual([])
    expect(tail.hasMore).toBe(false)
    expect(tail.nextOffset).toBeGreaterThan(first.nextOffset)
  })
})
