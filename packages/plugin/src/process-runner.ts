/** 插件后端独立入口：模块求值、apply、回调和原生依赖均不进入宿主线程。 */
import { createAppContext } from './context'
import { loadPluginModule } from './loader'
import { HooksService } from './hooks'
import { ModelsService } from './services/models'
import { PromptService } from './services/prompt'
import { RpcService } from './services/rpc'
import { PluginStorageService } from './services/storage'
import { PluginDataTransferService, type PluginDataTransferImportContext } from './services/data-transfer'
import { PluginStreamService } from './services/stream'
import { SpeechService } from './services/speech'
import { TtsService } from './services/tts'
import { ToolsService } from './services/tools'
import { WorkspaceService } from './services/workspace'
import { LocaleService } from './services/locale'
import { I18nService } from './services/i18n'
import { SessionsService } from './services/sessions'
import { TraceService } from './services/trace'
import { setPluginLogSink } from './logger'
import { ProcessWire } from './process-wire'
import { startChildListenReporter } from './listen-hook'
import type { SpeechHostContext } from './services/speech'

const send = (message: any): void => {
  if (!process.connected) return
  process.send?.(message, error => { if (error) process.exit(1) })
}
const wire = new ProcessWire(send, () => process.exit(1))
// 底层观测本进程插件开启的所有 TCP 监听并上报宿主（插件无需配合，随 runner 一起打包）
startChildListenReporter(data => wire.event({ kind: 'listen-socket', data }))
process.on('message', message => { void wire.receive(message as any).catch(() => process.exit(1)) })
process.on('disconnect', () => process.exit(0))
// 只在隔离进程里退出；绝不在宿主安装「吞掉异常后继续运行」的全局处理器。
process.on('uncaughtException', () => process.exit(1))
process.on('unhandledRejection', () => process.exit(1))
setPluginLogSink(record => wire.event({ kind: 'log', record }))
const heartbeat = setInterval(() => send({ type: 'heartbeat', rss: process.memoryUsage.rss() }), 1_000)
heartbeat.unref()

/** 同步音频编码在插件进程本地完成，不把同步 API 偷换成 Promise。 */
function speechHost(host: SpeechHostContext): SpeechHostContext {
  return { ...host, audio: { encodeWav(pcm, opts) {
    const bytes = Buffer.alloc(44 + pcm.length * 2)
    const rate = opts?.sampleRate ?? 16000
    bytes.write('RIFF', 0); bytes.writeUInt32LE(bytes.length - 8, 4); bytes.write('WAVEfmt ', 8)
    bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22)
    bytes.writeUInt32LE(rate, 24); bytes.writeUInt32LE(rate * 2, 28)
    bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34); bytes.write('data', 36)
    bytes.writeUInt32LE(pcm.length * 2, 40)
    for (let i = 0; i < pcm.length; i++) {
      const value = Math.max(-1, Math.min(1, pcm[i] ?? 0))
      bytes.writeInt16LE(Math.round(value * (value < 0 ? 32768 : 32767)), 44 + i * 2)
    }
    return bytes
  } } }
}

