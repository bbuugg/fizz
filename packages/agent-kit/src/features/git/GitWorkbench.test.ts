/** 防回归：Git 写操作刷新历史；错误提示只显示业务消息，不把 ApiError 类型名显示给用户。 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ApiError } from '@fizz/agent-client/api'
import { errorMessage } from '../../shared/lib/stores/shared'

const workbench = readFileSync(new URL('./GitWorkbench.tsx', import.meta.url), 'utf8')
const panel = readFileSync(new URL('./GitPanel.tsx', import.meta.url), 'utf8')

it('Git 操作和加载失败的 toast 只显示错误消息，不拼接异常类型名', () => {
  const message = '分支 feature/mcp 还没合并到任何其它分支：勾上「强制删除」才会删'
  const error = new ApiError(message, 400)
  expect(String(error)).toBe(`ApiError: ${message}`)
  expect(errorMessage(error)).toBe(message)
  expect(error.name).toBe('ApiError')
  expect(error.status).toBe(400)
  expect(errorMessage('读取失败')).toBe('读取失败')
  expect(workbench).not.toContain('toast.error(String(error))')
  expect(workbench.match(/toast\.error\(errorMessage\(error\)\)/g)).toHaveLength(2)
})

it('展开贮藏只顶起提交历史，不能把贮藏排到历史前面', () => {
  const sections = workbench.slice(workbench.indexOf('const sections ='), workbench.indexOf('const changesPane ='))
  expect(sections).toMatch(/<GitHistorySection\b[\s\S]*<GitStashesSection\b/)
  expect(sections).not.toMatch(/(?:historyOpen|stashesOpen)\s*\?/)
})

describe('Git 提交历史随本地操作刷新', () => {
  it('GitWorkbench 用独立 historyRevision 驱动历史分区，并把 refreshHistory 交给本地更改面板', () => {
    expect(workbench).toContain('const contentRefreshed = refreshed + historyRevision')
    expect(workbench).toContain(
      '<GitHistorySection api={api} workspaceId={workspaceId} repo={repo} visible={visible} refreshed={contentRefreshed}'
    )
    expect(workbench).toContain('onHistoryRefresh: refreshHistory')
  })

  it('分支选择器的推送走 GitPanel 确认框（与面板推送共用强制推送勾选），不再直接执行', () => {
    expect(workbench).toContain('onPushBranch={name => transferRef.current?.pushBranch(name)}')
    expect(workbench).not.toContain("onPushBranch={name => void run({ action: 'push', branch: name })}")
    expect(panel).toContain('async function pushBranch(branch: string): Promise<void>')
    expect(panel).toContain('pushBranch: branch => void pushBranch(branch)')
    const confirmStart = panel.indexOf('async function confirmPush()')
    const confirmEnd = panel.indexOf('/**', confirmStart)
    expect(panel.slice(confirmStart, confirmEnd)).toContain('branch: target.branch')
    expect(panel.slice(confirmStart, confirmEnd)).toContain('force')
    // 确认框仍需强制推送勾选框，并显示指定分支的推送说明
    expect(panel).toContain("checked={forcePush}")
    expect(panel).toContain("t('推送分支「{branch}」？'")
  })

  it('多远端时推送与拉取都展开远端选择，拉取走 GitPanel 的统一入口', () => {
    expect(workbench).toContain("transferRef.current?.push(remote.name)")
    expect(workbench).toContain("transferRef.current?.pull(remote.name)")
    expect(panel).toContain('function pull(remote?: string): void')
    expect(panel).toContain("action: 'pull', ...(remote ? { remote } : {})")
  })

  it('本地 diff 预览把选区定位行号透传给打开文件入口，不能被包装函数吞掉', () => {
    expect(workbench).toContain('openFile={(path, line) => openWorkspaceFile(path, line)}')
    expect(workbench).toContain('requestOpenWorkspaceFile(tabKey, workspaceId, path, { viewMode: \'edit\', line })')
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
