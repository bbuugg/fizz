/**
 * MCP 工具集构建（无 Electron）：按配置连接 MCP server（stdio / http / sse），
 * 把工具转成 宿主 ToolSet。
 *
 * 设计上与桌面端 `services/ai/mcp.ts` 同构，但**不依赖 storage**——配置由调用方传入，
 * 这样 server / cli 都能用同一份逻辑，桌面端换成 server 后端后也无需再维护自己那份。
 * 连接是惰性的：只在「列工具 / 真正跑一轮」时按需拉起，不在配置时预连。
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { defineTool as dynamicTool, type ToolSet } from '@fizz/plugin'
import { existsSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import type { McpOAuthProvider } from './oauth'
import {
  normalizeMcpTransport,
  type McpContentPart,
  type McpServerConfig,
  type McpServerTarget,
  type McpToolCallResult,
  type McpToolDefinition,
  type McpToolInfo
} from './types'

interface McpServerState {
  config: McpServerConfig
  client: Client | null
  error?: string
}

const CONNECT_TIMEOUT_MS = 15000

/** 子进程 stderr 留多少字节：够看清 npx / npm 的报错尾巴，又不至于把整段安装日志塞进设置页 */
const STDERR_TAIL_BYTES = 4000

/** 造好的 transport + 取「子进程 stderr 尾巴」的口子（`http` / `sse` 恒为空串） */
interface BuiltTransport {
  transport: Transport
  stderrTail: () => string
}

/**
 * 打包后的 GUI 进程 PATH 里常常没有 node / npx —— 这是「dev 能连、装完就 -32000」的头号原因。
 *
 * 实测（Windows + mise）：终端里 `npx` 解析到 `%LOCALAPPDATA%\mise\shims\npx.exe`；而从
 * 开始菜单启动的打包应用 PATH 里没有它，子进程压根没起来。SDK 默认把子进程 stderr
 * `inherit` 掉，GUI 进程又没有控制台，最后用户只看到一句 `MCP error -32000: Connection closed`
 * （真正的 `'npx' 不是内部或外部命令` 被吞了）。
 *
 * 这里只补「装了就在这儿」的目录：**存在、且不在当前 PATH 里**才前置，不覆盖用户显式配的 env。
 */
function stdioExtraPathDirs(): string[] {
  if (process.platform === 'win32') {
    const programFiles = process.env.ProgramFiles ?? process.env.PROGRAMFILES ?? ''
    const appData = process.env.APPDATA ?? ''
    const localAppData = process.env.LOCALAPPDATA ?? ''
    const userProfile = process.env.USERPROFILE ?? ''
    return [
      programFiles && join(programFiles, 'nodejs'),
      appData && join(appData, 'npm'),
      // 版本管理器（mise / scoop）把可执行文件挂在 shims 目录：只进终端 PATH，GUI 进程通常拿不到
      localAppData && join(localAppData, 'mise', 'shims'),
      userProfile && join(userProfile, '.local', 'share', 'mise', 'shims'),
      userProfile && join(userProfile, 'scoop', 'shims')
    ].filter((dir): dir is string => Boolean(dir) && existsSync(dir))
  }
  if (process.platform === 'darwin') {
    // 从 Dock / Finder 起的 GUI 进程 PATH 只有 /usr/bin:/bin:/usr/sbin:/sbin
    return ['/opt/homebrew/bin', '/usr/local/bin'].filter((dir) => existsSync(dir))
  }
  return []
}

/**
 * stdio 子进程的环境：**整份继承**父进程，再让用户配的 env 覆盖，最后补齐 PATH。
 *
 * 不能只把 `config.env` 交给 SDK：它只透传 12 个 Windows 变量（`APPDATA` / `PATH` /
 * `SYSTEMROOT` …），**连 `PATHEXT` 都没有**。而 mise / volta / nvm 的 shim 正是靠
 * `PATHEXT` 去找真实二进制，缺了会报一句极具误导性的
 * `mise ERROR No version is set for shim: npx`（实测：全量 env 正常工作，只摘掉
 * `PATHEXT` 就必现，补回 `.COM;.EXE;.BAT;.CMD` 立刻恢复；`MISE_NODE_VERSION` 之类没用）。
 * 同理被丢掉的还有 `HTTP(S)_PROXY` 与 `npm_config_*` —— npx 装包会因此静默失败。
 */
