/**
 * 会话路由：列表（无消息）/ 创建。
 *
 * 列表默认不带消息体（消息可能很大，列表只要元信息）。
 * 桌面端引导加载需要全文，用 ?full=1 让服务端返回含完整消息的会话全集。
 */
import { randomUUID } from 'node:crypto'
import { isContainerWorkspace, isRemoteWorkspace } from '@fizz/workspace/workspace-types'
import { isLocalConversationId } from '@fizz/workspace/conversation-types'
import { abortAcpTurn, createAcpSession } from '@fizz/acp'
import { domain, markDirty } from '@/lib/server/state'
import { acpMcpServers } from '@/lib/server/acp-mcp'
import { refreshAcpSessionState } from '@/lib/server/acp-session-state'
import {
  conversationCreateFields, recoveryVersion,
  type ConversationCreateBody
} from '@/lib/server/conversation-create-fields'
import { describeError, jsonError, parseJsonBody } from '@/app/api/_lib/auth'

export async function GET(request: Request) {
  const url = new URL(request.url)
  if (url.searchParams.get('full') === '1') {
    return Response.json(domain.listConversationsFull())
  }
  return Response.json(domain.listConversations())
}

// 单进程内覆盖目录检查与 ACP session/new 的所有 await，避免双击启动两次进程。
const creating = new Map<string, Promise<Response>>()

export async function POST(request: Request) {
  /**
   * 请求体字段的取舍**只在 `conversationCreateFields` 一处**。
   *
   * 以前这里内联了一份 `parseJsonBody<{...}>` 类型，漏掉 `mcpServerIds` /
   * `browserSettings` 两个字段 —— 草稿页勾的 MCP 与开的浏览器传到服务端后被直接丢掉，
   * 落库的会话是「全不选 + 关」，下次清单刷新就把界面覆盖回去。
   */
  const input = await parseJsonBody<ConversationCreateBody>(request)
  if (!input) return jsonError(400, '请求体不是合法 JSON')

  /**
   * 归属解析：
   *
   * - **必须给 `workspaceId`**（必须是登记过、目录还在的项目）；
   * - 没给 = 用户还没选项目：直接 400，由前端提示先选项目；会话归属必须在落库前明确。
   */
  if (input.id === undefined) return create(input, randomUUID())
  const id = input.id
  if (!isLocalConversationId(id)) return jsonError(400, '无效的会话 ID')
  const pending = creating.get(id)
  if (pending) await pending
  const existing = domain.getConversation(id)
  if (existing) {
    // 只找回同工作区、同后端（ACP 还需同 Agent）的空会话，不直接写入重试请求的选择。
    // 模型可以在丢回包后改变，由客户端用 recoveryVersion 做条件 PATCH。
    if (existing.workspaceId !== input.workspaceId || existing.messages.length || input.messages?.length ||
        (existing.backend ?? 'builtin') !== (input.backend ?? 'builtin') ||
        (existing.backend === 'acp' && existing.configId !== input.configId) ||
        (input.acpSessionId && existing.acpSessionId !== input.acpSessionId)) {
      return jsonError(409, '会话 ID 已被使用')
    }
    return Response.json({ ...existing, messageCount: 0, recoveryVersion: recoveryVersion(existing) })
  }
  if (pending) return jsonError(409, '创建会话未完成，请重试')
  const task = create(input, id)
  creating.set(id, task)
  try { return await task } finally { creating.delete(id) }
}

