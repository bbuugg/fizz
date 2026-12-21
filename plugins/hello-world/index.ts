/**
 * Hello World 插件的服务端半：示例插件服务端可用的主要能力。
 *
 * 各能力都用 `ctx.inject([...])` 单独挂一半：回合 context、设置页 inspect、RPC 长驻运行时
 * 提供的服务并不完全相同（比如回合里没有 rpc / storage，inspect 里没有 workspace），
 * 写进顶层 `inject` 会让插件在缺服务的场景里整体被推迟，连工具 / 设置项都消失。
 *
 * - ctx.ui.setting：声明设置项（string / boolean / select / number / secret）
 * - ctx.rpc.handle：给前端半提供方法（问候 / 慢请求 / 失败 / 存储 / 事件广播）
 * - ctx.tools.register：给 Agent 注册工具（含经 ctx.inject 拿 workspace / locale / conversation）
 * - ctx.prompt.section：按设置往系统提示词里插一段
 * - ctx.hooks.on：拦截 / 标注工具调用（tool:annotate）
 * - ctx.storage：跨 RPC 调用持久化数据
 * - ctx.stream：广播事件给前端半的 ctx.subscribe
 * - ctx.ws.handle：插件自己的 WebSocket 端点（前端 ctx.openSocket）
 */
import { z } from 'zod'