function stdioEnv(config: McpServerTarget): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value
  }
  Object.assign(env, config.env ?? {})
  // 连父进程都没有 PATHEXT（GUI 进程偶尔如此）时也得给上，否则任何 .cmd 包装器都解析不到
  if (process.platform === 'win32' && !env.PATHEXT) env.PATHEXT = '.COM;.EXE;.BAT;.CMD'
  const key = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH'
  const current = (env[key] ?? '').split(delimiter).filter(Boolean)
  const extra = stdioExtraPathDirs().filter((dir) => !current.includes(dir))
  if (extra.length) env[key] = [...extra, ...current].join(delimiter)
  return env
}

/**
 * 解子进程 stderr：Windows 上 `cmd.exe` 的报错是控制台代码页（GBK），node 写的才是 UTF-8。
 *
 * 先按 UTF-8 解，出现替换字符再按 GBK 重解 —— 否则 `'npx' 不是内部或外部命令` 会变成
 * 一串 `'npx' �����ڲ����ⲿ���`，比不显示还难查。
 */
function decodeStderr(buf: Buffer): string {
  const utf8 = buf.toString('utf8')
  if (process.platform !== 'win32' || !utf8.includes('\uFFFD')) return utf8
  try {
    return new TextDecoder('gbk').decode(buf)
  } catch {
    return utf8
  }
}

/**
 * 旧版 SSE server 仍需要连：SDK 把 `SSEClientTransport` 标了弃用，这里按「延迟加载 +
 * 结构类型」取构造器，既保留旧 server 兼容，又不把弃用诊断带进项目源码。
 */
interface SseTransportConstructor {
  new (url: URL, opts?: { requestInit?: RequestInit; authProvider?: McpOAuthProvider }): Transport
}

async function createSseTransport(
  url: URL,
  requestInit: RequestInit,
  authProvider?: McpOAuthProvider
): Promise<Transport> {
  const mod = (await import('@modelcontextprotocol/sdk/client/sse.js')) as unknown as {
    SSEClientTransport: SseTransportConstructor
  }
  return new mod.SSEClientTransport(url, {
    requestInit,
    ...(authProvider ? { authProvider } : {})
  })
}

/**
 * 按配置造 transport —— 三种方式的**唯一**分叉点（列工具 / 真正跑一轮都走这里，
 * 免得两处各写一遍、跑偏）。
 *
 * `http` / `sse` 走远端地址，没有子进程要关；`sse` 是协议里的旧版（服务端还在用时选它），
 * 新服务一律 `http`。headers 直接进 `requestInit`，让 `Authorization` 之类的鉴权能透传。
 *
 * `stdio` 那条额外做两件排障相关的事（见 `stdioExtraPathDirs` / `decodeStderr`）：
 * 补 PATH、把子进程 stderr 收下来，否则连不上时只剩 `-32000 Connection closed` 一句。
 */
async function createTransport(
  config: McpServerTarget,
  options: { cwd?: string; authProvider?: McpOAuthProvider } = {}
): Promise<BuiltTransport> {
  const transport = normalizeMcpTransport(config.transport)
  if (transport === 'stdio') {
    if (!config.command?.trim()) throw new Error('Missing launch command.')
    const stdio = new StdioClientTransport({
      command: config.command.trim(),
      args: config.args ?? [],
      env: stdioEnv(config),
      ...(options.cwd ? { cwd: options.cwd } : {}),
      // SDK 默认 `inherit`：dev 从终端跑能看见，打包后的 GUI 进程没有控制台，等于把原因丢掉
      stderr: 'pipe'
    })
    let tail = Buffer.alloc(0)
    stdio.stderr?.on('data', (chunk: Buffer) => {
      tail = Buffer.concat([tail, chunk])
      if (tail.length > STDERR_TAIL_BYTES) tail = tail.subarray(tail.length - STDERR_TAIL_BYTES)
    })
    return { transport: stdio, stderrTail: () => decodeStderr(tail).trim() }
  }
  if (!config.url?.trim()) throw new Error('Missing service URL.')
  const url = new URL(config.url.trim())
  const requestInit: RequestInit = config.headers ? { headers: config.headers } : {}
  const authProvider = options.authProvider
  return {
    transport:
      transport === 'sse'
        ? await createSseTransport(url, requestInit, authProvider)
        : new StreamableHTTPClientTransport(url, {
            requestInit,
            ...(authProvider ? { authProvider } : {})
          }),
    stderrTail: () => ''
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error(`${label} timed out (${ms}ms).`)), ms)
    )
  ])
}

