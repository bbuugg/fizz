/** 逐插件进程监督。独立事件循环 + 崩溃边界；不是权限沙箱，也不承诺限制原生 RSS。 */
import { fork, spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { withContext } from './scope'
import { ProcessWire, releaseWireResult } from './process-wire'
import { clearChildListenOwner, handleChildListenEvent } from './listen-registry'
import type { SpeechSession } from './services/speech'
import { pluginBreaker, pluginsSafeMode, withDeadline } from './resilience'
import type { Context } from './context'
import type { Plugin, PluginDescriptor } from './types'

type RunningChild = { stop: () => void; pluginId: string; rss?: number }
const children = new Set<RunningChild>()
export function pluginProcessRss(id: string): number | undefined {
  for (const child of children) if (child.pluginId === id) return child.rss
}
// 不按每个请求 fork。实例由全局插件 runtime 持有，每个插件最多一个进程，回收时退出。
const START_TIMEOUT_MS = 15_000
const HEARTBEAT_TIMEOUT_MS = 10_000
const CALL_TIMEOUT_MS = 180_000
let listenOwnerSeq = 0
import { processServices as SERVICES } from './activation'

export function resolvePluginRunner(): string {
  const here = dirname(fileURLToPath(import.meta.url))
  const candidates = [join(here, 'plugin-runner/runner.mjs'), join(here, '../plugin-runner/runner.mjs'), join(here, 'process-bootstrap.mjs'),
    // 开发态构建产物不复制 runner，回到同仓源码入口；发行目录没有这个候选。
    join(here, '../../../packages/plugin/src/process-bootstrap.mjs'),
    join(here, '../../../../packages/plugin/src/process-bootstrap.mjs')]
  for (const candidate of candidates) {
    // 纯 Node 看不到 asar；即使 Electron existsSync(asar 内路径) 为真也不能用。
    const real = candidate.replace(/([\\/])app\.asar([\\/])/, '$1app.asar.unpacked$2')
    if (existsSync(real)) return real
  }
  throw new Error('未找到插件隔离 runner；请重新构建 server / desktop')
}

export function stopPluginProcesses(pluginId?: string): void {
  for (const entry of [...children]) if (!pluginId || entry.pluginId === pluginId) entry.stop()
}

export function isolatedPlugin(descriptor: PluginDescriptor, version: string): Plugin {
  return {
    name: descriptor.name,
    async apply(ctx: Context, config: unknown) {
      if (pluginsSafeMode()) throw new Error('安全模式下不加载插件')
      pluginBreaker.assertAvailable(descriptor.id, version)
      let child: ChildProcess | undefined
      let stopped = false
      let recorded = false
      let heartbeat: ReturnType<typeof setInterval> | undefined
      let lastHeartbeat = 0
      let wire: ProcessWire
      const listenOwnerToken = `child-run-${process.pid}-${++listenOwnerSeq}`
      // 子进程经 hostBridge 建立的宿主侧订阅：进程退出 / 崩溃 / 被停用时必须就地回收，不能残留成孤儿订阅。
      const bridgeCleanups = new Set<() => void>()
      const modelDisposers: Array<() => void> = []
      const syncModels = (models: unknown): void => {
        for (const dispose of modelDisposers.splice(0)) {
          try { dispose() } catch { /* 回收失败不影响后续同步 */ }
        }
        if (!ctx.has('models') || !Array.isArray(models)) return
        for (const model of models) {
          if (!model || typeof model !== 'object') continue
          const source = typeof (model as { source?: unknown }).source === 'string'
            ? (model as { source: string }).source : undefined
          try {
            modelDisposers.push(ctx.models.register(model as any, source ? { source } : {}))
          } catch (error) {
            ctx.logger.warn(`插件 ${descriptor.id} 模型快照无效：`, error)
          }
        }
      }
      const stop = (): void => {
        if (stopped) return
        stopped = true
        clearChildListenOwner(listenOwnerToken)
        for (const cleanup of [...bridgeCleanups]) {
          try { cleanup() } catch { /* 清理失败不阻塞进程回收 */ }
        }
        bridgeCleanups.clear()
        if (heartbeat) clearInterval(heartbeat)
        children.delete(entry)
        wire?.close()
        // 只终止本监督器创建的进程，不碰用户 Electron / 调试端口。
        if (child?.pid) {
          if (process.platform === 'win32') {
            const killer = spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
            killer.on('error', () => { child?.kill('SIGKILL') })
          } else {
            try { process.kill(-child.pid, 'SIGKILL') } catch { child.kill('SIGKILL') }
          }
        }
        void ctx.dispose().catch(() => {})
      }
      const fail = (error: Error): void => {
        if (stopped) return
        if (!recorded) {
          recorded = true
          pluginBreaker.failure(descriptor.id, version)
          ctx.logger.extend('process').error(`插件 ${descriptor.id} 隔离进程失败：`, error.message)
        }
        wire?.close(error)
        stop()
      }
      const entry: RunningChild = { stop, pluginId: descriptor.id }
      children.add(entry)
      ctx._pushEffect(stop)
      try {
        child = fork(resolvePluginRunner(), [], {
          execPath: process.execPath, execArgv: ['--max-old-space-size=256'], serialization: 'advanced',
          stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true, detached: process.platform !== 'win32',
          env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', NODE_OPTIONS: '' }
        } as Parameters<typeof fork>[2])
        wire = new ProcessWire(message => {
          if (!child?.connected) throw new Error('插件隔离进程连接已断开')
          child.send(message, error => { if (error) fail(error) })
        }, fail, CALL_TIMEOUT_MS)
        child.on('message', (message: any) => {
          if (message?.type === 'heartbeat') {
            lastHeartbeat = Date.now()
            if (typeof message.rss === 'number') entry.rss = message.rss
            if (typeof message.rss === 'number' && message.rss > 768 * 1024 * 1024) fail(new Error(`插件 ${descriptor.id} RSS 超过 768MiB，已终止`))
            return
          }
          void wire.receive(message).catch(error => fail(error instanceof Error ? error : new Error(String(error))))
        })
        child.on('error', fail)
        child.on('exit', (code, signal) => fail(new Error(`插件 ${descriptor.id} 已退出（${code ?? signal}）`)))
        child.on('disconnect', () => fail(new Error(`插件 ${descriptor.id} IPC 已断开`)))
        wire.onEvent = event => {
          if (stopped || ctx.disposed) return
          if (event.kind === 'log') {
            const level = event.record.level as 'info' | 'warn' | 'error'
            if (['info', 'warn', 'error'].includes(level)) ctx.logger[level](...event.record.args)
          } else if (event.kind === 'stream' && ctx.has('stream')) ctx.stream.emit(event.event, event.data)
          else if (event.kind === 'speech-refresh' && ctx.has('speech')) ctx.speech.refresh()
          else if (event.kind === 'tts-refresh' && ctx.has('tts')) ctx.tts.refresh()
          else if (event.kind === 'models-refresh') {
            // 子进程里的注册表只随快照同步；仅通知宿主 refresh 会一直拿到挂载时的旧清单。
            if (Array.isArray(event.models)) syncModels(event.models)
            if (ctx.has('models')) ctx.models.refresh()
          }
          else if (event.kind === 'listen-socket') handleChildListenEvent(listenOwnerToken, descriptor.id, descriptor.name, event.data)
        }
        const available = SERVICES.filter(name => ctx.has(name))
        const hostBridge: Record<string, unknown> = {}
        if (ctx.has('sessions')) {
          hostBridge.sessions = {
            listWorkspaces: () => ctx.sessions.listWorkspaces(),
            listConversations: (options: { workspaceId?: string }) => ctx.sessions.listConversations(options),
            getConversation: (id: string) => ctx.sessions.getConversation(id),
            listMessageFacts: (query: Parameters<typeof ctx.sessions.listMessageFacts>[0]) => ctx.sessions.listMessageFacts(query)
          }
        }
        if (ctx.has('trace')) {
          hostBridge.trace = {
            subscribe: (listener: Parameters<typeof ctx.trace.subscribe>[0], mode: Parameters<typeof ctx.trace.subscribe>[1]) => {
              const rawDispose = ctx.trace.subscribe(listener, mode)
              let done = false
              const wrapped = (): void => {
                if (done) return
                done = true
                bridgeCleanups.delete(wrapped)
                rawDispose()
              }
              bridgeCleanups.add(wrapped)
              return wrapped
            }
          }
        }
        const snapshot = await wire.call(1, [{ id: descriptor.id, file: descriptor.file, config,
          services: available, language: ctx.has('locale') ? ctx.locale.language : undefined,
          storageDir: ctx.has('storage') ? ctx.storage.dir : undefined,
          dataTransfer: descriptor.manifest?.dataTransfer ?? [], hostBridge }], START_TIMEOUT_MS)
        if (stopped || ctx.disposed) throw new Error('插件挂载已取消')
        // 启动期间由 START_TIMEOUT_MS 监督，挂载成功后再计运行期心跳。
        lastHeartbeat = Date.now()
        heartbeat = setInterval(() => {
          if (Date.now() - lastHeartbeat > HEARTBEAT_TIMEOUT_MS) fail(new Error(`插件 ${descriptor.id} 心跳超时（主线程阻塞），已终止`))
        }, 1_000)
        heartbeat.unref()
        withContext(ctx, () => installSnapshot(ctx, snapshot, fail, wire, syncModels))
        ctx._pushEffect(async () => {
          // stop() 已经关闭 wire 并杀进程（如显式停用 / 卸载先调 stopPluginProcesses），
          // 这时再发 dispose RPC 必然以「插件进程已关闭」失败，只会在日志里刷 effect 回收失败。
          if (stopped) return
          try { await withDeadline(`插件 ${descriptor.id} 退出`, () => snapshot.dispose(), 1_000) }
          finally { stop() }
        })
        ctx.logger.info(`插件 ${descriptor.id} 已隔离挂载（pid=${child.pid}）`)
      } catch (error) {
        fail(error instanceof Error ? error : new Error(String(error)))
        stop()
        throw error
      }
    }
  }
}

function installSnapshot(
  ctx: Context,
  snapshot: any,
  fail: (error: Error) => void,
  wire: ProcessWire,
  syncModels: (models: unknown) => void
): void {
  syncModels(snapshot.models)
  for (const section of snapshot.prompt) ctx.prompt.section(section.id, typeof section.text === 'function'
    ? () => withDeadline(`插件 ${ctx.name} 提示词`, () => section.text(), 15_000,
      () => fail(new Error('插件提示词渲染超时'))) : section.text, section)
  for (const registration of snapshot.tools) {
    const tool = { ...registration.tool, parameters: registration.tool.parameters,
      execute: async (...args: unknown[]) => {
        try { return await registration.tool.execute(...args) }
        catch (error) { ctx.logger.warn(`插件工具 ${registration.name} 调用失败：`, error); throw error }
      } }
    ctx.tools.register(registration.name, tool, registration)
  }
  for (const reg of snapshot.speech) ctx.speech.register({
    ...reg,
    async open(options, host) {
      const session: SpeechSession = await reg.open(options, host)
      if (!session || typeof session.finish !== 'function') {
        if (session) releaseWireResult(session)
        throw new Error('语音识别会话缺少 finish')
      }
      return {
        ...session,
        async finish(audio) {
          try { return await session.finish(audio) } finally { releaseWireResult(session) }
        },
        async cancel() {
          try { await session.cancel?.() } finally { releaseWireResult(session) }
        }
      }
    }
  })
  if (snapshot.tts) for (const reg of snapshot.tts) ctx.tts.register(reg)
  for (const entry of snapshot.dataTransfer ?? []) {
    ctx.dataTransfer.provide(entry.id, {
      ...(typeof entry.export === 'function' ? { export: () => entry.export() } : {}),
      ...(typeof entry.import === 'function' ? { import: (data: unknown, context: unknown) => entry.import(data, context) } : {})
    })
  }
  for (const rpc of snapshot.rpc) ctx.rpc.handle(rpc.method, async (payload, call) => {
    call.signal?.throwIfAborted()
    // ProcessWire 转发 AbortSignal。仅在处理器未能协作退出时升级为进程故障。
    let grace: ReturnType<typeof setTimeout> | undefined
    const abort = (): void => {
      grace = setTimeout(() => fail(new Error(`插件 RPC ${rpc.method} 中止后仍未退出`)), 10_000)
      grace.unref?.()
    }
    call.signal?.addEventListener('abort', abort, { once: true })
    try {
      const result = await wire.invokeRpc(rpc.invoke, [payload, call])
      call.signal?.throwIfAborted()
      return result
    } catch (error) {
      if (!call.signal?.aborted) ctx.logger.warn(`插件 RPC ${rpc.method} 调用失败：`, error)
      throw error
    } finally {
      clearTimeout(grace)
      call.signal?.removeEventListener('abort', abort)
    }
  }, { timeoutMs: rpc.timeoutMs })
  if (snapshot.ws) {
    const ws = ctx.ws
    ws.handle(snapshot.ws)
    ctx._pushEffect(() => ws.closeAll())
  }
  for (const hook of snapshot.hooks) {
    ctx.hooks.on(hook.name, (...args: unknown[]) => withDeadline(`插件 ${ctx.name} 钩子 ${hook.name}`,
      () => hook.listener(...args), 5_000, () => fail(new Error(`插件钩子 ${hook.name} 超时`))))
  }
}
