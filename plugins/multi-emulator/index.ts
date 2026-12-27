import type { Context } from '@fizz/plugin-sdk/server'
import { loadCoreAssets } from './src/server/core-assets'
import { loadRuntimeAssets } from './src/server/runtime-assets'
import { createRomLibrary } from './src/server/library'
import { createRomUploads } from './src/server/rom-uploads'
import { normalizeDefaultControls } from './src/controls'

export default {
  name: '多平台模拟器',
  apply(ctx: Context, config: Record<string, unknown> = {}) {
    const defaultControls = normalizeDefaultControls(config.defaultControls)
    ctx.inject(['rpc', 'storage'], c => {
      const library = createRomLibrary(c.storage)
      const uploads = createRomUploads(library.save)
      c.on('dispose', () => uploads.dispose())
      c.rpc.handle('rom.upload.begin', payload => uploads.begin(payload))
      c.rpc.handle('rom.upload.chunk', payload => uploads.chunk(payload))
      c.rpc.handle('rom.upload.finish', payload => uploads.finish(payload))
      c.rpc.handle('rom.upload.cancel', payload => uploads.cancel(payload))
      c.rpc.handle('rom.list', () => library.list())
      c.rpc.handle('rom.groups', () => library.organization())
      c.rpc.handle('rom.group.save', payload => library.saveGroup(payload))
      c.rpc.handle('rom.group.remove', payload => library.removeGroup((payload as { id?: unknown } | null)?.id))
      c.rpc.handle('rom.move', payload => library.move(payload))
      c.rpc.handle('rom.save', payload => library.save(payload))
      c.rpc.handle('rom.load', payload => library.load((payload as { id?: unknown } | null)?.id))
      c.rpc.handle('rom.remove', payload => library.remove((payload as { id?: unknown } | null)?.id))
      c.rpc.handle('controls.defaults', () => defaultControls ?? null)
      // 核心与独立运行时来自随插件分发的 vendor 文件，不内联进前端 bundle；传输大文件时不计超时。
      c.rpc.handle('core.load', payload => loadCoreAssets((payload as { system?: unknown } | null)?.system), { timeoutMs: 0 })
      c.rpc.handle('runtime.load', payload => loadRuntimeAssets((payload as { runtime?: unknown } | null)?.runtime), { timeoutMs: 0 })
    })
  }
}
