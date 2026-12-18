/**
 * ACP 会话恢复的唯一编排入口：旧 restart 与 transcript 共用回放和历史快照。
 * 空闲回放占用与发消息相同的启动位；运行中只读快照，不 teardown 正在工作的进程。
 * 普通刷新优先复用活进程及其历史快照；显式重启 / 进程已退出 / 快照缺失才回放。
 */
import { listAcpProcesses, replayAcpSession } from '@fizz/acp'
import { appLog } from '@fizz/workspace'
import type { AcpTranscriptResult } from '@fizz/contracts/agent-api'
import { domain } from '@/lib/server/state'
import { ensurePiConfirmExtension } from '@/lib/server/acp-extension'
import { refreshAcpSessionState } from '@/lib/server/acp-session-state'
import { acpMcpServers } from '@/lib/server/acp-mcp'
import {
  findActiveByConversation, summarize, reserveConversationRunStart, releaseConversationRunStart,
} from '@/lib/server/chat-run'
import {
  acpTranscriptView, getAcpTranscript, setAcpTranscript,
  carryOverIds, carryOverErrors, carryOverDurations,
} from '@/lib/server/acp-transcripts'

export class AcpSessionRecoveryError extends Error {
  constructor(readonly status: 400 | 404 | 409, message: string) {
    super(message)
    this.name = 'AcpSessionRecoveryError'
  }
}

const recoveries = new Map<string, Promise<AcpTranscriptResult>>()

export async function recoverAcpConversation(
  agentId: string,
  conversationId: string,
  options: { restartOnly?: boolean } = {},
): Promise<AcpTranscriptResult> {
  const conversation = domain.getConversation(conversationId)
  if (!conversation) throw new AcpSessionRecoveryError(404, '会话不存在')
  if (conversation.backend !== 'acp' || conversation.configId !== agentId) {
    throw new AcpSessionRecoveryError(400, '会话与外部 Agent 不匹配')
  }

  const active = findActiveByConversation(conversationId)
  if (active) {
    if (options.restartOnly) {
      throw new AcpSessionRecoveryError(409, '会话正在生成或等待答复，不能重启；请先停止当前轮次')
    }
    return acpTranscriptView(conversationId, summarize(active))
  }
  const existing = recoveries.get(conversationId)
  if (existing) return existing

  // 应用时间线一旦落盘，读取历史不再要求目标 Agent 活着；新目标可能还没建原生 session。
  if (conversation.unifiedTimeline && !options.restartOnly) {
    return { messages: conversation.messages, run: null }
  }

  // 只信服务端会话记录，不用调用方传来的 sessionId / cwd 覆盖恢复目标。
  if (!conversation.acpSessionId) {
    if (options.restartOnly) return acpTranscriptView(conversationId, null)
    throw new AcpSessionRecoveryError(400, '尚未建立 Agent 会话，无需恢复历史')
  }
  // 快照的生命周期属于服务端，不属于浏览器连接。普通刷新不该为读取历史拆掉活进程。
  // 必须在在途恢复检查之后：显式重启进行中时，刷新也要等新进程与新快照就绪。
  if (!options.restartOnly && getAcpTranscript(conversationId) !== undefined) {
    const live = listAcpProcesses().some((process) =>
      process.agentId === agentId && process.conversationId === conversationId &&
      process.sessionId === conversation.acpSessionId && process.alive,
    )
    if (live) {
      domain.adoptAcpTimeline(conversationId, getAcpTranscript(conversationId) ?? [])
      return acpTranscriptView(conversationId, null)
    }
  }
  const workspace = domain.getWorkspace(conversation.workspaceId)
  if (!workspace?.path) {
    throw new AcpSessionRecoveryError(400, '工作区目录不可用，无法恢复会话')
  }
  const agent = domain.resolveAcpAgent(agentId)
  // 同步检查并占位：避免「检查为空闲 → 新一轮开始 → 回放杀进程」的竞争窗口。
  if (!reserveConversationRunStart(conversationId)) {
    throw new AcpSessionRecoveryError(409, '会话正在启动，请稍后重新加载')
  }

  const pending = Promise.resolve().then(async (): Promise<AcpTranscriptResult> => {
    try {
      try {
        ensurePiConfirmExtension(agent, workspace.path)
      } catch (err) {
        // 扩展补装是附赠动作，失败不影响原会话恢复，但不能静默吞错。
        console.warn('[acp-recovery] 权限扩展准备失败:', err)
        appLog.warn(
          'agent',
          '[acp-recovery] 权限扩展准备失败',
          err instanceof Error ? (err.stack ?? err.message) : String(err)
        )
      }
      const before = getAcpTranscript(conversationId)
      const messages = await replayAcpSession({
        agent, conversationId, workspacePath: workspace.path,
        sessionId: conversation.acpSessionId!,
        mcpServers: acpMcpServers(domain.listMcpServers(), conversation.mcpServerIds),
        browserEnabled: conversation.browserSettings?.enabled === true,
        collaborationEnabled: conversation.collaborationEnabled === true,
      })
      const after = getAcpTranscript(conversationId) ?? []
      const appended = before ? after.slice(before.length) : after
      if (before) {
        // 先对齐 id，再补工作台错误和耗时，避免重复消息、错误消失及折叠条退化。
        carryOverIds(before, messages)
        carryOverErrors(before, messages)
        carryOverDurations(before, messages)
      }
      refreshAcpSessionState(conversationId, agentId)
      // 显式重启只恢复原生进程，不能把其中一个 Agent 的历史当成整条应用时间线。
      if (!conversation.unifiedTimeline) setAcpTranscript(conversationId, [...messages, ...appended])
      return acpTranscriptView(conversationId, null)
    } finally {
      releaseConversationRunStart(conversationId)
      if (recoveries.get(conversationId) === pending) recoveries.delete(conversationId)
    }
  })
  recoveries.set(conversationId, pending)
  return pending
}
