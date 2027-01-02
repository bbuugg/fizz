/** 防回归：提交元信息保持兼容；详情读取失败只发 toast，不在提交列表嵌入长错误，失效请求不提示。 */
import { readFileSync } from 'node:fs'
import { createElement, useEffect, useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { setLanguage } from '@fizz/i18n'
import type { GitCommit, GitCommitDiffResult } from '@fizz/workspace/git'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { CommitHoverCard } from './CommitHoverCard'
import { commitMessageText, GitHistory } from './GitHistory'

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

vi.mock('react', async (importOriginal) => {
  const react = await importOriginal<typeof import('react')>()
  return { ...react, useState: vi.fn(react.useState), useEffect: vi.fn(react.useEffect) }
})

const commit = {
  hash: 'a'.repeat(40),
  short: 'aaaaaaa',
  subject: '修复加载提示',
  author: 'Test Author',
  date: new Date(2026, 10, 8, 9, 7, 5).toISOString()
}

function renderHistory({
  date = commit.date,
  expanded = true,
  loading = false,
  commitOverrides = {},
  detailOverrides = {},
  noDetail = false,
  api = null
}: {
  date?: string
  expanded?: boolean
  loading?: boolean
  commitOverrides?: Partial<GitCommit>
  detailOverrides?: Partial<GitCommitDiffResult>
  noDetail?: boolean
  api?: AgentApp['api']
} = {}) {
  const item = { ...commit, date, ...commitOverrides }
  // Node 下不驱动 DOM：只控制历史区 / 指定提交的展开态，其余组件仍使用真实 React hooks。
  vi.mocked(useState)
    .mockImplementationOnce(() => [true, vi.fn()])
    .mockImplementationOnce(() => [expanded ? commit.hash : null, vi.fn()])
    .mockImplementationOnce(() => [noDetail ? null : { ...item, files: [], diff: '', ...detailOverrides }, vi.fn()])
    .mockImplementationOnce(() => [loading, vi.fn()])
  return renderToStaticMarkup(
    createElement(GitHistory, {
      app: { api } as unknown as AgentApp,
      workspaceId: 'workspace',
      commits: [item],
      busy: false,
      hasMore: false,
      loadingMore: false,
      onLoadMore: vi.fn(),
      onCheckout: vi.fn(),
      onReset: vi.fn(),
      treeView: true
    })
  )
}

beforeEach(() => {
  vi.mocked(useState).mockClear()
  vi.mocked(useEffect).mockClear()
  vi.mocked(toast.error).mockClear()
  setLanguage('zh')
})

describe('GitHistory commit time', () => {
  it('展开提交后直接显示到秒的本地时间，空提交也能查看', () => {
    const html = renderHistory()
    expect(html).toContain('提交时间（本地）：')
    expect(html).toContain('2026-11-08 09:07:05</time>')
    expect(html).toContain(`<time dateTime="${commit.date}"`)
  })

  it('详情加载不影响查看时间', () => {
    const html = renderHistory({ loading: true })
    expect(html).toContain('2026-11-08 09:07:05</time>')
    expect(html).toContain('读取这次提交…')
    expect(html.indexOf('</time>')).toBeLessThan(html.indexOf('读取这次提交…'))
  })

  it('无法解析历史时间时保留原始值，不展示 NaN 或无效的 dateTime', () => {
    const html = renderHistory({ date: 'legacy-date' })
    expect(html).toContain('提交时间（本地）：')
    expect(html).toContain('legacy-date')
    expect(html).not.toContain('NaN')
    expect(html).not.toContain('dateTime="legacy-date"')
  })

  it('无时间或提交收起时不增加元信息行', () => {
    expect(renderHistory({ date: '' })).not.toContain('<time')
    expect(renderHistory({ expanded: false })).not.toContain('<time')
  })

  it('英文界面翻译提交时间标签', () => {
    setLanguage('en')
    const html = renderHistory()
    expect(html).toContain('Commit time (local):')
    expect(html).toContain('2026-11-08 09:07:05</time>')
  })
})

describe('GitHistory 读取错误通知', () => {
  const message = "fatal: unable to access 'https://github.com/bbuugg/fizz.git/': Couldn't connect to server\nfatal: could not fetch from promisor remote"

  it('不把读取错误嵌入提交详情，列表元信息仍可查看', () => {
    const html = renderHistory({ noDetail: true })
    expect(html).not.toContain('读取失败：')
    expect(html).not.toContain('promisor remote')
    expect(html).toContain('完整哈希：')
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('当前详情请求失败时只触发一次 toast，保留原始错误', async () => {
    const gitCommit = vi.fn().mockRejectedValue(new Error(message))
    renderHistory({ api: { gitCommit } as unknown as AgentApp['api'], noDetail: true })
    const effect = vi.mocked(useEffect).mock.calls.find(([, deps]) => deps?.includes('workspace'))![0]
    const cleanup = effect()
    await vi.waitFor(() => expect(toast.error).toHaveBeenCalledOnce())
    expect(toast.error).toHaveBeenCalledWith(`读取失败：${message}`)
    expect(gitCommit).toHaveBeenCalledWith('workspace', commit.hash, undefined)
    cleanup?.()
  })

  it('收起、切换提交或卸载后的过期请求不再弹 toast', async () => {
    let reject!: (reason: unknown) => void
    const pending = new Promise<never>((_, fail) => { reject = fail })
    renderHistory({ api: { gitCommit: vi.fn(() => pending) } as unknown as AgentApp['api'], noDetail: true })
    const effect = vi.mocked(useEffect).mock.calls.find(([, deps]) => deps?.includes('workspace'))![0]
    const cleanup = effect()
    cleanup?.()
    reject(new Error(message))
    await pending.catch(() => undefined)
    await Promise.resolve()
    expect(toast.error).not.toHaveBeenCalled()
  })
})

describe('GitHistory commit metadata', () => {
  it.each([{ loading: true }, { noDetail: true }])('详情未就绪时也能直接查看列表里的身份、哈希及完整标题：%j', (state) => {
    const html = renderHistory({ ...state, commitOverrides: { authorEmail: 'author@example.com' } })
    expect(html).toContain('作者：')
    expect(html).toContain('Test Author &lt;author@example.com&gt;')
    expect(html).toContain('完整哈希：')
    expect(html).toContain(commit.hash)
    expect(html).toContain('提交信息：')
  })

  it('补齐详情身份与多行说明，按纯文本展示而非 HTML', () => {
    const html = renderHistory({ detailOverrides: {
      authorEmail: 'author@example.com', committer: 'Release Bot', committerEmail: 'bot@example.com',
      body: '第一段\n\n<script>alert(1)</script>\nSigned-off-by: Test Author'
    } })
    expect(html).toContain('Test Author &lt;author@example.com&gt;')
    expect(html).toContain('提交者：')
    expect(html).toContain('Release Bot &lt;bot@example.com&gt;')
    expect(html).toContain('第一段\n\n&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(html).not.toContain('<script>')
    expect(html).toContain('whitespace-pre-wrap')
    expect(html).toContain('break-all')
  })

  it('区分作者时间与实际提交时间；同人、同一时刻不重复展示', () => {
    const committedDate = new Date(2026, 10, 9, 10, 8, 6).toISOString()
    const html = renderHistory({ commitOverrides: { committedDate }, detailOverrides: { committer: commit.author } })
    expect(html).toContain('2026-11-09 10:08:06</time>')
    expect(html).toContain('作者时间（本地）：')
    expect(html).toContain('2026-11-08 09:07:05</time>')
    expect(html).not.toContain('提交者：')
    expect(renderHistory({ commitOverrides: { committedDate: commit.date } })).not.toContain('作者时间（本地）：')
    expect(renderHistory({ commitOverrides: { date: '2026-11-08T09:07:05+08:00', committedDate: '2026-11-08T01:07:05Z' } })).not.toContain('作者时间（本地）：')
  })

  it('邮箱不同也显示提交者；无姓名时仍展示邮箱，不生成 undefined', () => {
    const html = renderHistory({ detailOverrides: { authorEmail: 'author@example.com', committer: commit.author, committerEmail: 'other@example.com' } })
    expect(html).toContain('提交者：')
    expect(html).toContain('other@example.com')
    const emailOnly = renderHistory({ commitOverrides: { author: '', authorEmail: 'author@example.com' } })
    expect(emailOnly).toContain('作者：')
    expect(emailOnly).toContain('author@example.com')
    expect(emailOnly).not.toContain('undefined')
  })

  it('汇总文件数和文本增删，二进制单独计数，不谎报空提交 / 纯合并的统计', () => {
    const html = renderHistory({ detailOverrides: { files: [
      { path: 'a.ts', status: 'M', insertions: 4, deletions: 2, binary: false },
      { path: 'b.ts', status: 'A', insertions: 3, deletions: 0, binary: false },
      { path: 'image.png', status: 'A', insertions: 0, deletions: 0, binary: true }
    ] } })
    expect(html).toContain('变更：3 个文件')
    expect(html).toContain('新增 7 行')
    expect(html).toContain('删除 2 行')
    expect(html).toContain('二进制文件：1 个')
    expect(renderHistory()).not.toContain('变更：0 个文件')
    const binaryOnly = renderHistory({ detailOverrides: { files: [{ path: 'image.png', status: 'A', insertions: 0, deletions: 0, binary: true }] } })
    expect(binaryOnly).toContain('二进制文件：1 个')
    expect(binaryOnly).not.toContain('新增 0 行')
  })

  it('忽略上一次提交的陈旧详情，不把说明或统计挂到另一条提交上', () => {
    const html = renderHistory({ detailOverrides: { hash: 'b'.repeat(40), body: '上一条提交正文', authorEmail: 'old@example.com' } })
    expect(html).not.toContain('上一条提交正文')
    expect(html).not.toContain('old@example.com')
  })

  it('收起时不显示元信息，英文标签完整翻译', () => {
    expect(renderHistory({ expanded: false })).not.toContain('完整哈希：')
    setLanguage('en')
    const html = renderHistory({ detailOverrides: { committer: 'Release Bot', body: 'Body' } })
    for (const label of ['Author:', 'Committer:', 'Full hash:', 'Commit message:']) expect(html).toContain(label)
  })

  it('复制信息使用完整标题加正文；兼容没有正文的旧接口', () => {
    expect(commitMessageText({ subject: '标题', body: '说明\n\n附注\n' })).toBe('标题\n\n说明\n\n附注\n')
    expect(commitMessageText({ subject: '标题' })).toBe('标题')
    expect(commitMessageText({ subject: '', body: '说明' })).toBe('说明')
  })
})

describe('GitHistory 悬停详情卡', () => {
  it('只凭列表元信息就能展示完整标题、作者 / 提交者、双时间、完整哈希与 refs', () => {
    const committedDate = new Date(2026, 10, 9, 10, 8, 6).toISOString()
    const html = renderToStaticMarkup(
      createElement(CommitHoverCard, {
        commit: {
          ...commit,
          authorEmail: 'author@example.com',
          committedDate,
          committer: 'Release Bot',
          committerEmail: 'bot@example.com',
          refs: ['HEAD -> main', 'origin/main']
        },
        detail: null
      })
    )
    expect(html).toContain('修复加载提示')
    expect(html).toContain('Test Author &lt;author@example.com&gt;')
    expect(html).toContain('提交者：Release Bot &lt;bot@example.com&gt;')
    expect(html).toContain(commit.hash)
    expect(html).toContain('HEAD -&gt; main')
    expect(html).toContain('origin/main')
    expect(html).toContain('提交时间（本地）：')
    expect(html).toContain('2026-11-09 10:08:06</time>')
    expect(html).toContain('作者时间（本地）：')
    expect(html).toContain('2026-11-08 09:07:05</time>')
  })

  it('详情已缓存时补上提交者、正文与变更统计，且按纯文本展示', () => {
    const html = renderToStaticMarkup(
      createElement(CommitHoverCard, {
        commit: { ...commit, authorEmail: 'author@example.com' },
        detail: {
          ...commit,
          committer: 'Release Bot',
          committerEmail: 'bot@example.com',
          body: '第一段\n\n<script>alert(1)</script>',
          files: [
            { path: 'a.ts', status: 'M', insertions: 4, deletions: 2, binary: false },
            { path: 'image.png', status: 'A', insertions: 0, deletions: 0, binary: true }
          ],
          diff: ''
        }
      })
    )
    expect(html).toContain('Release Bot &lt;bot@example.com&gt;')
    expect(html).toContain('第一段\n\n&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(html).not.toContain('<script>')
    expect(html).toContain('变更：2 个文件')
    expect(html).toContain('新增 4 行')
    expect(html).toContain('删除 2 行')
    expect(html).toContain('二进制文件：1 个')
  })

  it('历史提交行用 HoverCard 包住，保留右键菜单与热延迟', () => {
    const source = readFileSync(new URL('./GitHistory.tsx', import.meta.url), 'utf8')
    expect(source).toContain('<HoverCard')
    expect(source).toContain('openDelay={hoverCardWarm ? 0 : HOVER_CARD_OPEN_DELAY}')
    expect(source).toContain('side="right"')
    expect(source).toContain('<CommitHoverCard commit={c} detail={hoverDetail} />')
    expect(source).toContain('<ContextMenu>')
  })
})

describe('GitHistory loading indent', () => {
  it('读取提示沿用详情首行的两层 pl-5 缩进，保留原来的右内边距', () => {
    const source = readFileSync(new URL('./GitHistory.tsx', import.meta.url), 'utf8')
    const loadingRow = source.match(
      /<div className="([^"]+)">\s*<Loader2[^>]*\/>\s*\{t\('读取这次提交…'\)\}/
    )

    expect(loadingRow).not.toBeNull()
    const classes = loadingRow![1].split(/\s+/)
    // 详情容器 pl-5 + 根文件 / 目录行 changeTreeIndent(0) 的 pl-5 = pl-10。
    expect(classes).toContain('pl-10')
    expect(classes).toContain('pr-2')
    expect(classes).not.toContain('px-2')
  })
})
