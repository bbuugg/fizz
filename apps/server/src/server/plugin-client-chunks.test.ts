/** 防回归：分包不得越界读文件、跟随符号链接、混用更新版本或悄悄安装缺失/损坏的 chunk。 */
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { CLIENT_SPLIT_MARKER, parseClientChunkManifest, readClientChunk, readClientChunkManifest, validateClientChunks } from './plugin-client-chunks'

const digest = (code: string) => createHash('sha256').update(code).digest('hex')
const code = `${CLIENT_SPLIT_MARKER}\nwindow.__FIZZ_PLUGIN__('demo', () => ({}))`
const source = 'exports.value = 42;'
const file = 'client-chunks/entry-abcdef.js'
const manifest = () => ({ version: 1 as const, entry: file, entrySha256: digest(code), chunks: [
  { file, imports: [] as string[], bytes: Buffer.byteLength(source), sha256: digest(source) }
] })
let root = ''
afterEach(async () => { if (root) await rm(root, { recursive: true, force: true }) })
async function fixture() {
  root = await mkdtemp(join(tmpdir(), 'fizz-client-chunks-'))
  await mkdir(join(root, 'client-chunks'))
  await writeFile(join(root, 'client.js'), code)
  await writeFile(join(root, 'client.manifest.json'), JSON.stringify(manifest()))
  await writeFile(join(root, file), source)
  return join(root, 'client.js')
}

it('完整产物可校验，旧单文件入口不读取旁边残留的分包清单', async () => {
  const entry = await fixture()
  await expect(validateClientChunks(entry)).resolves.toBeUndefined()
  expect(await readClientChunkManifest(entry, Buffer.from('legacy'))).toBeUndefined()
  expect((await readClientChunk(entry, manifest().chunks[0]!)).toString()).toBe(source)
})

it('清单拒绝越界路径、重复路径和没有列出的静态依赖', () => {
  const badPath = manifest()
  badPath.chunks[0]!.file = '../secret.js'
  expect(() => parseClientChunkManifest(badPath)).toThrow('清单不合法')
  const duplicate = manifest()
  duplicate.chunks.push(duplicate.chunks[0]!)
  expect(() => parseClientChunkManifest(duplicate)).toThrow('清单不合法')
  const missing = manifest()
  missing.chunks[0]!.imports.push('client-chunks/missing.js')
  expect(() => parseClientChunkManifest(missing)).toThrow('清单不合法')
})

it('Windows 检出把换行改成 CRLF 时仍能通过校验，但改内容的 CRLF 产物依然被拒绝', async () => {
  const entry = await fixture()
  const lf = `${source}\nexports.other = 1;`
  const m = manifest()
  m.chunks[0]!.bytes = Buffer.byteLength(lf)
  m.chunks[0]!.sha256 = digest(lf)
  await writeFile(join(root, 'client.manifest.json'), JSON.stringify(m))
  await writeFile(entry, code.replace(/\n/g, '\r\n'))
  await writeFile(join(root, file), lf.replace(/\n/g, '\r\n'))
  await expect(validateClientChunks(entry)).resolves.toBeUndefined()
  await writeFile(join(root, file), lf.replace('42', '99').replace(/\n/g, '\r\n'))
  await expect(validateClientChunks(entry)).rejects.toThrow('分包损坏')
})

it('入口与清单不匹配时拒绝，防止更新中途拿到半套产物', async () => {
  const entry = await fixture()
  await expect(readClientChunkManifest(entry, Buffer.from(code + '\n'))).rejects.toThrow('不匹配')
})

it('缺失或者损坏的 chunk 无法通过完整安装校验', async () => {
  const entry = await fixture()
  await writeFile(join(root, file), source.replace('42', '99'))
  await expect(validateClientChunks(entry)).rejects.toThrow('分包损坏')
  await rm(join(root, file))
  await expect(validateClientChunks(entry)).rejects.toThrow()
})

it('chunk 文件和 chunk 目录都不能是符号链接', async () => {
  const entry = await fixture()
  await rm(join(root, file))
  await writeFile(join(root, 'outside.js'), source)
  await symlink(join(root, 'outside.js'), join(root, file))
  await expect(validateClientChunks(entry)).rejects.toThrow('普通文件')
  await rm(join(root, 'client-chunks'), { recursive: true })
  await mkdir(join(root, 'other'))
  await symlink(join(root, 'other'), join(root, 'client-chunks'), 'junction')
  await expect(validateClientChunks(entry)).rejects.toThrow('符号链接')
})
