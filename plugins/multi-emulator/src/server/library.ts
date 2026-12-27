/** ROM 库只使用宿主分配的插件存储；文件名使用内容摘要，不信任上传路径。 */
import { createHash, randomUUID } from 'node:crypto'
import { readdir, unlink } from 'node:fs/promises'
import type { Context } from '@fizz/plugin-sdk/server'
import { MAX_LIBRARY_BYTES, MAX_ROM_BYTES, type SavedRom, type StoredRom } from '../library'
import { DEFAULT_SYSTEM, isSystemId, resolveRomSystem, type SystemId } from '../systems'
import { validateRomFile } from '../client/rom'
import { deleteRomGroup, emptyOrganization, moveRomToGroup, saveRomGroup, type RomOrganization } from '../groups'

type Storage = Pick<Context['storage'], 'ensure' | 'resolve' | 'readJson' | 'writeJson'>
const metadata = ({ id, name, size, savedAt, system }: StoredRom): SavedRom => ({ id, name, size, savedAt, system })
/** 旧版记录没有 `system` 字段：按文件名推断，推断不出时按 NES 处理。 */
function normalizeSystem(value: unknown, name: string): SystemId {
  return isSystemId(value) ? value : resolveRomSystem(name, DEFAULT_SYSTEM)
}
function romPath(id: unknown) {
  if (typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id)) throw new Error('无效的 ROM 标识')
  return `roms/${id}.json`
}

export function parseRomIdentity(name: unknown, selectedSystem: unknown) {
  if (typeof name !== 'string' || name.length > 255 || /[\\/\x00-\x1f]/.test(name)) throw new Error('无效的 ROM 文件名')
  if (selectedSystem !== undefined && selectedSystem !== null && !isSystemId(selectedSystem)) throw new Error('不支持的模拟器平台')
  const fallback = isSystemId(selectedSystem) ? selectedSystem : DEFAULT_SYSTEM
  return { name, system: resolveRomSystem(name, fallback) }
}

export function createRomLibrary(storage: Storage) {
  // 一个插件实例内串行读写，避免并发上传绕过配额或同文件临时路径冲突。
  let pending: Promise<unknown> = Promise.resolve()
  function serial<T>(run: () => Promise<T>): Promise<T> {
    const result = pending.then(run)
    pending = result.catch(() => {})
    return result
  }
  async function list(): Promise<SavedRom[]> {
    await storage.ensure('roms/.keep')
    const files = await readdir(storage.resolve('roms'))
    const result: SavedRom[] = []
    for (const file of files) {
      if (!/^[a-f0-9]{64}\.meta\.json$/.test(file)) continue
      const rom = await storage.readJson<SavedRom | null>(`roms/${file}`, null)
      if (!rom || rom.id !== file.slice(0, -10)) throw new Error('ROM 库文件损坏')
      result.push({ ...rom, system: normalizeSystem(rom.system, rom.name) })
    }
    return result.sort((a, b) => b.savedAt.localeCompare(a.savedAt))
  }
  const readOrganization = () => storage.readJson<RomOrganization>('groups.json', emptyOrganization())
  async function writeOrganization(state: RomOrganization) {
    await storage.writeJson('groups.json', state)
    return state
  }
  return {
    organization: () => serial(readOrganization),
    saveGroup: (payload: unknown) => serial(async () => writeOrganization(saveRomGroup(await readOrganization(), payload, randomUUID()))),
    removeGroup: (id: unknown) => serial(async () => writeOrganization(deleteRomGroup(await readOrganization(), id))),
    move: (payload: unknown) => serial(async () => {
      const input = payload as { id?: unknown; groupId?: unknown } | null
      const path = romPath(input?.id)
      if (!await storage.readJson<StoredRom | null>(path.replace('.json', '.meta.json'), null)) throw new Error('ROM 不存在，请刷新游戏库')
      return writeOrganization(moveRomToGroup(await readOrganization(), input!.id as string, input?.groupId))
    }),
    list: () => serial(list),
    save: (payload: unknown) => serial(async () => {
      const input = payload as { name?: unknown; base64?: unknown; system?: unknown } | null
      const { name, system } = parseRomIdentity(input?.name, input?.system)
      const base64 = input?.base64
      if (typeof base64 !== 'string' || base64.length > 4 * Math.ceil(MAX_ROM_BYTES / 3)) throw new Error('ROM 文件过大')
      if (!base64 || base64.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(base64)) throw new Error('无效的 ROM 数据')
      const bytes = Buffer.from(base64, 'base64')
      const problem = validateRomFile({ name, size: bytes.length }, system)
      if (problem) throw new Error(problem)
      const id = createHash('sha256').update(bytes).digest('hex')
      const entries = await list()
      const existing = entries.find(entry => entry.id === id)
      if (existing) {
        if (existing.system !== system) {
          const updated: StoredRom = { ...existing, system, base64 }
          await storage.writeJson(romPath(id), updated)
          await storage.writeJson(`roms/${id}.meta.json`, metadata(updated))
          return metadata(updated)
        }
        return existing
      }
      if (entries.length >= 128 || entries.reduce((sum, entry) => sum + entry.size, 0) + bytes.length > MAX_LIBRARY_BYTES) throw new Error('ROM 库已满，请删除不需要的游戏')
      const rom: StoredRom = { id, name, size: bytes.length, savedAt: new Date().toISOString(), system, base64 }
      await storage.writeJson(romPath(id), rom)
      await storage.writeJson(`roms/${id}.meta.json`, metadata(rom))
      return metadata(rom)
    }),
    load: (id: unknown) => serial(async () => {
      const rom = await storage.readJson<StoredRom | null>(romPath(id), null)
      if (!rom) throw new Error('ROM 不存在，请刷新游戏库')
      return { ...rom, system: normalizeSystem(rom.system, rom.name) }
    }),
    remove: (id: unknown) => serial(async () => {
      const path = romPath(id)
      for (const file of [path.replace('.json', '.meta.json'), path]) {
        await unlink(storage.resolve(file)).catch((error: NodeJS.ErrnoException) => {
          if (error.code !== 'ENOENT') throw error
        })
      }
      const state = await readOrganization()
      if (Object.hasOwn(state.groupByRom, id as string)) {
        await writeOrganization(moveRomToGroup(state, id as string, null))
      }
      return { ok: true }
    })
  }
}
