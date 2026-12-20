/** 防回归：任务持久化屏障必须暴露磁盘错误，且不能毒化后续写盘队列；不写真实用户目录。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ writeFile: vi.fn(), rename: vi.fn() }))
vi.mock('node:fs', async importOriginal => ({
  ...(await importOriginal<typeof import('node:fs')>()),
  promises: { ...(await importOriginal<typeof import('node:fs')>()).promises, ...io },
}))

import { JsonStore, type SecretBox } from './store'

beforeEach(() => {
  io.writeFile.mockReset().mockResolvedValue(undefined)
  io.rename.mockReset().mockResolvedValue(undefined)
})

describe('core durable write barrier', () => {
  it('propagates a failed write and recovers the serial queue for retry', async () => {
    const store = new JsonStore({} as SecretBox, '/virtual')
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      io.writeFile.mockRejectedValueOnce(new Error('disk full'))
      await expect(store.flushCore()).rejects.toThrow('disk full')
      await expect(store.flushCore()).resolves.toBeUndefined()
      expect(io.rename).toHaveBeenCalledOnce()
    } finally { consoleError.mockRestore() }
  })
  it('waits for rename and propagates commit failures', async () => {
    const store = new JsonStore({} as SecretBox, '/virtual')
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      io.rename.mockRejectedValueOnce(new Error('rename denied'))
      await expect(store.flushCore()).rejects.toThrow('rename denied')
    } finally { consoleError.mockRestore() }
  })
})