/**
 * 把「连不上」翻译成一句能查的话。
 *
 * `MCP error -32000: Connection closed` 只说明「子进程没了」，真正的原因（`'npx' 不是
 * 内部或外部命令`、npm 装包失败、版本管理器解析不到 node）全在子进程 stderr 里，所以
 * 一定带上；stderr 一个字节都没有时，才补一条「PATH 里可能没有 node / npx」的提示 ——
 * 那正是打包后最常见、也最容易被误当成「MCP 坏了」的情况。
 */
function describeFailure(config: McpServerTarget, err: unknown, stderr: string): string {
  const message = err instanceof Error ? err.message : String(err)
  const lines = [`MCP[${config.name}] ${message}`]
  const oauthFailure =
    (err instanceof Error && (err.name === 'McpOAuthRequiredError' || err.name === 'UnauthorizedError')) ||
    /unauthoriz|oauth|\b401\b/i.test(message)
  if (oauthFailure && !/授权|authoriz/i.test(message)) {
    lines.push('需要 OAuth 授权：请到 设置 → MCP 点击「去授权」完成后再试。')
  }
  if (stderr) {
    lines.push(`--- subprocess stderr ---\n${stderr}`)
    // mise / volta 的 shim 找不到真实二进制时会谎称「没设版本」，值得点破一句
    if (/No version is set for shim/i.test(stderr)) {
      lines.push(
        '(The version manager shim could not find the actual Node executable; this does not mean the version is missing. Set command to the absolute path of the real npx executable, not the shims directory, or add `PATHEXT=.COM;.EXE;.BAT;.CMD` to env.)'
      )
    }
    return lines.join('\n')
  }
  if (/\bENOENT\b/.test(message) || /-32000|Connection closed/i.test(message)) {
    lines.push(
      'The subprocess did not start, or exited immediately without writing to stderr. In packaged builds, the most common cause is that PATH does not include ' +
        'node / npx (the terminal has it but the GUI application does not). Set command to an absolute path ' +
        '(for example, C:\\Program Files\\nodejs\\npx.cmd on Windows), or add PATH to env and retry.'
    )
  }
  return lines.join('\n')
}

export interface McpToolset {
  tools: ToolSet
  infos: McpToolInfo[]
  errors: string[]
}

export interface ConnectMcpClientOptions {
  /** stdio 子进程的工作目录（Playwright MCP 把工作区根目录当 cwd，文件读写限制在这里） */
  cwd?: string
  timeoutMs?: number
  clientName?: string
  clientVersion?: string
  /** OAuth 模式下的 authProvider（http / sse） */
  authProvider?: McpOAuthProvider
}

export interface McpClientHandle {
  readonly closed: boolean
  stderrTail(): string
  listTools(options?: { timeoutMs?: number }): Promise<McpToolDefinition[]>
  callTool(
    name: string,
    args?: Record<string, unknown>,
    options?: { signal?: AbortSignal; timeoutMs?: number }
  ): Promise<McpToolCallResult>
  close(): Promise<void>
}

function normalizeMcpContent(content: unknown): McpContentPart[] {
  if (!Array.isArray(content)) return []
  const parts: McpContentPart[] = []
  for (const raw of content) {
    if (!raw || typeof raw !== 'object') continue
    const block = raw as Record<string, unknown>
    if (block.type === 'text' && typeof block.text === 'string') {
      parts.push({ type: 'text', text: block.text })
      continue
    }
    if (
      (block.type === 'image' || block.type === 'audio') &&
      typeof block.data === 'string' &&
      typeof block.mimeType === 'string'
    ) {
      parts.push({ type: block.type, data: block.data, mimeType: block.mimeType })
      continue
    }
    if (block.type === 'resource' && block.resource && typeof block.resource === 'object') {
      const resource = block.resource as Record<string, unknown>
      if (typeof resource.uri === 'string') {
        const mimeType = typeof resource.mimeType === 'string' ? resource.mimeType : undefined
        if (typeof resource.text === 'string') {
          parts.push({ type: 'resource', resource: { uri: resource.uri, mimeType, text: resource.text } })
        } else if (typeof resource.blob === 'string') {
          parts.push({ type: 'resource', resource: { uri: resource.uri, mimeType, blob: resource.blob } })
        }
        continue
      }
    }
    if (block.type === 'resource_link' && typeof block.uri === 'string') {
      parts.push({
        type: 'resource-link',
        uri: block.uri,
        ...(typeof block.name === 'string' ? { name: block.name } : {}),
        ...(typeof block.description === 'string' ? { description: block.description } : {}),
        ...(typeof block.mimeType === 'string' ? { mimeType: block.mimeType } : {})
      })
      continue
    }
    parts.push({ type: 'text', text: JSON.stringify(block) })
  }
  return parts
}