async function create(input: ConversationCreateBody, id: string) {
  if (!input.workspaceId) return jsonError(400, '请先选择一个项目：会话必须归属某个项目')
  const workspace = domain.getWorkspace(input.workspaceId)
  if (!workspace) return jsonError(400, '工作区不存在，请先创建工作区')
  const workspaceId = workspace.id
  /**
   * 目录被删 / 被移走：登记表里还在，但建会话必然落空（要往目录里建 `.fizz/conversation/`，
   * 会话跑起来也要它）。**所有新建入口共用这一处**（侧栏按钮 / 命令面板 / 快捷键 /
   * 空白页写回）—— 前端的禁用只是体验，这里才是真拦。
   *
   * `dirMissing` 是巡检（30s 一轮）给的结论，快但可能慢半拍，所以这里**自己再 stat 一次**
   * 做权威判定：目录刚被删、巡检还没跑到的那几秒里也能立刻拒掉。
   * `path` 为空的虚拟工作区（「任务」）没有目录概念，跳过。
   */
  const remote = isRemoteWorkspace(workspace)
  if (remote) {
    // 远端目录不能在本机 stat：「目录在不在」只认巡检给的结论（SFTP 探测，连不上不置位）。
    // 这里不额外连一次 SSH —— 建会话本身不等同于要用远端，连不上应该由本轮对话明确报错。
    if (workspace.dirMissing) {
      return jsonError(400, `远端工作区目录不存在：${workspace.path}（可能已被删除或移动）`)
    }
    if (input.backend === 'acp') {
      return jsonError(400, '远端工作区首期不支持外部 Agent（ACP），请改用内置 Agent')
    }
  } else if (workspace.path && !(await domain.isWorkspaceDirAvailable(workspace.path))) {
    return jsonError(400, `工作区目录不存在：${workspace.path}（可能已被删除或移动）`)
  }
  /**
   * 容器型项目里跑的是我们自己的内置 Agent 运行时，**没有 ACP 客户端** —— 容器轮次入口
   * 也按同一条判据拒 ACP（见 `server/container-projects/turn.ts`）。模型下拉已经把那一组
   * 置为不可选，这里是真拦，挡住绕过界面的请求，别等发出去才在轮次里失败。
   */
  if (isContainerWorkspace(workspace) && input.backend === 'acp') {
    return jsonError(400, '容器型项目只支持内置模型（不支持 ACP Agent），请改用内置模型')
  }

  /**
   * ACP 会话：**先 `session/new` 再落库**。
   *
   * 新建时就要把 agent 侧的 sessionId 与它广告的档位绑定到会话，所以这里先建真的 agent 会话；
   * 失败（命令不存在 / 不是 ACP agent / agent 报错）一律**不留会话**，并把已 spawn 的进程收掉。
   *
   * ⚠️ **带 `acpSessionId` 的例外**（导入既有会话）：那是把 agent 侧已经存在的会话绑到本地，
   * 不能再 `session/new`（会另造一个新会话、把导入的那个丢掉）—— 直接走下面的普通落库分支。
   */
  if (input.backend === 'acp' && !input.acpSessionId) {
    // 工作区存在性与「目录还在不在」上面已经查过，这里只剩 ACP 自己的要求：
    // 外部 agent 要一个真实 cwd 才能起进程 —— path 为空的虚拟工作区直接拒
    const workspacePath = workspace.path
    if (!workspacePath) return jsonError(400, 'ACP 会话需要绑定到有目录的工作区')
    let agent
    try {
      agent = domain.resolveAcpAgent(input.configId ?? '')
    } catch (err) {
      const { status, message } = describeError(err)
      return jsonError(status, message)
    }
    try {
      const ready = await createAcpSession({
        agent,
        conversationId: id,
        workspacePath,
        modelId: input.modelId,
        mcpServers: acpMcpServers(domain.listMcpServers(), input.mcpServerIds),
        browserEnabled: input.browserSettings?.enabled === true,
        collaborationEnabled: input.collaborationEnabled === true
      })
      const conversation = domain.saveConversation({
        ...conversationCreateFields(input),
        id,
        workspaceId,
        // agent 侧真建出来的那个盖过请求体（含 configId / sessionId / 广告的档位）
        backend: 'acp',
        configId: agent.id,
        acpSessionId: ready.sessionId,
        ...(ready.modes ? { acpModes: ready.modes } : {}),
        ...(ready.thoughtLevel ? { acpThoughtLevel: ready.thoughtLevel } : {}),
        ...(ready.options.length ? { acpOptions: { options: ready.options } } : {})
      })
      domain.adoptAcpTimeline(id, [])
      domain.bindAcpSession(id, ready.sessionId)
      refreshAcpSessionState(id, agent.id)
      // `session/new` 之前那次 initialize 已经探测到「这个 agent 收不收图」，推一次
      // Agent 列表快照，输入区的回形针不用等下一轮对话就能按真实能力决定显不显示
      markDirty(['acpAgents'])
      return Response.json({ ...domain.getConversation(id)!, messageCount: conversation.messages.length })
    } catch (err) {
      // 建会话失败 / 落库失败：把已 spawn 的 agent 进程收掉，别留孤儿进程
      abortAcpTurn(agent.id, id)
      const { status, message } = describeError(err)
      return jsonError(status, message)
    }
  }

  try {
    const conversation = domain.saveConversation({
      ...conversationCreateFields(input),
      id,
      workspaceId
    })
    return Response.json({ ...conversation, messageCount: conversation.messages.length })
  } catch (err) {
    const { status, message } = describeError(err)
    return jsonError(status, message)
  }
}
