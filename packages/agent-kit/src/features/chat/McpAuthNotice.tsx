/**
 * 输入框上方的 MCP 授权提示：会话里选了「OAuth 未授权 / 授权已失效」的 server 时，
 * 在发送前就把情况说清楚，并给一个就地「去授权」入口。
 *
 * 为什么要有这一条：运行中的对话轮**不会**自动发起 OAuth（缺 token 时该 server 直接连接
 * 失败、工具不挂），以前错误只进服务端日志，界面上只表现为「这个 server 的工具没了」。
 * 这里不改「必须用户明确授权」的安全边界，只把状态透出来、把入口搬到会话里。
 *
 * 授权后只需重新发送消息：每轮对话装配工具集时都会现读最新 token（`needsReauth` 清除、
 * `authorized` 变真），提示条会随 `mcpServers` 推送自动消失。
 */
import { ShieldAlert } from 'lucide-react'
import { Button } from '@fizz/ui/button'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { useMcpOAuth } from '@fizz/agent-kit/shared/hooks/useMcpOAuth'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { turnIsAcp } from '@fizz/agent-kit/features/chat/session-backend'
import { selectedMcpServersNeedingAuth } from '@fizz/agent-kit/features/chat/mcp-auth'

export function McpAuthNotice({ app }: { app: AgentApp }) {
  const tr = useT()
  const oauth = useMcpOAuth(app, {
    successMessage: tr('OAuth 授权成功，重新发送消息即可使用该 MCP 的工具')
  })
  const needsAuth = selectedMcpServersNeedingAuth(app.mcpServers, app.mcpServerIds)
  if (needsAuth.length === 0) return null
  const acp = turnIsAcp(app)

  return (
    <div className="space-y-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-2 text-xs">
      {needsAuth.map((server) => {
        const waiting = oauth.pendingId === server.id
        return (
          <div key={server.id} className="flex items-center justify-between gap-2">
            <span className="flex min-w-0 flex-1 items-start gap-1.5 text-foreground/80">
              <ShieldAlert className="mt-0.5 size-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
              <span className="min-w-0 [overflow-wrap:anywhere]">
                {server.oauth?.needsReauth
                  ? tr('MCP「{name}」授权已失效，需要重新授权', { name: server.name })
                  : tr('MCP「{name}」尚未授权，本轮不会启用它的工具', { name: server.name })}
              </span>
            </span>
            {acp ? (
              <span className="shrink-0 text-muted-foreground">
                {tr('外部 Agent 暂不支持 OAuth MCP')}
              </span>
            ) : waiting ? (
              <span className="flex shrink-0 items-center gap-1.5">
                <span className="text-muted-foreground">{tr('正在等待浏览器授权…')}</span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-6 px-2 text-[11px]"
                  onClick={() => oauth.cancel(server.id)}
                >
                  {tr('取消')}
                </Button>
              </span>
            ) : (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-6 shrink-0 px-2 text-[11px]"
                disabled={oauth.busy}
                onClick={() => void oauth.authorize(server.id, !!server.oauth?.needsReauth)}
              >
                {server.oauth?.needsReauth ? tr('重新授权') : tr('去授权')}
              </Button>
            )}
          </div>
        )
      })}
    </div>
  )
}