/**
 * 连一个 MCP server 并返回**可复用**的客户端句柄（列工具 / 多次调用 / 显式关闭）。
 *
 * 与 {@link buildMcpToolset} 的区别：这里不把工具包成 宿主 ToolSet，也不把结果压成
 * 纯文本 —— 给内置浏览器桥接（`@playwright/mcp`）和 hosted MCP 出口复用同一套 stdio
 * 启动排障（PATH / stderr 尾巴）与内容归一化。
 */
export async function connectMcpClient(
  config: McpServerTarget,
  options: ConnectMcpClientOptions = {}
): Promise<McpClientHandle> {
  let built: BuiltTransport | null = null
  try {
    built = await createTransport(config, {
      cwd: options.cwd,
      ...(options.authProvider ? { authProvider: options.authProvider } : {})
    })
    const client = new Client({
      name: options.clientName ?? 'fizz',
      version: options.clientVersion ?? '0.1.0'
    })
    await withTimeout(
      client.connect(built.transport),
      options.timeoutMs ?? CONNECT_TIMEOUT_MS,
      `Connect to ${config.name}`
    )

    let closed = false
    client.onclose = () => {
      closed = true
    }

    return {
      get closed() {
        return closed
      },
      stderrTail: built.stderrTail,
      async listTools(listOptions) {
        const result = await client.listTools(undefined, {
          timeout: listOptions?.timeoutMs ?? CONNECT_TIMEOUT_MS
        })
        return result.tools.map((tool) => ({
          name: tool.name,
          ...(tool.title ? { title: tool.title } : {}),
          ...(tool.description ? { description: tool.description } : {}),
          inputSchema: tool.inputSchema as Record<string, unknown>,
          ...(tool.annotations ? { annotations: tool.annotations } : {})
        }))
      },
      async callTool(name, args = {}, callOptions) {
        const result = (await client.callTool(
          { name, arguments: args },
          undefined,
          {
            ...(callOptions?.signal ? { signal: callOptions.signal } : {}),
            ...(callOptions?.timeoutMs ? { timeout: callOptions.timeoutMs } : {})
          }
        )) as CallToolResult
        return {
          content: normalizeMcpContent(result.content),
          isError: result.isError === true,
          ...(result.structuredContent !== undefined
            ? { structuredContent: result.structuredContent }
            : {})
        }
      },
      async close() {
        closed = true
        await client.close().catch(() => undefined)
        await built?.transport.close().catch(() => undefined)
      }
    }
  } catch (err) {
    // 超时的话 connect 还悬着、子进程也还活着：主动收一次，别留孤儿
    await built?.transport.close().catch(() => undefined)
    throw new Error(describeFailure(config, err, built?.stderrTail() ?? ''))
  }
}

/**
 * 构建合并后的 宿主 ToolSet（工具名冲突时以 server 名为前缀）。
 * 同时返回工具信息与连接错误，供 MCP 设置页预览。
 *
 * ⚠️ **调用方负责筛选**：这里不做任何启用 / 白名单过滤，传进来的都会去连。
 * 会话链路传的是「这个会话选中的那批」（`AgentConversation.mcpServerIds`），
 * 预览端点传的才是全部 —— 见各自调用点。
 */
export interface BuildMcpToolsetOptions {
  /** 按 server 配置取 OAuth authProvider（仅 `auth: 'oauth'` 的 http / sse 需要） */
  authProvider?: (config: McpServerConfig) => McpOAuthProvider | undefined
}

