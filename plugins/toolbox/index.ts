/** 仅前端工具，无服务端 RPC、后台进程或 Agent 工具。 */
import type { PluginObject } from '@fizz/plugin-sdk/server'
const plugin: PluginObject = { name: 'toolbox', apply() {} }
export default plugin