let mounted = false
// 端点的第一个句柄固定为 1，仅接受宿主发起的一次 mount。
wire.expose(async (input: any) => {
  if (mounted) throw new Error('插件进程不允许重复挂载')
  mounted = true
  const ctx = createAppContext(`isolated:${input.id}`)
  const hooks: Array<{ name: string; listener: (...args: any[]) => any }> = []
  const synchronousHooks = new Set(['tool:call', 'tool:annotate', 'prompt:render', 'step:context'])
  for (const name of input.services as string[]) {
    switch (name) {
      case 'tools': ctx.set(name, new ToolsService(ctx)); break
      case 'prompt': ctx.set(name, new PromptService(ctx)); break
      case 'models': {
        let service: ModelsService | undefined
        service = new ModelsService(ctx, () => wire.event({ kind: 'models-refresh', models: service?.list() ?? [] }))
        ctx.set(name, service)
        break
      }
      case 'rpc': ctx.set(name, new RpcService(ctx)); break
      case 'speech': ctx.set(name, new SpeechService(ctx, () => wire.event({ kind: 'speech-refresh' }))); break
      case 'tts': ctx.set(name, new TtsService(ctx, () => wire.event({ kind: 'tts-refresh' }))); break
      case 'storage': ctx.set(name, new PluginStorageService(ctx, input.storageDir)); break
      case 'dataTransfer': ctx.set(name, new PluginDataTransferService(ctx, input.dataTransfer)); break
      case 'stream': ctx.set(name, new PluginStreamService(ctx, (event, data) => wire.event({ kind: 'stream', event, data }))); break
      case 'workspace': ctx.set(name, new WorkspaceService(ctx)); break
      case 'locale': ctx.set(name, new LocaleService(ctx)); break
      case 'i18n': ctx.set(name, new I18nService(ctx)); break
      case 'sessions': if (input.hostBridge?.sessions) ctx.set(name, new SessionsService(ctx, input.hostBridge.sessions)); break
      case 'trace': if (input.hostBridge?.trace) ctx.set(name, new TraceService(ctx, input.hostBridge.trace)); break
      case 'hooks': {
        const service = new HooksService(ctx)
        service.on = (name, listener) => {
          if (synchronousHooks.has(name)) throw new Error(`隔离插件不能注册同步钩子 ${name}；请改用异步工具 / 提示词函数段`)
          const entry = { name, listener }
          hooks.push(entry)
          return () => { const index = hooks.indexOf(entry); if (index >= 0) hooks.splice(index, 1) }
        }
        ctx.set(name, service)
        break
      }
      case 'ws': {
        // 订阅是同步 API，保留在子进程；只有帧和关闭通知跨 IPC。
        let handler: any
        ctx.set(name, { handle(fn: any) { handler = fn; return () => { handler = undefined } },
          getHandler: () => handler ? async (remote: any, req: any) => {
            const messages = new Set<any>(), closes = new Set<any>()
            const offMessage = await remote.onMessage((data: any) => { for (const cb of messages) cb(data) })
            const offClose = await remote.onClose((...args: any[]) => { for (const cb of closes) cb(...args) })
            const dispose = await handler({ query: remote.query, send: remote.send, close: remote.close,
              onMessage(cb: any) { messages.add(cb); return () => messages.delete(cb) },
              onClose(cb: any) { closes.add(cb); return () => closes.delete(cb) } }, req)
            return async () => { await offMessage(); await offClose(); await dispose?.() }
          } : null })
        break
      }
    }
  }
  // 装饰整张宿主工具表需要传函数/同步语义，第三方不允许降级回主进程执行。
  if (ctx.has('tools')) ctx.tools.decorate = () => {
    throw new Error('隔离插件不支持整表工具装饰；请注册独立工具')
  }
  const plugin = await loadPluginModule(input.file)
  await ctx.plugin(plugin, input.config).ready
  const tools = []
  if (ctx.has('tools')) for (const registration of ctx.tools.list()) {
    const tool = registration.tool as any
    const schema = tool.parameters ?? { type: 'object', properties: {} }
    tools.push({ ...registration, mutating: typeof registration.mutating === 'function' ? true : registration.mutating,
      tool: { description: tool.description, parameters: schema, execute: tool.execute } })
  }
  const speech = ctx.has('speech') ? ctx.speech.list().map(reg => ({ ...reg,
    test: reg.test ? (host: SpeechHostContext) => reg.test!(speechHost(host)) : undefined,
    open: (options: any, host: SpeechHostContext) => reg.open(options, speechHost(host)) })) : []
  const tts = ctx.has('tts') ? ctx.tts.list().map(reg => ({ ...reg,
    test: reg.test ? (host: any) => reg.test!(host) : undefined,
    synthesize: (options: any, host: any) => reg.synthesize(options, host) })) : []
  return {
    tools, hooks, speech, tts,
    prompt: ctx.has('prompt') ? ctx.prompt.list() : [],
    models: ctx.has('models') ? ctx.models.list() : [],
    rpc: ctx.has('rpc') ? ctx.rpc.methods().map(method => ({ method, timeoutMs: ctx.rpc.timeoutMsOf(method),
      invoke: (payload: unknown, call: any) => ctx.rpc.invoke(method, payload, call) })) : [],
    ws: ctx.has('ws') ? ctx.ws.getHandler() : null,
    dataTransfer: ctx.has('dataTransfer') ? ctx.dataTransfer.list().map(entry => ({
      id: entry.id,
      ...(entry.canExport ? { export: () => ctx.dataTransfer.exportDataset(entry.id) } : {}),
      ...(entry.canImport ? { import: (data: unknown, context: unknown) => ctx.dataTransfer.importDataset(entry.id, data, context as PluginDataTransferImportContext) } : {})
    })) : [],
    dispose: () => ctx.dispose()
  }
})