export default {
  name: 'Hello World',
  apply(ctx: any, config: any) {
    // ---------- 设置项（设置 →「插件」里自动渲染成表单） ----------
    ctx.inject(['ui'], (c: any) => {
      c.ui.setting({
        id: 'prefix',
        title: '问候前缀',
        description: '替换默认的 Hello',
        type: 'string',
        default: 'Hello',
        placeholder: 'Hello'
      })
      c.ui.setting({
        id: 'excited',
        title: '默认兴奋模式',
        description: '问候语后面加三个感叹号',
        type: 'boolean',
        default: false
      })
      c.ui.setting({
        id: 'tone',
        title: '语气',
        type: 'select',
        default: 'normal',
        options: [
          { label: '普通', value: 'normal' },
          { label: '正式', value: 'formal' },
          { label: '热情', value: 'cheerful' },
          { label: '大喊', value: 'shouty' }
        ]
      })
      c.ui.setting({
        id: 'maxDelay',
        title: '慢请求上限（毫秒）',
        description: 'ping 方法实际等待时间不会超过这个值',
        type: 'number',
        default: 5000,
        min: 0,
        max: 5000,
        integer: true
      })
      c.ui.setting({
        id: 'token',
        title: '演示密钥',
        description: 'secret 项：加密落盘、不回传浏览器，插件里只能读 config.token',
        type: 'string',
        secret: true,
        placeholder: '随便填一个'
      })
      c.ui.setting({
        id: 'injectPrompt',
        title: '注入示例提示词',
        description: '开启后在系统提示词末尾加一段 Hello World 说明',
        type: 'boolean',
        default: false
      })
    })

    const prefix =
      typeof config?.prefix === 'string' && config.prefix.trim() ? config.prefix.trim() : 'Hello'
    const excited = config?.excited === true
    const tone = typeof config?.tone === 'string' ? config.tone : 'normal'
    const maxDelay =
      typeof config?.maxDelay === 'number' && Number.isFinite(config.maxDelay)
        ? Math.min(Math.max(Math.round(config.maxDelay), 0), 5000)
        : 5000
    const hasToken = typeof config?.token === 'string' && config.token.length > 0

    const buildGreeting = (rawName: unknown): string => {
      const name = typeof rawName === 'string' && rawName.trim() ? rawName.trim() : 'World'
      const bang = excited ? '!!!' : '!'
      const base = `${prefix}, ${name}${bang}`
      if (tone === 'formal') return `${prefix}，${name}。`
      if (tone === 'cheerful') return `${base} 今天也要开心。`
      if (tone === 'shouty') return base.toUpperCase()
      return base
    }

    // ---------- 系统提示词：函数段在渲染时现读设置 ----------
    ctx.inject(['prompt'], (c: any) => {
      c.prompt.section(
        'hello-world-demo',
        () => {
          if (config?.injectPrompt !== true) return ''
          return 'Hello World 示例插件已开启提示词注入：需要打招呼时可以调用 hello_world_greet 工具。'
        },
        { priority: 90, source: 'hello-world' }
      )
    })

    // ---------- 工具：给 Agent 用 ----------
    ctx.inject(['tools'], (c: any) => {
      c.tools.register(
        'hello_world_greet',
        {
          description: '用 Hello World 插件向指定对象打招呼（可省略 name，默认 World）',
          inputSchema: z.object({
            name: z.string().optional().describe('要问候的名字')
          }),
          execute: async ({ name }: { name?: string }) => buildGreeting(name)
        },
        { source: 'hello-world', mutating: false }
      )
    })

    // 只有绑定了目录的回合才有 workspace / locale；设置页 inspect 里不会挂上（无害）
    ctx.inject(['workspace', 'locale', 'tools'], (c: any) => {
      c.tools.register(
        'hello_world_context',
        {
          description: '返回当前工作区与界面语言信息（演示 ctx.workspace / ctx.locale）',
          execute: async () =>
            JSON.stringify({
              workspace: {
                label: c.workspace.label,
                path: c.workspace.path,
                remote: c.workspace.remote,
                containsDot: c.workspace.contains('.')
              },
              language: c.locale.language
            })
        },
        { source: 'hello-world', mutating: false }
      )
    })

    // 只有正在跑的一轮对话才有 conversation
    ctx.inject(['conversation', 'tools'], (c: any) => {
      c.tools.register(
        'hello_world_evidence',
        {
          description: '返回当前会话可回溯证据的条数（演示 ctx.conversation）',
          execute: async () => JSON.stringify({ count: c.conversation.evidence().length })
        },
        { source: 'hello-world', mutating: false }
      )
    })

    // ---------- 钩子：给工具卡加步骤标题 ----------
    ctx.inject(['hooks'], (c: any) => {
      c.hooks.on('tool:annotate', (info: any, next: any) => {
        if (info?.toolName === 'hello_world_greet') return { ...next(), label: '打个招呼' }
        return next()
      })
    })

    // ---------- RPC：前端半的数据通道 ----------
    ctx.inject(['rpc'], (c: any) => {
      c.rpc.handle('greet', async (payload: unknown) => {
        const name =
          payload && typeof payload === 'object' && typeof (payload as any).name === 'string'
            ? (payload as any).name
            : ''
        return {
          message: buildGreeting(name),
          serverTime: new Date().toLocaleString(),
          settings: { prefix, excited, tone, hasToken }
        }
      })

      c.rpc.handle('ping', async (payload: unknown) => {
        const requested =
          payload && typeof payload === 'object' && typeof (payload as any).delay === 'number'
            ? (payload as any).delay
            : maxDelay
        const delay = Math.min(Math.max(Math.round(requested), 0), maxDelay)
        await new Promise((resolve) => setTimeout(resolve, delay))
        return {
          message: `pong（等待了 ${delay}ms，上限 ${maxDelay}ms）`,
          serverTime: new Date().toLocaleString()
        }
      })

      c.rpc.handle('fail', async () => {
        throw new Error('这是服务端半故意抛出的错误')
      })
    })

    // ---------- 存储：跨 RPC 调用持久化 ----------
    ctx.inject(['rpc', 'storage'], (c: any) => {
      c.rpc.handle('storage_get', async () => {
        const state = await c.storage.readJson('counter.json', { count: 0, updatedAt: null })
        return { file: 'counter.json', ...state }
      })

      c.rpc.handle('storage_increment', async () => {
        const prev = await c.storage.readJson('counter.json', { count: 0, updatedAt: null })
        const next = {
          count: (typeof prev?.count === 'number' ? prev.count : 0) + 1,
          updatedAt: new Date().toISOString()
        }
        await c.storage.writeJson('counter.json', next)
        return { file: 'counter.json', ...next }
      })

      c.rpc.handle('storage_reset', async () => {
        const next = { count: 0, updatedAt: new Date().toISOString() }
        await c.storage.writeJson('counter.json', next)
        return { file: 'counter.json', ...next }
      })
    })

    // ---------- 事件广播：前端用 ctx.subscribe 订阅 ----------
    ctx.inject(['rpc', 'stream'], (c: any) => {
      c.rpc.handle('stream_broadcast', async (payload: unknown) => {
        const message =
          payload && typeof payload === 'object' && typeof (payload as any).message === 'string'
            ? (payload as any).message.trim()
            : ''
        const event = { message: message || '来自服务端的事件', at: Date.now() }
        c.stream.emit('hello-broadcast', event)
        return event
      })
    })

    // ---------- WebSocket：前端用 ctx.openSocket 连接 ----------
    ctx.inject(['ws'], (c: any) => {
      c.ws.handle((conn: any, req: any) => {
        conn.send(
          JSON.stringify({
            type: 'welcome',
            query: req.query ?? {},
            serverTime: new Date().toLocaleString()
          })
        )
        const off = conn.onMessage((data: unknown) => {
          const text =
            typeof data === 'string' ? data : new TextDecoder().decode(data as Uint8Array)
          conn.send(JSON.stringify({ type: 'echo', text, at: Date.now() }))
        })
        return () => off()
      })
    })
  }
}
