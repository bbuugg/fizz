import type { Context } from '@fizz/plugin-sdk/server'
import { loadCoreAssets } from './src/server/core-assets'
import { loadRuntimeAssets } from './src/server/runtime-assets'
import { createRomLibrary } from './src/server/library'

export default {
  name: '多平台模拟器',
  apply(ctx: Context) {
    ctx.inject(['rpc', 'storage'], c => {
      const library = createRomLibrary(c.storage)
      c.rpc.handle('rom.list', () => library.list())
      c.rpc.handle('rom.save', payload => library.save(payload))
      c.rpc.handle('rom.load', payload => library.load((payload as { id?: unknown } | null)?.id))
      c.rpc.handle('rom.remove', payload => library.remove((payload as { id?: unknown } | null)?.id))
      // 核心与独立运行时来自随插件分发的 vendor 文件，不内联进前端 bundle；传输大文件时不计超时。
      c.rpc.handle('core.load', payload => loadCoreAssets((payload as { system?: unknown } | null)?.system), { timeoutMs: 0 })
      c.rpc.handle('runtime.load', payload => loadRuntimeAssets((payload as { runtime?: unknown } | null)?.runtime), { timeoutMs: 0 })
    })
  }
}
