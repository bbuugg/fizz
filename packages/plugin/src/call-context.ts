/**
 * 调用期上下文：全局唯一插件运行时下，同一份插件实例会被多个工作区 / 多轮对话共用。
 *
 * `ctx.workspace` / `ctx.locale` 不能在建 runtime 时固定成某个值，
 * 而是在**每次调用**（工具 execute、提示词渲染、钩子回调、RPC / WS）期间由宿主经
 * `AsyncLocalStorage` 注入；动态服务在访问属性时现读。
 *
 * 隔离进程的调用同样需要它：宿主经 `ProcessWire.call` 把工作区 / 语言随消息带过去，
 * 子进程在 `receive` 里用同一套 ALS 包住远端句柄的执行。
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import type { AgentTraceTarget } from '@fizz/contracts'
import type { WorkspaceInfo } from './services/workspace'
import type { PluginLanguage } from './services/locale'

export interface PluginCallContext {
  trace?: AgentTraceTarget
  workspace?: WorkspaceInfo
  language?: PluginLanguage
}

/** 可跨隔离进程传输的调用上下文（不含函数） */
export interface PluginWireCallContext {
  workspace?: WorkspaceInfo
  language?: PluginLanguage
}

const storage = new AsyncLocalStorage<PluginCallContext>()

export function withPluginCallContext<T>(context: PluginCallContext, fn: () => T): T {
  return storage.run(context, fn)
}

export function currentPluginCallContext(): PluginCallContext | undefined {
  return storage.getStore()
}

/** 从当前 ALS 里摘出可序列化的那一份；没有工作区也没有语言时返回 undefined */
export function currentWireCallContext(): PluginWireCallContext | undefined {
  const context = currentPluginCallContext()
  if (!context) return undefined
  const { workspace, language } = context
  if (!workspace && !language) return undefined
  return {
    ...(workspace ? { workspace } : {}),
    ...(language ? { language } : {})
  }
}
