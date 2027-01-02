/**
 * 模型厂商 OAuth 登录的前端控制器（设置页配置弹窗 / 详情页共用）。
 *
 * 流程：`login(providerId)` 发起 → 服务端返回登录会话 → 每 800ms 轮询会话状态：
 * - `authUrl` 出现时自动用系统浏览器打开一次（按钮仍可手动重开）；
 * - `deviceCode` 显示设备码与验证地址；
 * - `prompt`（manual_code / select / text / secret）由界面回答后 `respond`；
 * - 成功 / 失败 / 取消后停止轮询并刷新厂商登录状态。
 *
 * 与 `useMcpOAuth` 同款：`app` 每次渲染都是新对象，一律经 ref 现读，不进 effect 依赖。
 */
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { openExternal } from '@fizz/agent-client/web-host'
import type { ModelOAuthLoginState, ModelOAuthProviderStatus } from '@fizz/workspace/model-oauth'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { useT } from '@fizz/agent-kit/shared/lib/language'

type ModelOAuthApp = Pick<
  AgentApp,
  | 'listModelOAuthProviders'
  | 'startModelOAuth'
  | 'getModelOAuthSession'
  | 'respondModelOAuth'
  | 'cancelModelOAuth'
  | 'logoutModelOAuth'
  | 'refresh'
>

const POLL_INTERVAL_MS = 800

export interface ModelOAuthController {
  providers: ModelOAuthProviderStatus[]
  loading: boolean
  starting: boolean
  session: ModelOAuthLoginState | null
  refreshProviders: () => Promise<void>
  login: (providerId: string) => Promise<void>
  respond: (value: string) => Promise<void>
  /** 取消等待中的登录并清掉弹窗里的会话展示 */
  cancel: () => void
  /** 主动退出某个厂商的登录 */
  logout: (providerId: string) => Promise<void>
}

export function useModelOAuth(app: ModelOAuthApp): ModelOAuthController {
  const tr = useT()
  const [providers, setProviders] = useState<ModelOAuthProviderStatus[]>([])
  const [loading, setLoading] = useState(false)
  const [starting, setStarting] = useState(false)
  const [session, setSession] = useState<ModelOAuthLoginState | null>(null)
  const appRef = useRef(app)
  appRef.current = app
  const notifiedRef = useRef<string>('')
  const openedUrlRef = useRef<string>('')
  const sessionId = session?.id
  const pending = session?.status === 'pending'

  const refreshProviders = async (): Promise<void> => {
    setLoading(true)
    try {
      setProviders(await appRef.current.listModelOAuthProviders())
    } catch {
      // 列表读不到不阻断配置；登录按钮仍可用
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void refreshProviders()
  }, [])

  useEffect(() => {
    if (!sessionId || !pending) return
    let active = true
    const poll = async (): Promise<void> => {
      try {
        const next = await appRef.current.getModelOAuthSession(sessionId)
        if (active) setSession((current) => (current?.id === sessionId ? next : current))
      } catch (err) {
        if (!active) return
        const message = err instanceof Error ? err.message : String(err)
        setSession((current) =>
          current?.id === sessionId
            ? { ...current, status: 'error', error: message, prompt: undefined }
            : current
        )
      }
    }
    const timer = setInterval(() => void poll(), POLL_INTERVAL_MS)
    void poll()
    return () => {
      active = false
      clearInterval(timer)
    }
  }, [sessionId, pending])

  useEffect(() => {
    if (!session) return
    if (session.status === 'pending') {
      const url = session.authUrl
      if (url && openedUrlRef.current !== url) {
        openedUrlRef.current = url
        void openExternal(url).then((result) => {
          if (!result.ok) toast.error(result.error ?? tr('无法打开浏览器'))
        })
      }
      return
    }
    const key = `${session.id}:${session.status}`
    if (notifiedRef.current === key) return
    notifiedRef.current = key
    if (session.status === 'success') {
      toast.success(tr('OAuth 登录成功'))
      void refreshProviders()
      void appRef.current.refresh()
    } else if (session.status === 'error') {
      toast.error(session.error || tr('OAuth 登录失败'))
    }
  }, [session, tr])

  const login = async (providerId: string): Promise<void> => {
    if (starting) return
    setStarting(true)
    openedUrlRef.current = ''
    try {
      const created = await appRef.current.startModelOAuth(providerId)
      setSession(created)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err))
    } finally {
      setStarting(false)
    }
  }

  const respond = async (value: string): Promise<void> => {
    if (!session || session.status !== 'pending') return
    const id = session.id
    setSession((current) => (current?.id === id ? { ...current, prompt: undefined } : current))
    try {
      await appRef.current.respondModelOAuth(id, value)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err))
    }
  }

  const cancel = (): void => {
    const current = session
    setSession(null)
    if (current?.status === 'pending') {
      void appRef.current.cancelModelOAuth(current.id).catch(() => undefined)
    }
  }

  const logout = async (providerId: string): Promise<void> => {
    try {
      const next = await appRef.current.logoutModelOAuth(providerId)
      setProviders(next)
      toast.success(tr('已退出登录'))
      void appRef.current.refresh()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err))
    }
  }

  return {
    providers,
    loading,
    starting,
    session,
    refreshProviders,
    login,
    respond,
    cancel,
    logout
  }
}
