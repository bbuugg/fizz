import type { Context } from '@fizz/plugin-sdk/server'
import { createRomLibrary } from './src/server/library'

export default {
  name: 'FC 模拟器',
  apply(ctx: Context) {
    ctx.inject(['rpc', 'storage'], c => {
      const library = createRomLibrary(c.storage)
      c.rpc.handle('rom.list', () => library.list())
      c.rpc.handle('rom.save', payload => library.save(payload))
      c.rpc.handle('rom.load', payload => library.load((payload as { id?: unknown } | null)?.id))
      c.rpc.handle('rom.remove', payload => library.remove((payload as { id?: unknown } | null)?.id))
    })
  }
}