export async function buildMcpToolset(
  configs: McpServerConfig[],
  options: BuildMcpToolsetOptions = {}
): Promise<McpToolset> {
  const tools: ToolSet = {}
  const infos: McpToolInfo[] = []
  const errors: string[] = []

  await Promise.all(
    configs.map(async (config) => {
      let state: McpServerState = { config, client: null }
      let built: BuiltTransport | null = null
      try {
        const client = new Client({ name: 'fizz', version: '0.1.0' })
        const authProvider = options.authProvider?.(config)
        built = await createTransport(config, authProvider ? { authProvider } : {})
        await withTimeout(
          client.connect(built.transport),
          CONNECT_TIMEOUT_MS,
          `Connect to ${config.name}`
        )
        state = { config, client }
      } catch (err) {
        // 超时的话 connect 还悬着、子进程也还活着：主动收一次，别留孤儿
        await built?.transport.close().catch(() => undefined)
        errors.push(describeFailure(config, err, built?.stderrTail() ?? ''))
        return
      }

      try {
        const result = await state.client!.listTools()
        for (const t of result.tools) {
          const dupe = result.tools.some((o) => o.name === t.name && o !== t)
          const name = dupe ? `${config.name}__${t.name}` : t.name
          tools[name] = dynamicTool({
            description: t.description ?? `MCP tool ${t.name}`,
            parameters: t.inputSchema as Record<string, unknown>,
            // 来源标记：只随工具对象在进程内流转，不发给模型。内置插件 mcp-tool-search
            // 靠它识别 MCP 工具并拿 server 名做检索加权（注册来源 `mcp` 是另一个信号）。
            metadata: { mcpServer: config.name },
            execute: async (
              input: unknown,
              options?: { abortSignal?: AbortSignal }
            ) => {
              /*
               * `intent` 由内置插件注入、并在校验阶段被摘掉（`plugins/tool-intent`），
               * 所以这里拿到的是干净的业务入参，直接转发即可 —— 不需要再摘字段。
               */
              const args =
                input && typeof input === 'object' && !Array.isArray(input)
                  ? (input as Record<string, unknown>)
                  : {}
              const signal = options?.abortSignal
              if (signal?.aborted) {
                return 'The user stopped this MCP tool call; do not retry it this turn.'
              }
              try {
                const res = (await state.client!.callTool(
                  {
                    name: t.name,
                    arguments: args
                  },
                  undefined,
                  signal ? { signal } : undefined
                )) as CallToolResult
                const isError = res.isError === true
                const text = (res.content ?? [])
                  .map((c) =>
                    c.type === 'text' && 'text' in c ? c.text : JSON.stringify(c)
                  )
                  .join('\n')
                return isError ? `[MCP tool error] ${text}` : text
              } catch (err) {
                if (signal?.aborted) {
                  return 'The user stopped this MCP tool call; do not retry it this turn.'
                }
                return `[MCP tool call failed] ${err instanceof Error ? err.message : String(err)}`
              }
            }
          })
          infos.push({ serverName: config.name, name, description: t.description })
        }
      } catch (err) {
        errors.push(
          `MCP[${config.name}] failed to list tools: ${err instanceof Error ? err.message : String(err)}`
        )
      }
    })
  )
  return { tools, infos, errors }
}

/**
 * 探**单个** MCP server 自己的工具清单：连上 → `listTools` → **立刻把连接收掉**。
 *
 * 与 `buildMcpToolset` 的分工：
 * - 那个返回的 ToolSet 需要连接一直活着（工具要能被真正调用），所以它**不能**关；
 * - 这个是「看一眼就走」，必须在 finally 里 close —— 否则用户每点一次「工具」，
 *   服务端就多留一个常驻连接（stdio 是子进程，http/sse 则是挂着的 SSE 流）。
 *
 * 工具名**不加 server 前缀**（`buildMcpToolset` 只在多个 server 撞名时才加）：
 * 这里回答的是「这个 server 自己提供了哪些工具」，就该是它自己报的名字。
 */
export async function probeMcpServerTools(
  config: McpServerTarget,
  options: { authProvider?: McpOAuthProvider } = {}
): Promise<{ infos: McpToolInfo[]; errors: string[] }> {
  const infos: McpToolInfo[] = []
  const errors: string[] = []
  let client: Client | null = null
  let built: BuiltTransport | null = null
  try {
    client = new Client({ name: 'fizz', version: '0.1.0' })
    built = await createTransport(config, options.authProvider ? { authProvider: options.authProvider } : {})
    await withTimeout(
      client.connect(built.transport),
      CONNECT_TIMEOUT_MS,
      `Connect to ${config.name}`
    )
    const result = await withTimeout(
      client.listTools(),
      CONNECT_TIMEOUT_MS,
      `List tools from ${config.name}`
    )
    for (const t of result.tools) {
      infos.push({ serverName: config.name, name: t.name, description: t.description })
    }
  } catch (err) {
    errors.push(describeFailure(config, err, built?.stderrTail() ?? ''))
  } finally {
    // close() 对 stdio 会连子进程一起收掉、对 http/sse 会掐掉那条 SSE 流；
    // 失败无所谓（远端可能已经自己断了）。超时那条路也靠它收尾，别留孤儿进程
    await client?.close().catch(() => undefined)
  }
  return { infos, errors }
}
