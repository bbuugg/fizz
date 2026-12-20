/**
 * Hello World 插件的服务端半：这个示例只有前端界面，服务端什么都不用做。
 */
export default {
  name: 'Hello World',
  apply() {
    // 界面在 client.tsx 里，数据交互可按需在这里注册：
    // ctx.rpc.handle('method', async (payload) => ...)
  }
}
