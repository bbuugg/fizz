/**
 * MCP 配置工具组：列 / 增 / 改 / 删 MCP server（外部工具服务），外加「连上它、列出它
 * 自己提供哪些工具」的自检。
 *
 * ## 挂在哪
 * 与 `model-tools.ts` 同一批：**只挂给全局 AI 助手**
 * （`apps/server/src/server/assistant-turn.ts` 的 `scope: 'project'`）。普通项目会话不挂 ——
 * 它改的是全局设置（配好之后所有会话都能选），与 `project-tools` 同一条理由。
 *
 * ## 这组工具**不负责**让助手用上 MCP 工具
 * MCP 的启用是**会话级**的（`AgentConversation.mcpServerIds` + 输入框上方那颗扳手 pill）。
 * 助手这一轮的工具集在 `runAgent` 之前就定死了，在这儿新建一个 server 本轮也拿不到它的
 * 工具。所以回话里必须说清「配好了，去会话工具条里勾选」，别让用户以为配完自动生效。
 *
 * ## 审批口径（与 project-tools / model-tools 完全一致）
 * - `readonly` 档：所有变更直接拒绝；
 * - 其余档：变更**一律弹审批卡** —— stdio 配置的是「以后会被拉起来的命令」（等于往 agent
 *   的能力面里塞一个任意子进程），http/sse 的 headers 里常常是长期 token，动手前要让用户
 *   看一眼；
 * - `list_mcp_servers` / `list_mcp_server_tools` 不拦：前者只读配置，后者是「连一下、
 *   列工具、立刻断开」，与设置页那颗扳手按钮同源。
 *
 * ## 三条容易写错的地方
 * 1. **`domain.saveMcpServer` 是整份重建**：`args` 缺省写 `[]`，`env` / `headers` 不给就
 *    从结果里消失。所以「只改个名字」也必须把现有字段合并回来再整份写回 —— 直接用 patch
 *    调用会把参数、环境变量、请求头一起抹掉（`mergeMcpServerInput` 就是干这个的）。
 * 2. **`env` / `headers` 的值是凭据**：给模型看的视图只报键名（`envKeys` / `headerKeys`），
 *    值一律不写进对话上下文（与模型配置 `apiKey` 只报 `hasApiKey` 同一条口径）。
 * 3. **传输方式换了，另一组字段不清空**（domain 层故意的：切回去还在）。所以更新时不要
 *    「顺手把不用的那组删掉」—— 那不是本组的决定权。
 */
import { tool, type ToolSet } from 'ai'
import { z } from 'zod'
import type {
  McpServerConfig,
  McpServerInput,
  McpToolInfo,
  McpTransport
} from '@fizz/mcp/types'
import { normalizeMcpTransport } from '@fizz/mcp/types'
import { guardMutation, type MutationGuardDeps } from './project-tools'

/**
 * 工具组依赖：服务端注入 `domain.listMcpServers / saveMcpServer / deleteMcpServer` 与
 * `probeMcpServerTools`。签名全部结构化 —— `packages/tools` 不 import 服务端模块，
 * 也不在运行期 import `@fizz/mcp` 根入口（那边会把 MCP SDK 拖进来，只有服务端该付）。
 */
export interface McpToolsDeps extends MutationGuardDeps {
  mcp: {
    list(): McpServerConfig[]
    /** 整份 upsert（带 id = 更新，领域层不接受「只改一个字段」） */
    save(input: McpServerInput): McpServerConfig
    remove(id: string): McpServerConfig[]
    /** 连上 → listTools → 断开；与设置页「看工具」同一份实现 */
    probe(server: McpServerConfig): Promise<{ infos: McpToolInfo[]; errors: string[] }>
  }
}

/** 本组的工具名清单（与其它工具组同一风格，便于集中核对） */
export const MCP_TOOLS = [
  'list_mcp_servers',
  'list_mcp_server_tools',
  'create_mcp_server',
  'update_mcp_server',
  'delete_mcp_server'
] as const

/** 传输方式（zod 要具体字面量，与 `McpTransport` 一一对应） */
const TRANSPORT = z.enum(['stdio', 'http', 'sse'])

/** 键值对（环境变量 / 请求头）：值可能是 token，只进配置、不回显 */
const KV = z.record(z.string(), z.string())

/**
 * 更新时的补丁：**缺省 = 保持原样**，`null` = 显式清空。
 *
 * 为什么 `env` / `headers` 要三态：它们可能装着凭据，「不动它」和「把它清空」是两件事，
 * 靠「传空对象」区分不了（空对象也可能是用户手滑）。
 */
