/**
 * 设置 → 通用 → GitHub 连接（T3 Code 同款凭据机制）。
 *
 * 不要求用户创建 GitHub OAuth App / 填 Client ID 与 Secret：
 * 服务端按「设置页保存的 token → GH_TOKEN → 本机 gh auth login」取 token。
 * 设置页只展示状态与来源，token 本身经 SecretBox 加密留在服务端，绝不回明文。
 */
import { useEffect, useRef, useState } from 'react'
import { GitBranch } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@fizz/ui/button'
import { Input } from '@fizz/ui/input'
import { SettingsGroup, SettingsRow } from '@fizz/ui/settings-navigation'
import type { GithubAuthStatus, GithubCredentialSource } from '@fizz/workspace/github-oauth'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { useT } from '@fizz/agent-kit/shared/lib/language'

type GithubAuthApp = Pick<
  AgentApp,
  'getGithubAuthStatus' | 'saveGithubToken' | 'clearGithubToken' | 'refresh'
>

export function GithubOAuthSection({ app }: { app: GithubAuthApp }) {
  const tr = useT()
  const [status, setStatus] = useState<GithubAuthStatus | null>(null)
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const appRef = useRef(app)
  appRef.current = app

  const rescan = async (announce = false): Promise<void> => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      const next = await appRef.current.getGithubAuthStatus()
      setStatus(next)
      if (announce) toast.success(next.connected ? tr('GitHub 已连接') : tr('未检测到 GitHub 凭据'))
      if (announce) void appRef.current.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    void rescan()
    // 仅在挂载时读一次；busy 由 ref / 上面的闭包保护，不进依赖
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const handleSave = async (): Promise<void> => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      const next = await appRef.current.saveGithubToken(token.trim())
      setStatus(next)
      setToken('')
      toast.success(tr('GitHub token 已保存'))
      void appRef.current.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handleClear = async (): Promise<void> => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      const next = await appRef.current.clearGithubToken()
      setStatus(next)
      toast.success(tr('已清除保存的 GitHub token'))
      void appRef.current.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const sourceLabel = (source: GithubCredentialSource | null): string => {
    if (source === 'gh') return tr('本机 gh CLI')
    if (source === 'env') return tr('环境变量 GH_TOKEN')
    if (source === 'saved') return tr('设置页保存的 token')
    return ''
  }

  return (
    <SettingsGroup
      title={tr('GitHub 连接')}
      description={tr('无需自建 OAuth App：在服务端运行 gh auth login，或设置 GH_TOKEN / 在下方保存 token。在线插件目录等请求走认证额度（5000 次/小时）。')}
    >
      <SettingsRow
        icon={<GitBranch className="size-3.5" />}
        title={tr('GitHub 账号')}
        description={status?.connected
          ? tr('已连接：@{login}（{source}）', { login: status.login ?? 'GitHub', source: sourceLabel(status.source) })
          : status?.hasGh
            ? tr('检测到本机 gh 登录，点击重新扫描')
            : tr('未连接：在服务端执行 gh auth login 后重新扫描')}
        trailing={(
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void rescan(true)}>
            {busy ? tr('扫描中…') : tr('重新扫描')}
          </Button>
        )}
      />
      <div className="space-y-2 px-3.5 py-3">
        <p className="text-xs leading-4 text-muted-foreground">
          {tr('命令行：gh auth login（服务端登录）；git push 如需 HTTPS 凭据再执行 gh auth setup-git。无 gh 的环境可保存 token 或设 GH_TOKEN。')}
        </p>
        <Input
          variant="muted"
          type="password"
          name="fizz-github-token"
          value={token}
          onChange={(e) => setToken(e.target.value)}
          placeholder={tr('GitHub token（可选，保存后优先于 GH_TOKEN 与 gh）')}
          aria-label={tr('GitHub token')}
          // 这是 API token 不是登录密码：用 new-password 阻止浏览器把已保存的站点密码回填进来，
          // 再叠各密码管理器的忽略标记（Chrome 对 autoComplete="off" 的密码框不买账）。
          autoComplete="new-password"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          data-lpignore="true"
          data-1p-ignore="true"
          data-bwignore="true"
          data-form-type="other"
        />
        <div className="flex flex-wrap items-center gap-1.5">
          <Button size="sm" variant="secondary" disabled={busy || !token.trim()} onClick={() => void handleSave()}>
            {tr('保存 token')}
          </Button>
          {status?.hasSaved && (
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => void handleClear()}>
              {tr('清除已保存 token')}
            </Button>
          )}
        </div>
        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      </div>
    </SettingsGroup>
  )
}
