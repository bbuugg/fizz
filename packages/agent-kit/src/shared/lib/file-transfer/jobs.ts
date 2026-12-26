/** 普通文件传输的执行现场。仅任务快照进 store，文件、取消句柄和重试闭包都留在这里。 */
import { t } from '@fizz/i18n'
import { getAgentHostOrNull } from '@fizz/agent-client/host'
import type { DownloadFileOptions } from '@fizz/agent-client/download-file'
import { useAgentStore } from '../stores/agent-store'
import type { TransferTask } from '../stores/slices/transfer'
import { nextSpeed } from './plan'
import { createSink } from './sink'

export interface Job {
  source: 'file-manager' | 'workspace'
  kind: TransferTask['kind']
  name: string
  remotePath: string
  hostLabel?: string
  batchId?: string
  size?: number
  canCancel?: boolean
  retry?: boolean
  /** 由发起者接管的交互（如工作区同名确认）不应留下失败记录。 */
  needsConfirmation?: (error: unknown) => boolean
  run: (signal: AbortSignal, report: (done: number, total?: number) => void) => Promise<void | { localPath?: string; handedOff?: boolean }>
}

let seq = 0
export function transferId(): string {
  return `transfer-${globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${++seq}`}`
}

const controllers = new Map<string, AbortController>()
// 终态快照清除或被 100 条上限淘汰后，关联文件也可以释放。
const retries = new WeakMap<TransferTask, Job>()
const changes = new Set<(path: string) => void>()
export function onDirectoryChanged(callback: (path: string) => void): () => void {
  changes.add(callback)
  return () => { changes.delete(callback) }
}
export function directoryChanged(path: string): void {
  changes.forEach((notify) => notify(path))
}

/** 每方向两个槽位。排队期间取消不必等待其他文件结束。 */
function queue() {
  let running = 0
  const waiting = new Set<() => void>()
  function pump() {
    while (running < 2 && waiting.size) {
      const next = waiting.values().next().value!
      waiting.delete(next)
      running++
      next()
    }
  }
  return (signal: AbortSignal, run: () => Promise<void>) => new Promise<void>((resolve, reject) => {
    const cancel = () => { if (waiting.delete(start)) reject(signal.reason) }
    function start() {
      signal.removeEventListener('abort', cancel)
      void run().then(resolve, reject).finally(() => { running--; pump() })
    }
    waiting.add(start)
    signal.addEventListener('abort', cancel, { once: true })
    pump()
  })
}
const queues = { upload: queue(), download: queue() }

export async function runTransfer(job: Job): Promise<'done' | 'canceled'> {
  const id = transferId()
  const { run, retry, needsConfirmation, ...meta } = job
  const store = useAgentStore.getState()
  const controller = new AbortController()
  const { signal } = controller
  controllers.set(id, controller)
  store.addTransfer({ ...meta, id, status: 'active', phase: 'queued', startedAt: Date.now(), size: job.size ?? 0, done: 0, speed: 0 })
  let done = 0, size = job.size ?? 0
  try {
    await queues[job.kind](signal, async () => {
      store.patchTransfer(id, { phase: 'preparing', canCancel: job.canCancel !== false })
      let last = Date.now(), sampled = 0, speed = 0
      const result = await run(signal, (bytes, total) => {
        if (signal.aborted) return
        done = bytes
        const first = !size && !!total
        if (total) size = total
        const now = Date.now()
        if (!first && now - last < 200) return
        speed = nextSpeed(speed, done - sampled, now - last)
        last = now
        sampled = done
        store.patchTransfer(id, { done, size, speed, phase: 'transferring' })
      })
      // 已经提交成功的最后一片不能再当作取消，更不能删除完整文件。
      store.patchTransfer(id, { done: done || size, size: done || size, handedOff: result?.handedOff })
      store.settleTransfer(id, 'done', { localPath: result?.localPath })
    })
    return 'done'
  } catch (err) {
    if (needsConfirmation?.(err)) {
      store.removeTransfer(id)
      throw err
    }
    const canceled = signal.aborted || (err instanceof DOMException && err.name === 'AbortError')
    store.patchTransfer(id, { done, size, canRetry: retry !== false })
    store.settleTransfer(id, canceled ? 'canceled' : 'failed', canceled ? {} : { error: err instanceof Error ? err.message : String(err) })
    const row = useAgentStore.getState().transfers.find((t) => t.id === id)
    if (row?.canRetry) retries.set(row, job)
    if (canceled) return 'canceled'
    throw err
  } finally {
    controllers.delete(id)
  }
}

export function retryTransfer(task: TransferTask): void {
  const job = retries.get(task)
  if (!job) return
  retries.delete(task)
  useAgentStore.getState().removeTransfer(task.id)
  void runTransfer(job).catch(() => undefined) // 失败详情已写入新行
}

export function cancelJob(id: string): void {
  const controller = controllers.get(id)
  if (!controller) return
  useAgentStore.getState().patchTransfer(id, { phase: 'canceling', canCancel: false })
  controller.abort()
}

/** 桌面使用宿主逐片落盘；浏览器由下载器触发保存，不把触发保存说成已落盘。 */
export function downloadJob(
  meta: Pick<Job, 'name' | 'remotePath' | 'source' | 'hostLabel' | 'batchId'>,
  fetchFile: (options: Pick<DownloadFileOptions, 'signal' | 'onProgress' | 'write'>) => Promise<void>
) {
  return runTransfer({ ...meta, kind: 'download', run: async (signal, onProgress) => {
    const host = getAgentHostOrNull()
    const desktop = !!(host?.fileAskSavePath && host.fileSaveChunk && host.fileFinishSave)
    const sink = desktop ? await createSink(meta.name) : null
    if (desktop && !sink) throw new DOMException('Canceled', 'AbortError')
    // 在本机管理器里另存时，不允许用源路径本身作为逐块覆盖的落点。
    try {
      if (meta.source === 'file-manager' && sink?.localPath === meta.remotePath) {
        throw new Error(t('请选择不同于源文件的保存路径'))
      }
      signal.throwIfAborted()
      await fetchFile({ signal, onProgress, write: sink?.write })
      signal.throwIfAborted()
      await sink?.close()
      return { localPath: sink?.localPath ?? undefined, handedOff: !sink }
    } catch (err) {
      await sink?.abort().catch(() => undefined)
      throw err
    }
  } })
}