export interface McpServerPatch {
  name?: string
  transport?: McpTransport
  command?: string
  args?: string[]
  env?: Record<string, string> | null
  url?: string
  headers?: Record<string, string> | null
}

/** 比较两个键值对是否一致（不比值以外的顺序：键集 + 逐键值） */
function sameRecord(a?: Record<string, string>, b?: Record<string, string>): boolean {
  const left = a ?? {}
  const right = b ?? {}
  const keys = Object.keys(left)
  if (keys.length !== Object.keys(right).length) return false
  return keys.every((key) => left[key] === right[key])
}

/**
 * 把补丁并进现有配置，产出**可以直接交给 `saveMcpServer` 的整份入参**。
 *
 * 关键在「缺省保持原样」：`saveMcpServer` 收到什么就写什么，漏一个字段等于清空它。
 */
export function mergeMcpServerInput(current: McpServerConfig, patch: McpServerPatch): McpServerInput {
  const transport = patch.transport ?? normalizeMcpTransport(current.transport)
  const command = patch.command === undefined ? (current.command ?? '') : patch.command.trim()
  const url = patch.url === undefined ? (current.url ?? '') : patch.url.trim()
  const args = patch.args ?? current.args ?? []
  // 三态：缺省 = 沿用现值，null = 清空（不带这个键），对象 = 整份替换
  const env = patch.env === null ? undefined : (patch.env ?? current.env)
  const headers = patch.headers === null ? undefined : (patch.headers ?? current.headers)
  const rawName = patch.name === undefined ? current.name : patch.name.trim()
  return {
    // 名字留空就拿「命令 / 地址」顶上：与设置页同一条兜底，总得有个能认出来的标题
    name: rawName || (transport === 'stdio' ? command : url) || current.name,
    transport,
    ...(command ? { command } : {}),
    args,
    ...(env && Object.keys(env).length ? { env } : {}),
    ...(url ? { url } : {}),
    ...(headers && Object.keys(headers).length ? { headers } : {})
  }
}

/** 给模型看的视图：**只有键名，没有值**（env / headers 里常是 token） */
export function summarizeMcpServer(server: McpServerConfig): Record<string, unknown> {
  const transport = normalizeMcpTransport(server.transport)
  const envKeys = Object.keys(server.env ?? {})
  const headerKeys = Object.keys(server.headers ?? {})
  return {
    id: server.id,
    name: server.name,
    transport,
    ...(transport === 'stdio'
      ? {
          command: server.command ?? '',
          args: server.args ?? [],
          ...(envKeys.length ? { envKeys } : {})
        }
      : {
          url: server.url ?? '',
          ...(headerKeys.length ? { headerKeys } : {})
        })
  }
}

/** 一行摘要（与设置页列表同一份文案来源，但配置里的值不出现在这里） */
function summaryOf(server: McpServerConfig): string {
  const transport = normalizeMcpTransport(server.transport)
  if (transport !== 'stdio') return server.url ?? ''
  return [server.command ?? '', ...(server.args ?? [])].join(' ').trim()
}

/** 变更摘要（审批卡的正文）：逐项列出「改成了什么」，而不是笼统一句「更新配置」 */
export function describeMcpChanges(current: McpServerConfig, next: McpServerInput): string[] {
  const changes: string[] = []
  if (next.name !== current.name) changes.push(`Rename to "${next.name}"`)

  const prevTransport = normalizeMcpTransport(current.transport)
  const nextTransport = normalizeMcpTransport(next.transport)
  if (nextTransport !== prevTransport) changes.push(`Change transport to ${nextTransport}`)

  if ((next.command ?? '') !== (current.command ?? '')) {
    changes.push(next.command ? `Change launch command to ${next.command}` : 'Clear launch command')
  }
  const prevArgs = (current.args ?? []).join(' ')
  const nextArgs = (next.args ?? []).join(' ')
  if (prevArgs !== nextArgs) changes.push(`Change launch arguments to ${nextArgs || '(empty)'}`)
  if ((next.url ?? '') !== (current.url ?? '')) {
    changes.push(next.url ? `Change service URL to ${next.url}` : 'Clear service URL')
  }
  if (!sameRecord(current.env, next.env)) {
    const keys = Object.keys(next.env ?? {})
    changes.push(keys.length ? `Replace environment variables: ${keys.join(' / ')}` : 'Clear environment variables')
  }
  if (!sameRecord(current.headers, next.headers)) {
    const keys = Object.keys(next.headers ?? {})
    changes.push(keys.length ? `Replace headers: ${keys.join(' / ')}` : 'Clear headers')
  }
  return changes
}

