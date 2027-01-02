/** 防回归：预检成功暂存源码供安装复用；取消、失败、过期和主动放弃均清理，不执行插件。 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('node:fs/promises', () => ({ mkdir: vi.fn(), mkdtemp: vi.fn(async () => '/plugins/.preview-test'), readdir: vi.fn(async () => []), stat: vi.fn(), rm: vi.fn() }))
vi.mock('@fizz/workspace/git', () => ({ cloneRepo: vi.fn(async () => ({ code: 0 })), gitOrThrow: vi.fn(async () => 'abc123\n'), maskRepoUrl: (text: string) => text }))
vi.mock('@fizz/plugin/loader', () => ({ readPluginManifest: vi.fn(async () => ({ manifest: { id: 'demo', name: 'Demo', version: '1.2.0', description: 'Demo plugin', icon: 'data:image/png;base64,AA==' } })) }))
vi.mock('./plugin-roots', () => ({ serverPluginRoots: () => [{ dir: '/plugins' }] }))

import { readdir, rm, stat } from 'node:fs/promises'
import { cloneRepo } from '@fizz/workspace/git'
import { readPluginManifest } from '@fizz/plugin/loader'
import { discardGitPluginPreview, leaseGitPluginPreview, previewGitPlugin } from './plugin-git-preview'

const previews: string[] = []
async function prepare() {
  const preview = await previewGitPlugin('https://example.com/demo.git', new AbortController().signal, vi.fn())
  previews.push(preview.previewId)
  return preview
}
beforeEach(() => vi.clearAllMocks())
afterEach(async () => {
  for (const id of previews.splice(0)) await discardGitPluginPreview(id)
  vi.useRealTimers()
})

describe('Git 插件预检', () => {
  it('返回静态信息和暂存凭据，保留源码但删除仓库历史', async () => {
    const result = await prepare()
    expect(result).toMatchObject({ id: 'demo', name: 'Demo', version: '1.2.0', revision: 'abc123', icon: 'data:image/png;base64,AA==' })
    expect(result.previewId).toEqual(expect.any(String))
    expect(rm).toHaveBeenCalledWith('/plugins/.preview-test/.git', { recursive: true, force: true })
    expect(rm).not.toHaveBeenCalledWith('/plugins/.preview-test', expect.anything())
    await discardGitPluginPreview(result.previewId)
    expect(rm).toHaveBeenCalledWith('/plugins/.preview-test', expect.objectContaining({ recursive: true, force: true }))
    expect(() => leaseGitPluginPreview(result.previewId, 'https://example.com/demo.git')).toThrow('过期')
  })
  it('安装租约只允许匹配的来源与提交，并发不能复用同一份包', async () => {
    const { previewId } = await prepare()
    expect(() => leaseGitPluginPreview(previewId, 'https://example.com/other.git')).toThrow('不一致')
    expect(() => leaseGitPluginPreview(previewId, 'https://example.com/demo.git', 'changed')).toThrow('不一致')
    const lease = leaseGitPluginPreview(previewId, 'https://example.com/demo.git', 'abc123')
    expect(lease.dir).toBe('/plugins/.preview-test')
    expect(() => leaseGitPluginPreview(previewId, 'https://example.com/demo.git')).toThrow('安装中')
    await discardGitPluginPreview(previewId)
    expect(rm).not.toHaveBeenCalledWith(lease.dir, expect.anything())
    await lease.release(false)
    await leaseGitPluginPreview(previewId, 'https://example.com/demo.git').release(true)
    expect(() => leaseGitPluginPreview(previewId, 'https://example.com/demo.git')).toThrow('过期')
  })
  it('未确认的暂存包 15 分钟后回收，安装租用期间不删除', async () => {
    vi.useFakeTimers()
    const idle = await prepare()
    await vi.advanceTimersByTimeAsync(15 * 60_000)
    expect(() => leaseGitPluginPreview(idle.previewId, 'https://example.com/demo.git')).toThrow('过期')
    expect(rm).toHaveBeenCalledWith('/plugins/.preview-test', expect.objectContaining({ recursive: true }))
    vi.mocked(rm).mockClear()
    const active = await prepare()
    const lease = leaseGitPluginPreview(active.previewId, 'https://example.com/demo.git')
    await vi.advanceTimersByTimeAsync(15 * 60_000)
    expect(rm).not.toHaveBeenCalledWith(lease.dir, expect.anything())
    await lease.release(false)
    expect(rm).toHaveBeenCalledWith(lease.dir, expect.objectContaining({ recursive: true }))
  })
  it('清单校验失败也回收克隆目录', async () => {
    vi.mocked(readPluginManifest).mockRejectedValueOnce(new Error('invalid manifest'))
    await expect(previewGitPlugin('https://example.com/demo.git', new AbortController().signal, vi.fn())).rejects.toThrow('invalid manifest')
    expect(rm).toHaveBeenCalled()
  })
  it('克隆失败不进入清单读取，仍等待清理', async () => {
    vi.mocked(cloneRepo).mockResolvedValueOnce({ code: 1 } as Awaited<ReturnType<typeof cloneRepo>>)
    await expect(previewGitPlugin('https://example.com/demo.git', new AbortController().signal, vi.fn())).rejects.toThrow('Git')
    expect(readPluginManifest).not.toHaveBeenCalled()
    expect(rm).toHaveBeenCalled()
  })
  it('拒绝含凭据的地址', async () => {
    await expect(previewGitPlugin('https://user:pass@example.com/demo.git', new AbortController().signal, vi.fn())).rejects.toThrow('HTTPS')
    expect(cloneRepo).not.toHaveBeenCalled()
  })
  it('读取清单之前拒绝符号链接，避免图标读取宿主文件', async () => {
    vi.mocked(readdir).mockResolvedValueOnce([]).mockResolvedValueOnce([{ name: 'icon.svg', isSymbolicLink: () => true }] as unknown as Awaited<ReturnType<typeof readdir>>)
    await expect(previewGitPlugin('https://example.com/demo.git', new AbortController().signal, vi.fn())).rejects.toThrow('符号链接')
    expect(readPluginManifest).not.toHaveBeenCalled()
    expect(rm).toHaveBeenCalled()
  })
  it('取消发生在克隆期间时回收半成品，不保留可安装凭据', async () => {
    const ctl = new AbortController()
    vi.mocked(cloneRepo).mockImplementationOnce(async () => {
      ctl.abort()
      return { code: 1 } as Awaited<ReturnType<typeof cloneRepo>>
    })
    await expect(previewGitPlugin('https://example.com/demo.git', ctl.signal, vi.fn())).rejects.toThrow()
    expect(readPluginManifest).not.toHaveBeenCalled()
    expect(rm).toHaveBeenCalledWith('/plugins/.preview-test', expect.objectContaining({ recursive: true }))
  })
  it('重启遗留的过期目录会回收，但不误删普通插件目录', async () => {
    vi.mocked(readdir).mockResolvedValueOnce([
      { name: '.preview-abc123', isDirectory: () => true },
      { name: 'normal-plugin', isDirectory: () => true }
    ] as unknown as Awaited<ReturnType<typeof readdir>>)
    vi.mocked(stat).mockResolvedValueOnce({ mtimeMs: Date.now() - 16 * 60_000 } as Awaited<ReturnType<typeof stat>>)
    await prepare()
    expect(rm).toHaveBeenCalledWith('/plugins/.preview-abc123', expect.objectContaining({ recursive: true }))
    expect(rm).not.toHaveBeenCalledWith('/plugins/normal-plugin', expect.anything())
  })
  it('暂存删除失败会重试，期间拒绝安装半删的包', async () => {
    vi.useFakeTimers()
    const { previewId } = await prepare()
    vi.mocked(rm).mockRejectedValueOnce(new Error('busy'))
    await expect(discardGitPluginPreview(previewId)).rejects.toThrow('busy')
    expect(() => leaseGitPluginPreview(previewId, 'https://example.com/demo.git')).toThrow('过期')
    vi.mocked(rm).mockClear()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(rm).toHaveBeenCalledWith('/plugins/.preview-test', expect.objectContaining({ recursive: true }))
  })
  it('已取消时不克隆', async () => {
    const controller = new AbortController()
    controller.abort()
    await expect(previewGitPlugin('https://example.com/demo.git', controller.signal, vi.fn())).rejects.toThrow()
    expect(cloneRepo).not.toHaveBeenCalled()
  })
})
