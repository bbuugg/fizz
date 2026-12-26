/**
 * MCP OAuth 授权流程（发起 → 打开浏览器 → 轮询回调状态 → 刷新清单）。
 *
 * 授权入口有两处：设置 → MCP，以及会话输入框上方「需要授权」提示条。两处必须走同一套
 * 流程（含轮询超时与取消待办），抽到这里免得各写一份、轮询口径漂移。
 *
 * 运行中的对话轮仍然不会自动发起授权（见 `@fizz/mcp` 的 oauth.ts）：这里只响应用户
 * 明确点击「去授权」后的交互式流程。
 */
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { openExternal } from '@fizz/agent-client/web-host'
import type { AgentApp } from './useAgentApp'
import { useT } from '../lib/language'

type McpOAuthApp = Pick<
  AgentApp,
  'startMcpOAuth' | 'getMcpOAuthStatus' | 'cancelMcpOAuth' | 'refresh'
>

export interface UseMcpOAuthOptions {
  /** 授权完成后的 toast 文案（默认「OAuth 授权成功」） */
  successMessage?: string
  onAuthorized?: (serverId: string) => void
}

export interface McpOAuthController {
  /** 正在发起授权 / 注销（防连点） */
  busy: boolean
  /** 已经打开浏览器、正在等回调的 server id */
  pendingId: string | null
  /** 发起授权；`force` = 先清掉旧 token 重新授权 */
  authorize: (serverId: string, force?: boolean) => Promise<void>
  /** 取消等待并清掉服务端待办 state */
  cancel: (serverId: string) => void
}

/** 回调等待上限：与设置页原 polling 保持一致 */
const PENDING_DEADLINE_MS = 5 * 60 * 1000
const POLL_INTERVAL_MS = 2000

export function useMcpOAuth(app: McpOAuthApp, options: UseMcpOAuthOptions = {}): McpOAuthController {
  const tr = useT()
  const [busy, setBusy] = useState(false)
  const [pendingId, setPendingId] = useState<string | null>(null)
  const busyRef = useRef(false)
  // `app` 每次渲染都是新对象，不能进 effect 依赖；一律经 ref 现读
  const appRef = useRef(app)
  appRef.current = app
  const optionsRef = useRef(options)
  optionsRef.current = options

  useEffect(() => {
    if (!pendingId) return
    const serverId = pendingId
    let active = true
    const deadline = Date.now() + PENDING_DEADLINE_MS
    const timer = setInterval(() => {
      if (!active) return
      if (Date.now() > deadline) {
        active = false
        clearInterval(timer)
        setPendingId((current) => (current === serverId ? null : current))
        void appRef.current.cancelMcpOAuth(serverId).catch(() => undefined)
        return
      }
      void appRef.current
        .getMcpOAuthStatus(serverId)
        .then((status) => {
          if (!active || !status.authorized) return
          active = false
          clearInterval(timer)
          setPendingId((current) => (current === serverId ? null : current))
          toast.success(tr(optionsRef.current.successMessage ?? 'OAuth 授权成功'))
          optionsRef.current.onAuthorized?.(serverId)
          void appRef.current.refresh()
        })
        .catch(() => undefined)
    }, POLL_INTERVAL_MS)
    return () => {
      active = false
      clearInterval(timer)
    }
  }, [pendingId, tr])

  const authorize = async (serverId: string, force = false): Promise<void> => {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    try {
      const result = await appRef.current.startMcpOAuth(serverId, force)
      if (result.authorized) {
        toast.success(tr(optionsRef.current.successMessage ?? 'OAuth 授权成功'))
        optionsRef.current.onAuthorized?.(serverId)
        await appRef.current.refresh()
        return
      }
      if (!result.authorizationUrl) {
        toast.error(tr('未获取到授权链接'))
        return
      }
      const opened = await openExternal(result.authorizationUrl)
      if (!opened.ok) {
        toast.error(opened.error ?? tr('无法打开浏览器'))
        return
      }
      setPendingId(serverId)
      toast.message(tr('请在浏览器中完成授权'))
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err))
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  const cancel = (serverId: string): void => {
    setPendingId((current) => (current === serverId ? null : current))
    void appRef.current.cancelMcpOAuth(serverId).catch(() => undefined)
  }

  return { busy, pendingId, authorize, cancel }
}
