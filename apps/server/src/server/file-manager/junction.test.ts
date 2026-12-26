/** 防止把普通目录符号链接当目录联接，或在查询失败时泄漏 FindFirstFileW 句柄。 */
import { describe, expect, it, vi } from 'vitest'
import { queryJunction } from './junction'

describe('Windows 重解析点类型', () => {
  it.each([
    [0xa0000003, 7, true], [0xa000000c, 7, false], [0xa0000003, -1, false]
  ] as const)('标记 %i，句柄 %i', async (tag, handle, expected) => {
    const close = vi.fn()
    const result = await queryJunction('C:\\alias', {
      find: async (_, data) => {
        data.writeUInt32LE(0x410, 0)
        data.writeUInt32LE(tag, 36)
        return handle
      }, close
    })
    expect(result).toBe(expected)
    expect(close).toHaveBeenCalledTimes(handle === -1 ? 0 : 1)
  })
})
