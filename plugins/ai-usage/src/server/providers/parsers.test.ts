/**
 * 防回归：各平台上游响应的字段名 / 单位差异（Claude utilization 百分比、Anthropic 费用 fractional cents、
 * Codex window 秒数、Copilot percent_remaining、中转站 raw quota 等）都在这里固定下来。
 */
import { describe, expect, it } from 'vitest'
import { parseClaudeUsage } from './claude-code'
import { parseCodexUsage } from './codex'
import { parseCopilotUsage } from './copilot'
import { parseGeminiQuota } from './gemini'
import { parseDeepSeek, parseMoonshot, parseOpenRouter, parseSiliconFlow } from './balance'
import { parseNewApiUser, parseOneApiToken, parseOpenAiBilling } from './relay'

describe('Claude Code', () => {
  it('解析 5 小时与每周 utilization', () => {
    const { metrics } = parseClaudeUsage({
      five_hour: { utilization: 7, resets_at: '2026-08-07T00:50:00Z' },
      seven_day: { utilization: 62, resets_at: '2026-08-10T11:00:00Z' },
      seven_day_sonnet: null
    })
    expect(metrics.map((m) => m.key)).toEqual(['claude_five_hour', 'claude_week'])
    expect(metrics[0].percent).toBe(7)
    expect(metrics[1].percent).toBe(62)
    expect(metrics[0].resetsAt).toBe(Date.parse('2026-08-07T00:50:00Z'))
  })

  it('旧响应缺失时回落到 limits 数组', () => {
    const { metrics } = parseClaudeUsage({
      limits: [
        { kind: 'session', percent: 4 },
        { kind: 'weekly', percent: 12 }
      ]
    })
    expect(metrics.map((m) => m.key)).toEqual(['claude_five_hour', 'claude_week'])
    expect(metrics[1].percent).toBe(12)
  })
})

describe('Codex', () => {
  it('解析 primary / secondary window 与 credits', () => {
    const now = 1_800_000_000_000
    const { metrics, details } = parseCodexUsage(
      {
        plan_type: 'pro',
        rate_limit: {
          primary_window: { used_percent: 42, limit_window_seconds: 18000, reset_after_seconds: 1200 },
          secondary_window: { used_percent: 18, limit_window_seconds: 604800, reset_after_seconds: 86400 }
        },
        credits: { balance: 12.5, has_credits: true }
      },
      now
    )
    expect(metrics[0].key).toBe('window_5h')
    expect(metrics[0].percent).toBe(42)
    expect(metrics[0].resetsAt).toBe(now + 1200 * 1000)
    expect(metrics[1].key).toBe('window_week')
    expect(metrics[2]).toMatchObject({ key: 'codex_credits', remaining: 12.5 })
    expect(details?.[0].value).toBe('pro')
  })

  it('兼容本地 rate_limits 的 primary / secondary 字段', () => {
    const now = 1_800_000_000_000
    const { metrics } = parseCodexUsage(
      {
        rate_limits: {
          primary: { used_percent: 10, window_minutes: 300, resets_in_seconds: 60 },
          secondary: { used_percent: 20, window_minutes: 10080 }
        }
      },
      now
    )
    expect(metrics[0].key).toBe('window_5h')
    expect(metrics[0].resetsAt).toBe(now + 60_000)
    expect(metrics[1].key).toBe('window_week')
  })
})

describe('GitHub Copilot', () => {
  it('解析 quota_snapshots 与无限额度', () => {
    const { metrics, details } = parseCopilotUsage({
      copilot_plan: 'individual_pro',
      quota_reset_date: '2026-12-31',
      quota_snapshots: {
        premium_interactions: { entitlement: 300, remaining: 150, percent_remaining: 50, unlimited: false },
        chat: { unlimited: true },
        completions: { entitlement: 2000, remaining: 2000, percent_remaining: 100 }
      }
    })
    expect(metrics[0]).toMatchObject({ key: 'copilot_premium', percent: 50, used: 150, total: 300 })
    expect(metrics[0].resetsAt).toBe(Date.parse('2026-12-31T00:00:00Z'))
    expect(metrics[1]).toMatchObject({ key: 'copilot_chat', unlimited: true })
    expect(details?.[0].value).toBe('individual_pro')
  })
})

describe('Gemini CLI', () => {
  it('remainingFraction 转已用百分比并按最紧张排序', () => {
    const { metrics } = parseGeminiQuota({
      buckets: [
        { modelId: 'gemini-2.5-flash', remainingFraction: 0.5, resetTime: '2026-12-29T00:00:00Z' },
        { modelId: 'gemini-2.5-pro', remainingFraction: 0.1 }
      ]
    })
    expect(metrics[0]).toMatchObject({ key: 'gemini_quota', name: 'gemini-2.5-pro', percent: 90 })
    expect(metrics[1]).toMatchObject({ name: 'gemini-2.5-flash', percent: 50 })
  })
})

describe('API 余额解析', () => {
  it('DeepSeek / Moonshot / SiliconFlow', () => {
    expect(
      parseDeepSeek({
        balance_infos: [{ currency: 'CNY', total_balance: '12.34', granted_balance: '2.00', topped_up_balance: '10.34' }]
      }).metrics[0]
    ).toMatchObject({ key: 'balance', remaining: 12.34, unit: '¥' })
    expect(parseMoonshot({ data: { available_balance: 8.5, voucher_balance: 1, cash_balance: 7.5 } }).metrics[0]).toMatchObject({
      key: 'balance',
      remaining: 8.5
    })
    expect(parseSiliconFlow({ data: { balance: '0.88', chargeBalance: '0.80', totalBalance: '0.88' } }).metrics[0]).toMatchObject({
      key: 'balance',
      remaining: 0.88
    })
  })

  it('OpenRouter 用 credits 计算剩余', () => {
    const data = parseOpenRouter(null, { data: { total_credits: 10, total_usage: 2.5 } })
    expect(data.metrics[0]).toMatchObject({ key: 'balance', remaining: 7.5, total: 10, used: 2.5, unit: '$' })
  })
})

describe('中转站解析', () => {
  it('OpenAI 账单接口 usage 以美分计', () => {
    const data = parseOpenAiBilling({ hard_limit_usd: 20 }, { total_usage: 250 })
    expect(data.metrics[0]).toMatchObject({ key: 'balance', total: 20, used: 2.5, remaining: 17.5, unit: '$' })
  })

  it('One-API Token 用量与无限额度', () => {
    expect(
      parseOneApiToken({ data: { total_granted: 1000, total_used: 250, total_available: 750 } }).metrics[0]
    ).toMatchObject({ key: 'quota_remaining', remaining: 750, total: 1000, used: 250 })
    expect(parseOneApiToken({ data: { unlimited_quota: true, total_used: 12 } }).metrics[0]).toMatchObject({
      key: 'quota_unlimited',
      unlimited: true
    })
  })

  it('New-API 用户信息', () => {
    expect(parseNewApiUser({ success: true, data: { quota: 700, used_quota: 300 } }).metrics[0]).toMatchObject({
      key: 'quota_remaining',
      remaining: 700,
      used: 300,
      total: 1000
    })
  })
})
