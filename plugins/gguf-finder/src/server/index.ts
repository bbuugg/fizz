import type { Context } from '@fizz/plugin-sdk/server'
import { getReadme, getTree } from './repo'
import { searchModels } from './search'

export default {
  name: 'GGUF 下载',
  apply(ctx: Context) {
    ctx.inject(['rpc'], (c) => {
      c.rpc.handle('search', (payload, call) => searchModels(payload, call.signal), {
        timeoutMs: 35_000
      })
      c.rpc.handle('tree', (payload, call) => getTree(payload, call.signal), {
        timeoutMs: 35_000
      })
      c.rpc.handle('readme', (payload, call) => getReadme(payload, call.signal), {
        timeoutMs: 35_000
      })
    })
  }
}
