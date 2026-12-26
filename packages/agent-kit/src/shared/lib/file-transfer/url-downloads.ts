/** URL 下载只有一份服务端任务；复用后台清单轮询，刷新后只接回仍在运行的任务。 */
import { t } from '@fizz/i18n'
import type { BackgroundTaskView } from '@fizz/contracts/agent-api'
import { dirOf, nameOf } from '@fizz/agent-kit/features/file-browser/paths'
import { useAgentStore } from '../stores/agent-store'
import { directoryChanged } from './jobs'
import { nextSpeed } from './plan'

const samples = new Map<string, number>()
export function registerDownload(id: string, path: string, startedAt = Date.now()): void {
  const store = useAgentStore.getState()
  if (store.transfers.some((task) => task.id === id)) return
  store.addTransfer({ id, source: 'url', kind: 'download', remotePath: path, name: nameOf(path),
    size: 0, done: 0, speed: 0, startedAt, status: 'active', phase: 'preparing' })
}

export function syncDownloads(tasks: BackgroundTaskView[]): void {
  const now = Date.now()
  const downloads = new Map(tasks.filter((task) => task.kind === 'file-download').map((task) => [task.id, task]))
  for (const task of downloads.values()) {
    if (task.status === 'running') registerDownload(task.id, task.detail || task.title, task.startedAt)
  }
  const store = useAgentStore.getState()
  for (const row of store.transfers) {
    if (row.source !== 'url' || row.status !== 'active') continue
    const task = downloads.get(row.id)
    if (!task) {
      // 早于创建请求的在途轮询可能还看不到它。
      if (now - row.startedAt < 10000) continue
      samples.delete(row.id)
      store.settleTransfer(row.id, 'failed', { error: t('服务端任务已不存在') })
      continue
    }
    const { done, total } = task.transferProgress ?? { done: row.done, total: row.size }
    const last = samples.get(row.id)
    samples.set(row.id, now)
    store.patchTransfer(row.id, {
      done, size: total || (task.status === 'done' ? done : 0),
      speed: last && done > row.done ? nextSpeed(row.speed, done - row.done, now - last) : 0,
      phase: row.phase === 'canceling' ? 'canceling' : task.transferProgress ? 'transferring' : 'preparing',
      canCancel: task.cancelable && row.phase !== 'canceling', name: nameOf(task.detail || task.title),
      remotePath: task.detail || row.remotePath
    })
    if (task.status === 'running') continue
    samples.delete(row.id)
    store.settleTransfer(row.id, task.status, { error: task.error })
    if (task.status === 'done') directoryChanged(dirOf(task.path || task.detail || row.remotePath))
  }
}

export async function cancelDownload(id: string): Promise<void> {
  const store = useAgentStore.getState()
  const api = store.getApi()
  if (!api) return
  store.patchTransfer(id, { phase: 'canceling', canCancel: false })
  try {
    syncDownloads((await api.cancelBackgroundTask(id)).tasks)
  } catch (err) {
    store.patchTransfer(id, { phase: 'transferring', canCancel: true })
    throw err
  }
}