/** 取一份配置；返回字符串 = 直接回给模型的说明（找不到） */
function findServer(deps: McpToolsDeps, id: string): McpServerConfig | string {
  const found = deps.mcp.list().find((item) => item.id === id)
  if (!found) return `MCP server not found: ${id} (use list_mcp_servers to get current ids).`
  return found
}

/** 配置好后要用户去哪勾选 —— 每一条变更类回话都带上，避免「配完以为就能用」 */
const ENABLE_HINT =
  'Configuration saved. MCP servers are **enabled per conversation**: select it from the MCP menu above the conversation input. It will connect and expose its tools next turn; this assistant does not gain those tools during the current turn.'

export function buildMcpTools(deps: McpToolsDeps): ToolSet {
  return {
    list_mcp_servers: tool({
      description: 'List saved MCP servers (external tool services): id, name, transport, plus the stdio command/args or the http/sse URL. Env vars and headers are reported by key only — their values may be tokens and are not exposed. Use it to get ids before editing or deleting. Note: configured is not enabled — a conversation must select it.',
      inputSchema: z.object({}),
      execute: async () => {
        const list = deps.mcp.list().map(summarizeMcpServer)
        if (!list.length) {
          return 'No MCP servers are configured. Use create_mcp_server to add one (first ask whether it uses a local stdio command or a remote http / sse URL).'
        }
        return JSON.stringify(list, null, 2)
      }
    }),

    list_mcp_server_tools: tool({
      description: 'Connect to one MCP server and list the tools it provides (then disconnect immediately — no lingering connection). Use it to verify a configuration: failures come back verbatim (stdio is usually a wrong command or missing dependency; http is usually a wrong URL or auth). Read-only, no approval.',
      inputSchema: z.object({
        id: z.string().describe('MCP server id (as returned by list_mcp_servers)')
      }),
      execute: async ({ id }) => {
        const server = findServer(deps, id)
        if (typeof server === 'string') return server
        try {
          const { infos, errors } = await deps.mcp.probe(server)
          return JSON.stringify(
            {
              ok: errors.length === 0,
              server: { id: server.id, name: server.name },
              count: infos.length,
              tools: infos.map((info) => ({
                name: info.name,
                ...(info.description ? { description: info.description.slice(0, 300) } : {})
              })),
              errors,
              ...(errors.length
                ? { hint: 'If it cannot connect, check the command / URL and authentication, update it with update_mcp_server, then retry. Do not repeatedly retry the same call.' }
                : {})
            },
            null,
            2
          )
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err)
          return `Probe failed: ${message}\nThe command or URL may be incorrect; update it with update_mcp_server and try again.`
        }
      }
    }),

    create_mcp_server: tool({
      description: 'Add an MCP server. **stdio** (local subprocess) takes command + args + env, executed on the machine running the agent (npx / uvx / absolute paths all work); **http / sse** (remote) takes url + headers, with auth tokens in headers. The name may be omitted (falls back to the command/URL). Saving only makes it selectable — a conversation still has to enable it. A confirmation card is shown first.',
      inputSchema: z.object({
        name: z.string().optional().describe('Display name; defaults to the command/URL'),
        transport: TRANSPORT.optional().describe('Transport; defaults to stdio'),
        command: z.string().optional().describe('stdio: launch command, e.g. npx'),
        args: z.array(z.string()).optional().describe('stdio: launch args, e.g. ["-y", "@modelcontextprotocol/server-filesystem", "D:/data"]'),
        env: KV.optional().describe('stdio: env vars (values may be tokens and are never echoed)'),
        url: z.string().optional().describe('http / sse: service URL, e.g. https://example.com/mcp'),
        headers: KV.optional().describe('http / sse: headers, e.g. Authorization=Bearer … (never echoed)')
      }),
      execute: async ({ name, transport, command, args, env, url, headers }, options) => {
        const kind: McpTransport = transport ?? 'stdio'
        const stdio = kind === 'stdio'
        const trimmedCommand = command?.trim() ?? ''
        const trimmedUrl = url?.trim() ?? ''
        if (stdio && !trimmedCommand) {
          return 'stdio requires command (e.g. npx, uvx, or an executable’s absolute path).'
        }
        if (!stdio && !trimmedUrl) {
          return `${kind} requires url (the remote MCP service URL).`
        }
        const label = name?.trim() || (stdio ? trimmedCommand : trimmedUrl)
        const detail = stdio
          ? [trimmedCommand, ...(args ?? [])].join(' ')
          : trimmedUrl
        const envKeys = Object.keys(env ?? {})
        const headerKeys = Object.keys(headers ?? {})
        const refused = await guardMutation(deps, {
          needsConfirm: true,
          denied: 'The MCP server was not created',
          command: `Create MCP server "${label}" (${kind}: ${detail}${
            envKeys.length ? `, environment variables ${envKeys.join(' / ')}` : ''
          }${headerKeys.length ? `, headers ${headerKeys.join(' / ')}` : ''})`,
          toolCallId: options.toolCallId,
          toolName: 'create_mcp_server'
        })
        if (refused) return refused
        try {
          const saved = deps.mcp.save({
            name: label,
            transport: kind,
            ...(stdio
              ? {
                  ...(trimmedCommand ? { command: trimmedCommand } : {}),
                  args: args ?? [],
                  ...(envKeys.length ? { env } : {})
                }
              : {
                  ...(trimmedUrl ? { url: trimmedUrl } : {}),
                  ...(headerKeys.length ? { headers } : {})
                })
          })
          return JSON.stringify({ ok: true, server: summarizeMcpServer(saved), note: ENABLE_HINT }, null, 2)
        } catch (err) {
          throw err instanceof Error ? err : new Error(String(err))
        }
      }
    }),

    update_mcp_server: tool({
      description: 'Update a saved MCP server. **Pass only the fields to change; the rest stay as-is** (name / transport / command / args / env / URL / headers). Pass null for env or headers to clear them, an object to replace them wholesale, or omit to keep them. Switching transport keeps the other group (so switching back still works) instead of deleting it. Selection is keyed by id, so it survives edits. A confirmation card is shown first.',
      inputSchema: z.object({
        id: z.string().describe('MCP server id (as returned by list_mcp_servers)'),
        name: z.string().optional().describe('New display name'),
        transport: TRANSPORT.optional().describe('New transport'),
        command: z.string().optional().describe('stdio: new launch command'),
        args: z.array(z.string()).optional().describe('stdio: new launch args (replaces wholesale; [] clears)'),
        env: KV.nullable().optional().describe('stdio: env vars (null clears, omitted keeps)'),
        url: z.string().optional().describe('http / sse: new service URL'),
        headers: KV.nullable().optional().describe('http / sse: headers (null clears, omitted keeps)')
      }),
      execute: async ({ id, ...patch }, options) => {
        const current = findServer(deps, id)
        if (typeof current === 'string') return current
        const next = mergeMcpServerInput(current, patch)
        const changes = describeMcpChanges(current, next)
        if (!changes.length) {
          return 'No changes provided. Specify at least one field (name / transport / command / args / env / url / headers) with a value different from the current one.'
        }
        const refused = await guardMutation(deps, {
          needsConfirm: true,
          denied: 'The MCP server was not updated',
          command: `Update MCP server "${current.name}": ${changes.join('; ')}`,
          toolCallId: options.toolCallId,
          toolName: 'update_mcp_server'
        })
        if (refused) return refused
        try {
          const saved = deps.mcp.save({ ...next, id: current.id })
          return JSON.stringify({ ok: true, server: summarizeMcpServer(saved), changes }, null, 2)
        } catch (err) {
          throw err instanceof Error ? err : new Error(String(err))
        }
      }
    }),

    delete_mcp_server: tool({
      description: 'Delete an MCP server configuration. Re-adding means re-entering everything; conversations that selected it stop connecting next turn (its tools disappear). Confirm the target with list_mcp_servers and restate its name and command/URL before deleting. A confirmation card is shown first.',
      inputSchema: z.object({
        id: z.string().describe('MCP server id (as returned by list_mcp_servers)')
      }),
      execute: async ({ id }, options) => {
        const current = findServer(deps, id)
        if (typeof current === 'string') return current
        const transport = normalizeMcpTransport(current.transport)
        const refused = await guardMutation(deps, {
          needsConfirm: true,
          denied: 'The MCP server was not deleted',
          command: `Delete MCP server "${current.name}" (${transport}: ${summaryOf(current)}). Conversations that selected it will no longer connect next turn.`,
          toolCallId: options.toolCallId,
          toolName: 'delete_mcp_server'
        })
        if (refused) return refused
        try {
          deps.mcp.remove(current.id)
          return JSON.stringify({ ok: true, removed: current.name, note: 'Removed from configuration.' }, null, 2)
        } catch (err) {
          throw err instanceof Error ? err : new Error(String(err))
        }
      }
    })
  }
}
