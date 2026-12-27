/** 插件独立的 CJS 模块图：静态依赖先获取，动态 import 才下载；不借用全局 require。 */
import type { PluginClientBundle, PluginClientChunkManifest } from '@fizz/contracts/agent-api'

export function createPluginChunkLoader(options: {
  manifest: PluginClientChunkManifest
  rev: string
  host: { ui: unknown; icons: unknown }
  fetchChunk: (file: string, rev: string) => Promise<Pick<PluginClientBundle, 'code' | 'rev'>>
  active: () => boolean
}): (file: string) => Promise<unknown> {
  const { manifest, host, rev, fetchChunk, active } = options
  const metadata = new Map(manifest.chunks.map(chunk => [chunk.file, chunk]))
  const sources = new Map<string, Promise<string>>()
  const codes = new Map<string, string>()
  const modules = new Map<string, { exports: unknown }>()
  const pending = new Map<string, Promise<unknown>>()
  let fetching = 0
  const waiters: Array<() => void> = []
  const fetchLimited: typeof fetchChunk = async (file, version) => {
    if (fetching >= 4) await new Promise<void>(resolve => waiters.push(resolve))
    else fetching++
    try {
      assertActive()
      return await fetchChunk(file, version)
    } finally {
      const next = waiters.shift()
      if (next) next()
      else fetching--
    }
  }
  const isUi = (name: string) => name === '@fizz/ui' || name.startsWith('@fizz/ui/') ||
    name === '@fizz/plugin-sdk/components' || name.startsWith('@fizz/plugin-sdk/components/')
  const assertActive = () => {
    if (!active()) throw new Error('插件已卸载或版本已变更')
  }
  const resolve = (name: string, from?: string): string => {
    // SDK 所有 chunk 都在同一层；拒绝 ../、URL、反斜杠和任意外部文件。
    const file = from && /^\.\/[A-Za-z0-9_-]+\.js$/.test(name) ? `client-chunks/${name.slice(2)}` : name
    if (!/^client-chunks\/[A-Za-z0-9_-]+\.js$/.test(file) || !metadata.has(file)) {
      throw new Error(`插件分包不在产物清单中：${name}`)
    }
    return file
  }
  const source = (file: string): Promise<string> => {
    let result = sources.get(file)
    if (!result) {
      result = Promise.resolve().then(async () => {
        assertActive()
        const bundle = await fetchLimited(file, rev)
        assertActive()
        if (bundle.rev !== rev) throw new Error('插件版本已变更，请刷新插件列表')
        codes.set(file, bundle.code)
        return bundle.code
      }).catch(error => { sources.delete(file); throw error })
      sources.set(file, result)
    }
    return result
  }
  async function prepare(file: string, seen = new Set<string>()): Promise<void> {
    if (seen.has(file)) return
    seen.add(file)
    await source(file)
    await Promise.all(metadata.get(file)!.imports.map(name => prepare(resolve(name), seen)))
  }
  // prepare 之后 evaluate 全同步，CJS 环依赖可看见尚未完成的 exports 对象。
  function evaluate(file: string): unknown {
    assertActive()
    const existing = modules.get(file)
    if (existing) return existing.exports
    const code = codes.get(file)
    if (code === undefined) throw new Error(`插件静态依赖未声明或尚未加载：${file}`)
    const module = { exports: {} as unknown }
    modules.set(file, module)
    const requireModule = (name: string): unknown => {
      if (name === 'lucide-react') return host.icons
      if (isUi(name)) return host.ui
      return evaluate(resolve(name, file))
    }
    try {
      // 与旧单文件插件相同的执行信任边界；不增加脚本标签、端口或未经鉴权的 URL。
      new Function('module', 'exports', 'require', '__FIZZ_IMPORT__', '__FIZZ_HOST__', '__FIZZ_META__', code)(
        module, module.exports, requireModule, async (name: string) => {
          assertActive()
          return name === 'lucide-react' || isUi(name) ? Promise.resolve(requireModule(name)) : load(resolve(name, file))
        }, host, { url: `fizz-plugin://bundle/${encodeURIComponent(rev)}/${file}` })
      return module.exports
    } catch (error) {
      modules.delete(file)
      throw error
    }
  }
  function load(name: string): Promise<unknown> {
    const file = resolve(name)
    const existing = pending.get(file)
    if (existing) return existing
    const result = Promise.resolve().then(async () => {
      assertActive()
      await prepare(file)
      return evaluate(file)
    }).finally(() => { pending.delete(file) })
    pending.set(file, result)
    return result
  }
  return load
}
