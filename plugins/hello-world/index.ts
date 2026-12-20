/**
 * Hello World 插件的服务端半：给前端半的交互页面提供几个 RPC 方法。
 */
export default {
  name: 'Hello World',
  inject: ['rpc'],
  apply(ctx: any) {
    ctx.rpc.handle('greet', async (payload: unknown) => {
      const name =
        payload && typeof payload === 'object' && typeof (payload as any).name === 'string'
          ? (payload as any).name.trim()
          : ''
      return {
        message: `Hello, ${name || 'World'}!`,
        serverTime: new Date().toLocaleString()
      }
    })

    ctx.rpc.handle('ping', async (payload: unknown) => {
      const delay =
        payload && typeof payload === 'object' && typeof (payload as any).delay === 'number'
          ? Math.min(Math.max((payload as any).delay, 0), 5000)
          : 800
      await new Promise((resolve) => setTimeout(resolve, delay))
      return {
        message: `pong（等待了 ${delay}ms）`,
        serverTime: new Date().toLocaleString()
      }
    })

    ctx.rpc.handle('fail', async () => {
      throw new Error('这是服务端半故意抛出的错误')
    })
  }
}
