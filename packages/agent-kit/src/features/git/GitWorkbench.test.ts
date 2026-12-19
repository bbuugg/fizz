/** 防回归：Git 面板拉取 / 提交 / 重置后必须通知外层重新拉取提交历史（此前 pull 只刷改动列表，历史停在旧快照）。 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const workbench = readFileSync(new URL('./GitWorkbench.tsx', import.meta.url), 'utf8')
const panel = readFileSync(new URL('./GitPanel.tsx', import.meta.url), 'utf8')

describe('Git 提交历史随本地操作刷新', () => {
  it('GitWorkbench 用独立 historyRevision 驱动历史分区，并把 refreshHistory 交给本地更改面板', () => {
    expect(workbench).toContain('const contentRefreshed = refreshed + historyRevision')
    expect(workbench).toContain(
      '<GitHistorySection api={api} workspaceId={workspaceId} repo={repo} visible={visible} refreshed={contentRefreshed}'
    )
    expect(workbench).toContain('onHistoryRefresh: refreshHistory')
  })

  it('GitPanel 的写操作 run 与重置在本地刷新后通知外层刷新历史', () => {
    const runStart = panel.indexOf('async function run(')
    const runEnd = panel.indexOf('function toggleFile', runStart)
    expect(runStart).toBeGreaterThan(0)
    expect(panel.slice(runStart, runEnd)).toContain('onHistoryRefreshRef.current?.()')

    const resetStart = panel.indexOf('async function confirmReset()')
    const resetEnd = panel.indexOf('async function rollbackListed', resetStart)
    expect(resetStart).toBeGreaterThan(0)
    expect(panel.slice(resetStart, resetEnd)).toContain('onHistoryRefreshRef.current?.()')
  })
})
