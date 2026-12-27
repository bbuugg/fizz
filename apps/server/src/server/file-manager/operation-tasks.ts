/**
 * 文件管理器耗时操作统一托管为全局后台任务。
 * 每批只登记一条，服务端串行执行；请求断开与面板卸载都不取消。
 * 磁盘动作不支持安全地强制中断：取消等待当前项收场，再停止后续项，不假装回滚。
 */
import { basename } from 'node:path'
import type { FmOperationTaskInput, FmOpInput, FmTaskOperation } from '@fizz/contracts/agent-api'
import { getBackgroundTask, startBackgroundTask } from '../background-tasks'
import { runOp } from './ops'
import { validateExtractOptions } from './archive-paths'
import { assertEntryName } from './paths'

const labels: Record<FmTaskOperation['op'], string> = {
  copy: '复制', move: '移动', trash: '移到回收站', delete: '永久删除',
  batchRename: '批量重命名', compress: '压缩', extract: '解压',
  restore: '还原', deleteTrash: '彻底删除', emptyTrash: '清空回收站'
}
const text = (v: unknown): v is string => typeof v === 'string' && !!v.trim() && v.length <= 32_768
const paths = (v: unknown): v is string[] => Array.isArray(v) && v.length > 0 && v.length <= 10_000 && v.every(text)

/** 不信任客户端的类型断言；登记前校验整个批次，拒绝写文本等非后台动作。 */
export function validateFileOperationTask(value: unknown): FmOperationTaskInput {
  const invalid = () => new Error('请求体不是合法的文件后台任务')
  if (!value || typeof value !== 'object') throw invalid()
  const input = value as Record<string, unknown>
  if (!text(input.taskId) || input.taskId.length > 200 || !Array.isArray(input.operations)
    || !input.operations.length || input.operations.length > 10_000) throw invalid()
  let count = 0
  for (const raw of input.operations) {
    if (!raw || typeof raw !== 'object') throw invalid()
    const op = raw as Record<string, unknown>
    let valid = false
    switch (op.op) {
      case 'copy': case 'move': valid = text(op.path) && text(op.to); break
      case 'extract':
        valid = text(op.path) && text(op.to)
        validateExtractOptions({ files: op.files as string[] | undefined, stripPrefix: op.stripPrefix as string | undefined })
        break
      case 'trash': case 'delete': valid = text(op.path); break
      case 'restore': case 'deleteTrash': valid = text(op.id); break
      case 'batchRename': valid = paths(op.paths) && text(op.base); break
      case 'compress': valid = paths(op.paths) && text(op.to); break
      case 'emptyTrash': valid = true; break
    }
    if (!valid) throw invalid()
    count += Array.isArray(op.paths) ? op.paths.length : 1
    if (count > 10_000) throw invalid()
  }
  return value as FmOperationTaskInput
}

/** 批量重命名拆成单项，保留原编号；其他动作沿用现有领域语义。 */
function expandOperations(operations: FmTaskOperation[]): FmOpInput[] {
  const out: FmOpInput[] = []
  for (const op of operations) {
    if (op.op === 'batchRename') {
      const base = assertEntryName(op.base)
      for (const [index, path] of op.paths.entries()) {
        const name = basename(path)
        const dot = name.lastIndexOf('.')
        out.push({ op: 'rename', path, name: `${base} (${index + 1})${dot > 0 ? name.slice(dot) : ''}` })
      }
    } else out.push(op)
  }
  return out
}

export function startFileOperationTask(input: FmOperationTaskInput) {
  const previous = getBackgroundTask(input.taskId.trim())
  if (previous) {
    if (previous.view().kind !== 'file-operation') throw new Error('任务 id 已被其他任务占用')
    return previous
  }
  const first = input.operations[0]
  const title = input.operations.every(op => op.op === first.op) ? labels[first.op] : '文件操作'
  return startBackgroundTask({
    id: input.taskId,
    kind: 'file-operation',
    title,
    detail: 'path' in first ? first.path : 'paths' in first ? first.paths[0] : undefined,
    run: async (signal, log, report) => {
      log(`${title}：取消会等待当前操作清理后结束；已完成的操作不会回滚。`)
      signal.throwIfAborted()
      const operations = expandOperations(input.operations)
      let ok = 0
      let failed = 0
      let firstError = ''
      report(0, operations.length)
      for (const [index, op] of operations.entries()) {
        if (signal.aborted) break
        const target = 'path' in op ? op.path : 'paths' in op ? op.paths.join('、') : 'id' in op ? op.id : ''
        log(`[${index + 1}/${operations.length}] ${op.op} ${target}${'to' in op ? ` → ${op.to}` : ''}`)
        try {
          const result = await runOp(op, { signal, log })
          ok++
          if (result.skipped) log(`跳过 ${result.skipped} 项：太大或超数量上限`, 'warn')
          if (result.message) log(result.message)
        } catch (err) {
          if (signal.aborted) break
          const message = err instanceof Error ? err.message : String(err)
          failed++
          firstError ||= message
          log(`失败 ${target}：${message}`, 'error')
        }
        report(index + 1, operations.length)
      }
      const result = `已完成 ${ok} 项，失败 ${failed} 项，未执行 ${operations.length - ok - failed} 项`
      log(result)
      return {
        status: signal.aborted ? 'canceled' : failed ? 'failed' : 'done',
        ...(failed ? { error: `${result}：${firstError}` } : {}),
        result
      }
    }
  })
}
