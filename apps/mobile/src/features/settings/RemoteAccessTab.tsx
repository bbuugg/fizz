/**
 * 远程访问与安全：desktop 的局域网访问端口 + 登录安全；web 只显示登录安全。
 * 从「通用」拆出，避免把网络 / 认证这类高风险配置混在日常偏好里。
 */
import { useState, type ReactNode } from 'react'
import { Copy, ExternalLink, Globe, Loader2 } from 'lucide-react'
import { Button } from '@fizz/ui/button'
import { NumberField } from '@fizz/ui/number-field'
import { SettingsGroup, SettingsPage, SettingsRow, SettingsSwitchRow } from '@fizz/ui/settings-navigation'
import { toast } from 'sonner'
import { IconTip } from '@fizz/agent-kit/shared/components/IconTip'
import { getAgentHost, type RemoteAccessState } from '@fizz/agent-client/host'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { writeClipboard } from '@fizz/agent-kit/shared/lib/clipboard'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { LoginSecurity } from './LoginSecurity'

export function RemoteAccessTab({ app }: { app: AgentApp }) {
  return (
    <SettingsPage>
      <RemoteAccessSection app={app} />
    </SettingsPage>
  )
}

/**
 * 远程访问（desktop 专属）：把进程内后端暴露到一个真实端口，浏览器里的 web 端直连。
 *
 * 能力探测：`AgentHost.loadRemoteAccess` 只有 desktop 实现 —— web 宿主没有「本机端口」
 * 这个概念（它是被托管的那一方），这一块就不渲染。
 *
 * ⚠️ hooks 全部无条件调用，「没实现就不渲染」放在 hooks **之后** return，
 * 不然条件 return 会让 hooks 顺序在两次渲染之间漂（React 直接报错）。
 */
function RemoteAccessSection({ app }: { app: AgentApp }) {
  const tr = useT()
  const host = getAgentHost()
  const save = host.saveRemoteAccess?.bind(host) ?? null
  const initial = host.loadRemoteAccess?.() ?? null
  const [state, setState] = useState<RemoteAccessState | null>(initial)
  /** 端口是**草稿**：改完点应用（或拨开关）才落到主进程。`null` 只会在清空时短暂出现 */
  const [portDraft, setPortDraft] = useState<number | null>(() => initial?.port ?? 7801)
  const [busy, setBusy] = useState(false)

  const copyButton = (text: string, label: string): ReactNode => (
    <IconTip label={tr('复制{label}', { label })}>
      <Button
        size="icon-xs"
        variant="ghost"
        aria-label={tr('复制{label}', { label })}
        disabled={!text}
        onClick={() => {
          void writeClipboard(text).then(
            () => toast.success(tr('已复制{label}', { label })),
            () => toast.error(tr('复制失败，请手动选中'))
          )
        }}
      >
        <Copy />
      </Button>
    </IconTip>
  )

  if (!save) return <LoginSecurity app={app} />

  const urls = state?.urls ?? (state?.url ? [state.url] : [])

  const addressRow = (u: string, muted = false): ReactNode => (
    <SettingsRow
      key={u}
      title={
        <code className={muted ? 'block truncate text-xs text-muted-foreground' : 'block truncate text-xs'}>
          {muted ? `${tr('本机')} · ${u}` : u}
        </code>
      }
      trailing={
        <span className="flex shrink-0 items-center gap-1">
          {copyButton(u, tr('访问地址'))}
          <IconTip label={tr('在系统浏览器里打开')}>
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={tr('在系统浏览器里打开')}
              onClick={() => void host.openExternal?.(u)}
            >
              <ExternalLink />
            </Button>
          </IconTip>
        </span>
      }
    />
  )

  const describeError = (error: string | undefined, port: number): string => {
    if (!error) return tr('未知原因')
    if (/EADDRINUSE/i.test(error)) {
      return tr('端口 {port} 已被占用：换一个端口，或先关掉占用它的程序', { port })
    }
    if (/EACCES/i.test(error)) {
      return tr('没有权限监听端口 {port}（1024 以下是特权端口）', { port })
    }
    return error
  }

  const apply = async (enabled: boolean): Promise<void> => {
    setBusy(true)
    try {
      const port = portDraft ?? state?.port ?? 7801
      const next = await save({ enabled, port })
      setState(next)
      setPortDraft(next.port)
      if (enabled && !next.enabled) {
        toast.error(tr('远程访问没能开启'), { description: describeError(next.error, next.port) })
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : tr('远程访问设置失败'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <SettingsGroup title={tr('远程访问（局域网）')}>
        <SettingsSwitchRow
          id="remote-access-enabled"
          icon={<Globe className="size-3.5" />}
          title={tr('开启端口监听')}
          description={tr('允许局域网设备访问本机服务')}
          checked={state?.enabled === true}
          disabled={busy}
          onCheckedChange={(v) => void apply(v)}
        />
        <SettingsRow
          icon={<Globe className="size-3.5" />}
          title={tr('监听端口')}
          description={tr('局域网内其他设备连接的端口号')}
          trailing={
            <span className="flex shrink-0 items-center gap-1.5">
              {busy && <Loader2 className="size-3.5 animate-spin text-muted-foreground" aria-hidden />}
              <NumberField
                variant="muted"
                value={portDraft}
                min={1}
                max={65535}
                onValueChange={(next) => setPortDraft(next ?? state?.port ?? 7801)}
                invalidHint={tr('端口需为 1–65535 的整数，离开输入框会夹到最近的边界')}
                className="h-7 w-24 tabular-nums"
                disabled={busy}
                aria-label={tr('监听端口')}
              />
            </span>
          }
        />
        {state?.error && (
          <div className="px-3.5 py-3 text-xs leading-4 text-destructive">
            {describeError(state.error, state.port)}
          </div>
        )}
      </SettingsGroup>

      {state?.enabled && (
        <>
          <SettingsGroup title={tr('访问地址')}>
            {urls.map((u) => addressRow(u))}
            {urls.length === 0 && (
              <SettingsRow icon={<Globe className="size-3.5" />} title={tr('没找到对外网卡，只能在本机用')} />
            )}
            {addressRow(`http://127.0.0.1:${state.port}`, true)}
            {!state.webServed && (
              <div className="px-3.5 py-3 text-xs leading-4 text-muted-foreground">
                {tr('没找到 web 产物')}（<code>apps/web/dist</code>）：{tr('浏览器打开只有接口、没有界面。先在仓库根跑一次')} <code>npm run build:web</code> {tr('再开关一次这里。')}
              </div>
            )}
          </SettingsGroup>
          <LoginSecurity app={app} />
        </>
      )}
    </>
  )
}
