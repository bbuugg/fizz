/**
 * 防回归：权限位格式化（列表权限列 / 属性弹窗）。
 *
 * 重点是特殊位：setuid / setgid / sticky 在「有执行位」和「没执行位」时大小写不同，
 * 写反了会看起来像普通权限（`rws` 变 `rwx`），而这种错误肉眼很难发现。
 */
import { describe, expect, it } from 'vitest'
import { formatMode } from './file-mode'

describe('formatMode', () => {
  it('目录与普通文件', () => {
    expect(formatMode(0o040755)).toBe('drwxr-xr-x')
    expect(formatMode(0o100644)).toBe('-rw-r--r--')
    expect(formatMode(0o120777)).toBe('lrwxrwxrwx')
  })

  it('只有权限位时用 isDir / isLink 兜底类型字符', () => {
    expect(formatMode(0o755, true)).toBe('drwxr-xr-x')
    expect(formatMode(0o777, false, true)).toBe('lrwxrwxrwx')
    expect(formatMode(0o644)).toBe('-rw-r--r--')
  })

  it('setuid / setgid / sticky 的大小写按执行位决定', () => {
    expect(formatMode(0o104755)).toBe('-rwsr-xr-x')
    expect(formatMode(0o104645)).toBe('-rwSr--r-x')
    expect(formatMode(0o102755)).toBe('-rwxr-sr-x')
    expect(formatMode(0o102645)).toBe('-rw-r-Sr-x')
    expect(formatMode(0o041777)).toBe('drwxrwxrwt')
    expect(formatMode(0o041776)).toBe('drwxrwxrwT')
  })
})
