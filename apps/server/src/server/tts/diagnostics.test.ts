/** 防回归：跨进程压平的网络错误、AggregateError 和 URL 密钥不能丢失诊断或泄漏凭据。 */
import { describe, expect, it } from 'vitest'
import { ttsDiagnostic } from './diagnostics'

describe('ttsDiagnostic', () => {
  it('展开 AggregateError 子错误与循环 cause，输出有界', () => {
    const cause = Object.assign(new Error('lookup failed'), { code: 'ENOTFOUND', hostname: 'example.test' })
    const error = new AggregateError([cause], '')
    error.cause = error
    const detail = ttsDiagnostic(error)
    expect(detail).toContain('ENOTFOUND')
    expect(detail).toContain('example.test')
    expect(detail.length).toBeLessThanOrEqual(12000)
  })
  it('隐藏 URL 所有查询值、用户凭据、authorization 和合成正文', () => {
    const detail = ttsDiagnostic(new Error('wss://user:password@host/path?foo=private&token=secret Authorization: Bearer abc said hello world'), 'hello world')
    for (const secret of ['user:password', 'foo=private', 'token=secret', 'Bearer abc', 'hello world']) expect(detail).not.toContain(secret)
  })
  it('空错误也有非空说明', () => {
    expect(ttsDiagnostic('')).toBe('上游未提供错误说明')
    expect(ttsDiagnostic({})).toBe('上游未提供错误说明')
  })
})
