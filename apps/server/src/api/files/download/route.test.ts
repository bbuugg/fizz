/** 文件管理器下载目录不套工作区忽略规则：隐藏根、隐藏子项均保留，不允许回归成空包。 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import { readZip } from '../../../server/lib/zip'

vi.mock('@/app/api/_lib/auth', () => ({
  jsonError: (status: number, error: string) => Response.json({ error }, { status }),
  describeError: (err: Error) => ({ status: 500, message: err.message }),
}))
vi.mock('@/lib/server/lib/media', () => ({ mimeOf: () => 'application/octet-stream' }))
vi.mock('@/lib/server/file-manager/paths', () => ({ normalizeTarget: () => '/example/.vscode', baseNameOf: () => '.vscode' }))
vi.mock('@/lib/server/lib/zip', async () => import('../../../server/lib/zip'))
const { GET } = await import('./route')

beforeEach(() => {
  vi.spyOn(fs, 'stat').mockResolvedValue({ isDirectory: () => true } as never)
  vi.spyOn(fs, 'lstat').mockImplementation(async (path) => ({
    isDirectory: () => String(path) === '/example/.vscode', isFile: () => String(path) !== '/example/.vscode',
    size: 8, mtime: new Date(0),
  }) as never)
  vi.spyOn(fs, 'readdir').mockResolvedValue([
    { name: '.hidden.json', isDirectory: () => false, isFile: () => true },
    { name: 'settings.json', isDirectory: () => false, isFile: () => true },
  ] as never)
  vi.spyOn(fs, 'readFile').mockResolvedValue(Buffer.from('settings'))
})
afterEach(() => vi.restoreAllMocks())

it('ZIP 包含点开头根目录里的普通文件和隐藏文件', async () => {
  const response = await GET(new Request('http://localhost/api/files/download?path=/example/.vscode'))
  expect(response.status).toBe(200)
  const files = readZip(Buffer.from(await response.arrayBuffer()))
  expect(files.map((file) => file.name)).toEqual(['.vscode/.hidden.json', '.vscode/settings.json'])
})
