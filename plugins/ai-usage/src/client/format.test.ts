/**
 * 防回归：状态栏摘要取「最紧张额度」，以及错误文案在缺少 detail 时不残留占位符。
 */
import { describe, expect, it } from 'vitest'
import { messages } from '../locales'
import {
  formatCompact,
  formatCurrency,
  formatError,
  metricLabel,
  metricPercent,
  metricValue,
  summaryForSnapshot
} from './format'

const t = (key: string, vars?: Record<string, string | number>) => {
  const template = (messages.zh as Record<string, string>)[key] ?? key
  if (!vars) return template
  return template.replace(/\{(\w+)\}/g, (match, name: string) => (name in vars ? String(vars[name]) : match))
}

describe('format', () => {
  it('金额 / Token 紧凑格式', () => {
    expect(formatCurrency(12.345, '¥')).toBe('¥12.35')
    expect(formatCurrency(0.0123, '$')).toBe('$0.0123')
    expect(formatCompact(1234)).toBe('1.2K')
    expect(formatCompact(2_500_000)).toBe('2.5M')
  })

  it('指标取值与百分比', () => {
    expect(metricValue({ key: 'balance', remaining: 12.5, format: 'currency', unit: '¥' }, t)).toBe('¥12.50')
    expect(metricValue({ key: 'claude_week', percent: 33, format: 'percent' }, t)).toBe('33%')
    expect(metricValue({ key: 'quota_unlimited', unlimited: true }, t)).toBe('无限')
    expect(metricPercent({ key: 'x', used: 25, total: 100 })).toBe(25)
    expect(metricLabel({ key: 'window_5h' }, t)).toBe('5 小时额度')
  })

  it('错误文案缺少 detail 时不残留占位符', () => {
    expect(formatError({ key: 'err_missing_credentials', detail: '~/.claude/x' }, t)).toBe('未找到登录凭据：~/.claude/x')
    expect(formatError({ key: 'err_missing_credentials' }, t)).toBe('未找到登录凭据')
    expect(formatError({ key: 'err_expired_credentials' }, t)).toBe('登录凭据已过期，请重新登录')
    expect(formatError({ key: 'err_gemini_quota' }, t)).toBe('Gemini CLI 配额接口不可用，可能需要 Code Assist 订阅')
  })

  it('状态栏摘要取最高已用百分比', () => {
    const summary = summaryForSnapshot(
      {
        fetchedAt: 1,
        refreshIntervalMs: 300_000,
        providers: [
          {
            id: 'claude-code',
            name: 'Claude Code',
            kind: 'quota',
            status: 'ok',
            metrics: [
              { key: 'claude_five_hour', percent: 7, format: 'percent' },
              { key: 'claude_week', percent: 62, format: 'percent' }
            ],
            updatedAt: 1
          }
        ]
      },
      t
    )
    expect(summary).toBe('62%')
  })

  it('本地缓存命中率不当作额度占用，回落显示今日 Token', () => {
    const summary = summaryForSnapshot(
      {
        fetchedAt: 1,
        refreshIntervalMs: 300_000,
        providers: [
          {
            id: 'local',
            name: 'Fizz 本地用量',
            kind: 'local',
            status: 'ok',
            metrics: [
              { key: 'today_tokens', used: 1500, format: 'tokens' },
              { key: 'cache_hit', percent: 92, format: 'percent' }
            ],
            updatedAt: 1
          }
        ]
      },
      t
    )
    expect(summary).toBe('1.5K')
  })
})
