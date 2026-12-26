/**
 * 插件持久化存储：`ctx.storage` 的实体。
 *
 * 插件服务端半需要一份**跨 RPC 调用稳定存在**的数据目录（保存分组 / 请求 / 历史、
 * 连接池配置等）。数据目录由宿主按插件 id 分配（`<数据目录>/plugins/<pluginId>`），
 * 插件只拿相对文件名读写，不自己拼 `~/.fizz` 之类的路径 —— 那样卸载插件时宿主清理不到它，
 * 容器部署也找不到。
 *
 * 路径一律限制在目录内（拒绝绝对路径 / `..`），写入走临时文件 + rename，避免并发读看到
 * 半截 JSON。插件仍然是受信代码（可以直接 `import node:fs`），这里的约束是防手滑，
 * 不是沙箱。
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, normalize, relative, resolve } from 'node:path'
import { Service } from '../service'
import type { Context } from '../context'

export class PluginStorageService extends Service {
  /** 该插件的数据根目录（绝对路径；可能尚未创建） */
  readonly dir: string

  constructor(ctx: Context, dir: string) {
    super(ctx)
    this.dir = resolve(String(dir || ''))
  }

  get name(): string {
    return 'storage'
  }

  /** 把插件给的相对路径解析到数据目录内；越界 / 绝对路径直接抛错 */
  resolve(rel: string): string {
    const raw = String(rel ?? '').trim()
    if (!raw) throw new Error('存储路径不能为空')
    if (isAbsolute(raw)) throw new Error(`存储路径必须是相对路径：${raw}`)
    const target = normalize(join(this.dir, raw))
    const back = relative(this.dir, target)
    if (back.startsWith('..') || isAbsolute(back)) {
      throw new Error(`存储路径越界：${raw}`)
    }
    return target
  }

  /** 确保数据目录（或它的某个子目录）存在 */
  async ensure(rel = ''): Promise<string> {
    const target = rel ? dirname(this.resolve(rel)) : this.dir
    await mkdir(target, { recursive: true })
    return target
  }

  /** 读文本；文件不存在返回 null */
  async readText(rel: string): Promise<string | null> {
    try {
      return await readFile(this.resolve(rel), 'utf8')
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return null
      throw err
    }
  }

  /** 原子写文本（先写临时文件再 rename） */
  async writeText(rel: string, text: string): Promise<void> {
    const target = this.resolve(rel)
    await mkdir(dirname(target), { recursive: true })
    const tmp = `${target}.${process.pid}.${Date.now()}.tmp`
    await writeFile(tmp, text, 'utf8')
    await rename(tmp, target)
  }

  async readJson<T = unknown>(rel: string, fallback: T): Promise<T> {
    const text = await this.readText(rel)
    if (text === null || !text.trim()) return fallback
    try {
      return JSON.parse(text) as T
    } catch {
      return fallback
    }
  }

  async writeJson(rel: string, value: unknown): Promise<void> {
    await this.writeText(rel, JSON.stringify(value, null, 2))
  }
}
