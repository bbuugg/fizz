/** 防止 ROM 库退回浏览器临时存储、路径穿越、并发写入丢失、分组丢失或误删游戏、平台丢失和无界上传。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createRomLibrary } from './library'
import { createRomUploads } from './rom-uploads'
import { saveRom } from '../client/upload-rom'
import { MAX_LIBRARY_BYTES, MAX_ROM_BYTES, ROM_CHUNK_BYTES, type StoredRom } from '../library'

const state = vi.hoisted(() => ({ files: new Map<string, unknown>() }))
vi.mock('node:fs/promises', () => ({
  readdir: vi.fn(async () => [...state.files.keys()].map(path => path.replace('/data/roms/', ''))),
  unlink: vi.fn(async (path: string) => { state.files.delete(path) })
}))
function mockStorage() {
  const readSpy = vi.fn(async (path: string, fallback: unknown) => state.files.get(`/data/${path}`) ?? fallback)
  return {
    readSpy,
    ensure: vi.fn(async () => '/data/roms'),
    resolve: (path: string) => `/data/${path}`,
    readJson: async <T>(path: string, fallback: T): Promise<T> => await readSpy(path, fallback) as T,
    writeJson: vi.fn(async (path: string, value: unknown) => { state.files.set(`/data/${path}`, value) })
  }
}
const upload = (value = 'test ROM', extra: Record<string, unknown> = {}) => ({
  name: 'Spacegulls.nes', base64: Buffer.from(value).toString('base64'), ...extra
})

beforeEach(() => { state.files.clear() })
describe('server ROM library', () => {
  it('round-trips client chunks through upload sessions and the library without changing bytes or identity', async () => {
    const library = createRomLibrary(mockStorage())
    const uploads = createRomUploads(library.save)
    const rpc = async (method: string, payload?: unknown) => {
      switch (method) {
        case 'rom.upload.begin': return uploads.begin(payload)
        case 'rom.upload.chunk': return uploads.chunk(payload)
        case 'rom.upload.finish': return uploads.finish(payload)
        case 'rom.upload.cancel': return uploads.cancel(payload)
        default: throw new Error(`Unexpected RPC: ${method}`)
      }
    }
    // 跨过一片边界，且不能被 3 整除，覆盖每片 base64 各自补位后的重组。
    const bytes = Uint8Array.from({ length: ROM_CHUNK_BYTES + 7 }, (_, index) => index % 251)
    const rom = { name: 'game.jar', system: 'j2me' as const, bytes: bytes.buffer }
    try {
      const saved = await saveRom(rpc, rom, () => true)
      const repeated = await saveRom(rpc, rom, () => true)
      expect(repeated.id).toBe(saved.id)
      expect(await library.list()).toEqual([saved])
      expect(saved).toMatchObject({ name: rom.name, system: 'j2me', size: bytes.length })
      expect(saved).not.toHaveProperty('base64')
      const stored = await library.load(saved.id)
      expect(Buffer.compare(Buffer.from(stored.base64, 'base64'), Buffer.from(bytes))).toBe(0)
      // 完整收齐也不能绕过持久库配额，失败后仍能建立新会话。
      const fullId = 'f'.repeat(64)
      state.files.set(`/data/roms/${fullId}.meta.json`, {
        id: fullId, name: 'full.nes', size: MAX_LIBRARY_BYTES, savedAt: '2026-01-01', system: 'nes'
      })
      await expect(saveRom(rpc, { ...rom, bytes: new Uint8Array([1, 2, 3]).buffer }, () => true)).rejects.toThrow('ROM 库已满')
      const next = uploads.begin({ name: rom.name, system: rom.system, size: 3 })
      expect(uploads.cancel(next)).toEqual({ ok: true })
    } finally { uploads.dispose() }
  })
  it('persists ROMs across library instances and lists metadata without loading ROM bytes', async () => {
    const storage = mockStorage()
    const saved = await createRomLibrary(storage).save(upload())
    expect(saved.system).toBe('nes')
    storage.readSpy.mockClear()
    const otherDevice = createRomLibrary(storage)
    expect(await otherDevice.list()).toEqual([saved])
    expect(storage.readSpy.mock.calls.every(([path]) => path.endsWith('.meta.json'))).toBe(true)
    const loaded = await otherDevice.load(saved.id)
    expect(loaded.base64).toBe(upload().base64)
    expect(loaded.name).toBe('Spacegulls.nes')
    expect(loaded.system).toBe('nes')
    expect(saved).not.toHaveProperty('base64')
  })
  it('persists the selected system and normalizes legacy records without one', async () => {
    const library = createRomLibrary(mockStorage())
    const saved = await library.save({ name: 'game.zip', base64: Buffer.from('gba rom').toString('base64'), system: 'gba' })
    expect(saved.system).toBe('gba')
    expect((await library.load(saved.id)).system).toBe('gba')
    // 同一内容按另一平台重新上传时更新元数据，避免共享库里的平台判断永远停在旧值。
    const reuploaded = await library.save({ name: 'game.zip', base64: Buffer.from('gba rom').toString('base64'), system: 'arcade' })
    expect(reuploaded.id).toBe(saved.id)
    expect(reuploaded.system).toBe('arcade')
    expect((await library.load(saved.id)).system).toBe('arcade')

    const legacyId = 'b'.repeat(64)
    state.files.set(`/data/roms/${legacyId}.json`, { id: legacyId, name: 'old.sfc', size: 1, savedAt: '2026-01-01', base64: '' })
    state.files.set(`/data/roms/${legacyId}.meta.json`, { id: legacyId, name: 'old.sfc', size: 1, savedAt: '2026-01-01' })
    expect((await library.list()).find(entry => entry.id === legacyId)?.system).toBe('snes')
    expect((await library.load(legacyId)).system).toBe('snes')

    const dosSaved = await library.save({ ...upload('dos game'), name: 'doom.zip', system: 'dos' })
    expect(dosSaved.system).toBe('dos')
    expect((await library.load(dosSaved.id)).system).toBe('dos')
    await expect(library.save({ ...upload(), system: 'psx' })).rejects.toThrow('不支持的模拟器平台')
  })
  it('deduplicates and serializes concurrent writes', async () => {
    const library = createRomLibrary(mockStorage())
    const [a, b, c] = await Promise.all([library.save(upload()), library.save(upload()), library.save(upload('another'))])
    expect(a.id).toBe(b.id)
    expect(c.id).not.toBe(a.id)
    expect(await library.list()).toHaveLength(2)
    await library.remove(a.id)
    expect(await library.list()).toEqual([c])
    await expect(library.load(a.id)).rejects.toThrow('ROM 不存在')
    expect(state.files.size).toBe(2)
  })
  it('persists group changes across instances and serializes concurrent edits', async () => {
    const storage = mockStorage()
    const library = createRomLibrary(storage)
    const saved = await library.save(upload())
    expect(await library.organization()).toEqual({ groups: [], groupByRom: {} })
    const [first, second] = await Promise.all([
      library.saveGroup({ name: '收藏' }), library.saveGroup({ name: '动作' })
    ])
    expect(first.groups).toHaveLength(1)
    expect(second.groups).toHaveLength(2)
    const parent = second.groups[0]
    const nested = await library.saveGroup({ name: '子分组', parentId: parent.id })
    const child = nested.groups[2]
    await library.move({ id: saved.id, groupId: child.id })
    const otherDevice = createRomLibrary(storage)
    expect((await otherDevice.organization()).groupByRom[saved.id]).toBe(child.id)
    await otherDevice.removeGroup(child.id)
    expect((await otherDevice.organization()).groupByRom[saved.id]).toBe(parent.id)
    expect((await otherDevice.load(saved.id)).base64).toBe(upload().base64)
    await otherDevice.remove(saved.id)
    expect((await otherDevice.organization()).groupByRom).toEqual({})
  })
  it('keeps persisted group assignments when a write fails and permits a later retry', async () => {
    const storage = mockStorage()
    const library = createRomLibrary(storage)
    const saved = await library.save(upload())
    const initial = await library.saveGroup({ name: '收藏' })
    storage.writeJson.mockRejectedValueOnce(new Error('disk full'))
    await expect(library.move({ id: saved.id, groupId: initial.groups[0].id })).rejects.toThrow('disk full')
    expect(await library.organization()).toEqual(initial)
    const retry = await library.move({ id: saved.id, groupId: initial.groups[0].id })
    expect(retry.groupByRom[saved.id]).toBe(initial.groups[0].id)
    expect((await library.load(saved.id)).base64).toBe(upload().base64)
  })
  it('rejects stale game or group moves without changing organization', async () => {
    const library = createRomLibrary(mockStorage())
    const saved = await library.save(upload())
    const state = await library.saveGroup({ name: '收藏' })
    await expect(library.move({ id: saved.id, groupId: 'missing' })).rejects.toThrow()
    await expect(library.move({ id: 'a'.repeat(64), groupId: state.groups[0].id })).rejects.toThrow('ROM 不存在')
    await expect(library.move({ id: '../escape' })).rejects.toThrow('无效')
    await expect(library.saveGroup({ id: state.groups[0].id, name: '收藏', parentId: state.groups[0].id })).rejects.toThrow()
    expect(await library.organization()).toEqual(state)
  })
  it('rejects invalid payloads and path traversal without writing anything', async () => {
    const library = createRomLibrary(mockStorage())
    for (const input of [null, { ...upload(), name: '../game.nes' }, { ...upload(), name: 'game.exe' }, { ...upload(), base64: '!bad' }, { ...upload(), base64: '' }]) {
      await expect(library.save(input)).rejects.toThrow()
    }
    await expect(library.load('../escape')).rejects.toThrow('无效')
    await expect(library.remove('../escape')).rejects.toThrow('无效')
    expect(state.files.size).toBe(0)
  })
  it('enforces upload and library limits on the server', async () => {
    const library = createRomLibrary(mockStorage())
    await expect(library.save({ name: 'huge.nes', base64: 'A'.repeat(4 * Math.ceil(MAX_ROM_BYTES / 3) + 4) })).rejects.toThrow('过大')
    const id = 'a'.repeat(64)
    state.files.set(`/data/roms/${id}.meta.json`, { id, name: 'full.nes', size: MAX_LIBRARY_BYTES, savedAt: '2026-01-01' })
    await expect(library.save(upload())).rejects.toThrow('ROM 库已满')
  })
  it('does not expose partial writes as saved entries', async () => {
    const storage = mockStorage()
    storage.writeJson.mockRejectedValueOnce(new Error('disk full'))
    const library = createRomLibrary(storage)
    await expect(library.save(upload())).rejects.toThrow('disk full')
    expect(await library.list()).toEqual([])
    const saved = await library.save(upload())
    expect((await library.load(saved.id)) as StoredRom).toMatchObject(upload())
  })
})
