/** 防回归：提交时间可在触屏直接查看，详情加载中也可见；加载提示与首行内容缩进一致。 */
import { readFileSync } from 'node:fs'
import { createElement, useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { setLanguage } from '@fizz/i18n'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { GitHistory } from './GitHistory'

vi.mock('react', async (importOriginal) => {
  const react = await importOriginal<typeof import('react')>()
  return { ...react, useState: vi.fn(react.useState) }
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
  error = null
}: {
  date?: string
  expanded?: boolean
  loading?: boolean
  error?: string | null
} = {}) {
  // Node 下不驱动 DOM：只控制历史区 / 指定提交的展开态，其余组件仍使用真实 React hooks。
  vi.mocked(useState)
    .mockImplementationOnce(() => [true, vi.fn()])
    .mockImplementationOnce(() => [expanded ? commit.hash : null, vi.fn()])
    .mockImplementationOnce(() => [{ ...commit, date, files: [], diff: '' }, vi.fn()])
    .mockImplementationOnce(() => [loading, vi.fn()])
    .mockImplementationOnce(() => [error, vi.fn()])
  return renderToStaticMarkup(
    createElement(GitHistory, {
      app: { api: null } as unknown as AgentApp,
      workspaceId: 'workspace',
      commits: [{ ...commit, date }],
      busy: false,
      hasMore: false,
      loadingMore: false,
      onLoadMore: vi.fn(),
      onCheckout: vi.fn(),
      treeView: true
    })
  )
}

beforeEach(() => {
  vi.mocked(useState).mockClear()
  setLanguage('zh')
})

describe('GitHistory commit time', () => {
  it('展开提交后直接显示到秒的本地时间，空提交也能查看', () => {
    const html = renderHistory()
    expect(html).toContain('提交时间（本地）：2026-11-08 09:07:05')
    expect(html).toContain(`<time dateTime="${commit.date}"`)
  })

  it.each([
    { loading: true, error: null, text: '读取这次提交…' },
    { loading: false, error: '网络错误', text: '读取失败：网络错误' }
  ])('详情状态 $text 不影响查看时间', ({ loading, error, text }) => {
    const html = renderHistory({ loading, error })
    expect(html).toContain('提交时间（本地）：2026-11-08 09:07:05')
    expect(html).toContain(text)
    expect(html.indexOf('</time>')).toBeLessThan(html.indexOf(text))
  })

  it('无法解析历史时间时保留原始值，不展示 NaN 或无效的 dateTime', () => {
    const html = renderHistory({ date: 'legacy-date' })
    expect(html).toContain('提交时间（本地）：legacy-date')
    expect(html).not.toContain('NaN')
    expect(html).not.toContain('dateTime="legacy-date"')
  })

  it('无时间或提交收起时不增加元信息行', () => {
    expect(renderHistory({ date: '' })).not.toContain('<time')
    expect(renderHistory({ expanded: false })).not.toContain('<time')
  })

  it('英文界面翻译提交时间标签', () => {
    setLanguage('en')
    expect(renderHistory()).toContain('Commit time (local): 2026-11-08 09:07:05')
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
