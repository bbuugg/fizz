/** 防回归：显式配置的路径无效时不能静默运行另一份二进制；版本查询必须隐藏 Windows 窗口。 */
import { execFile } from 'node:child_process'
import { access, stat } from 'node:fs/promises'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { binaryVersion, resolveBinary } from './binary'
vi.mock('node:fs/promises', () => ({ access: vi.fn(), stat: vi.fn() }))
vi.mock('node:child_process', () => ({ execFile: vi.fn() }))
beforeEach(() => { vi.clearAllMocks() })
describe('Magpie binary', () => {
  it('自定义路径无效时明确报错，不回退到 PATH 或数据目录', async () => {
    vi.mocked(stat).mockRejectedValue(new Error('ENOENT'))
    await expect(resolveBinary('/fake/data', '/wrong/magpie')).rejects.toThrow()
    expect(stat).toHaveBeenCalledTimes(1)
  })
  it('自定义路径包含空格时保持整个路径，不拆参数', async () => {
    vi.mocked(stat).mockResolvedValue({ isFile: () => true } as never)
    vi.mocked(access).mockResolvedValue(undefined)
    expect(await resolveBinary('/fake/data', '/My Tools/magpie')).toEqual({ path: '/My Tools/magpie', source: 'setting' })
  })
  it('版本探测隐藏窗口并限制输出缓冲', async () => {
    vi.mocked(execFile).mockImplementation((...args: unknown[]) => {
      const callback = args.at(-1) as (error: null, stdout: string, stderr: string) => void
      callback(null, 'magpie 1.2.3', '')
      return {} as never
    })
    // mock 的 promisify 结果只需验证启动参数，不依赖 Node 对 execFile 的专用 promisify 实现。
    await binaryVersion('/fake/magpie')
    expect(execFile).toHaveBeenCalledWith('/fake/magpie', ['--version'], expect.objectContaining({ windowsHide: true, maxBuffer: 65536 }), expect.any(Function))
  })
})
