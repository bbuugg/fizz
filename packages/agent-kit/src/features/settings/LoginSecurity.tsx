import { useEffect, useId, useState, type FormEvent } from 'react'
import { ShieldCheck } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import { toast } from 'sonner'
import type { TotpAction, TotpDraft, TotpStatus } from '@fizz/contracts/agent-api'
import {
  DEFAULT_LOGIN_RATE_MAX,
  DEFAULT_LOGIN_RATE_WINDOW_SEC,
  DEFAULT_TOKEN_TTL_MIN,
  MAX_LOGIN_RATE_MAX,
  MAX_LOGIN_RATE_WINDOW_SEC,
  MAX_TOKEN_TTL_MIN,
  normalizePref
} from '@fizz/contracts'
import { getAgentHost } from '@fizz/agent-client/host'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { FactorInput, useFactorFeedback } from '@fizz/agent-kit/shared/components/TotpLogin'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { writeClipboard } from '@fizz/agent-kit/shared/lib/clipboard'
import { setPreference, usePreference } from '@fizz/agent-kit/shared/lib/speech-prefs'
import { Button } from '@fizz/ui/button'
import { Checkbox } from '@fizz/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@fizz/ui/dialog'
import { Input } from '@fizz/ui/input'
import { NumberField } from '@fizz/ui/number-field'
import { Switch } from '@fizz/ui/switch'
import { LoginDevices } from './LoginDevices'

type Action = TotpAction | 'password'

export function LoginSecurity({ app }: { app: AgentApp }) {
  const t = useT()
  const { api } = app
  const [status, setStatus] = useState<TotpStatus>()
  const [failed, setFailed] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const [action, setAction] = useState<Action>()
  const tokenTtlMin = Number(
    normalizePref(
      'fizz.web.tokenTtl',
      usePreference('fizz.web.tokenTtl', String(DEFAULT_TOKEN_TTL_MIN))
    )
  )
  const captchaEnabled = usePreference('fizz.web.authCaptcha', '1') === '1'
  const rateLimitEnabled = usePreference('fizz.web.loginRateLimit', '1') === '1'
  const rateMax = Number(
    normalizePref(
      'fizz.web.loginRateMax',
      usePreference('fizz.web.loginRateMax', String(DEFAULT_LOGIN_RATE_MAX))
    )
  )
  const rateWindowSec = Number(
    normalizePref(
      'fizz.web.loginRateWindowSec',
      usePreference('fizz.web.loginRateWindowSec', String(DEFAULT_LOGIN_RATE_WINDOW_SEC))
    )
  )
  useEffect(() => {
    if (!api) return
    let active = true
    setFailed(false)
    void api.totpStatus().then(
      value => { if (active) setStatus(value) },
      () => { if (active) setFailed(true) }
    )
    return () => { active = false }
  }, [api, refresh])

  if (failed) return (
    <Button variant="outline" size="sm" onClick={() => setRefresh(v => v + 1)}>{t('重新加载登录安全设置')}</Button>
  )
  if (!api || !status?.available) return null
  const close = () => {
    setAction(undefined)
    setRefresh(v => v + 1)
  }
  const titles = {
    password: t('修改登录密码'), bind: t(status.enabled ? '重新绑定验证器' : '开启双重身份验证'),
    regenerate: t('重新生成恢复码'), disable: t('关闭双重身份验证')
  }
  const button = (key: Action) => (
    <Button type="button" size="sm" variant="outline" onClick={() => setAction(key)}>{titles[key]}</Button>
  )
  return (
    <section className="space-y-2">
      <h3 className="flex items-center gap-1.5 text-sm font-medium"><ShieldCheck className="size-3.5" />{t('登录安全')}</h3>
      <p className="text-xs text-muted-foreground">
        {status.enabled ? t('双重身份验证已开启，剩余 {count} 个恢复码', { count: status.recoveryRemaining })
          : t(status.hasPassword ? '可使用 Microsoft Authenticator 等验证器保护登录。' : '请先设置登录密码')}
      </p>
      <div className="flex flex-wrap gap-2">
        {button('password')}
        <LoginDevices api={api} disconnect={app.disconnect} />
        {status.hasPassword && button('bind')}
        {status.enabled && button('regenerate')}
        {status.enabled && button('disable')}
      </div>

      <div className="space-y-3 border-t border-border/60 pt-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex items-center gap-2">
            <Switch
              id="login-captcha-enabled"
              checked={captchaEnabled}
              onCheckedChange={(next) => setPreference('fizz.web.authCaptcha', next ? '1' : '0')}
            />
            <label htmlFor="login-captcha-enabled" className="text-xs text-muted-foreground">
              {t('登录验证码（滑块）')}
            </label>
          </div>
          <div className="flex items-center gap-2">
            <Switch
              id="login-rate-limit-enabled"
              checked={rateLimitEnabled}
              onCheckedChange={(next) => setPreference('fizz.web.loginRateLimit', next ? '1' : '0')}
            />
            <label htmlFor="login-rate-limit-enabled" className="text-xs text-muted-foreground">
              {t('登录失败限流')}
            </label>
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="space-y-1">
            <p className="text-xs leading-4 text-muted-foreground">
              {t('登录有效期，默认 {n} 分钟。', { n: DEFAULT_TOKEN_TTL_MIN })}
            </p>
            <div className="flex items-center gap-2">
              <NumberField
                variant="muted"
                value={tokenTtlMin}
                min={1}
                max={MAX_TOKEN_TTL_MIN}
                onValueChange={(next) =>
                  setPreference(
                    'fizz.web.tokenTtl',
                    normalizePref('fizz.web.tokenTtl', next ?? DEFAULT_TOKEN_TTL_MIN)
                  )
                }
                invalidHint={t('需为 {min}–{max} 的整数，离开输入框会夹到最近的边界', {
                  min: 1,
                  max: MAX_TOKEN_TTL_MIN
                })}
                aria-label={t('登录有效期')}
                className="w-24 font-mono"
              />
              <span className="text-xs text-muted-foreground">{t('分钟')}</span>
            </div>
          </div>
          <div className="space-y-1">
            <p className="text-xs leading-4 text-muted-foreground">
              {t('限流窗口内最多尝试次数，默认 {n}。', { n: DEFAULT_LOGIN_RATE_MAX })}
            </p>
            <div className="flex items-center gap-2">
              <NumberField
                variant="muted"
                value={rateMax}
                min={1}
                max={MAX_LOGIN_RATE_MAX}
                disabled={!rateLimitEnabled}
                onValueChange={(next) =>
                  setPreference(
                    'fizz.web.loginRateMax',
                    normalizePref('fizz.web.loginRateMax', next ?? DEFAULT_LOGIN_RATE_MAX)
                  )
                }
                invalidHint={t('需为 {min}–{max} 的整数，离开输入框会夹到最近的边界', {
                  min: 1,
                  max: MAX_LOGIN_RATE_MAX
                })}
                aria-label={t('限流最大尝试次数')}
                className="w-24 font-mono"
              />
            </div>
          </div>
          <div className="space-y-1">
            <p className="text-xs leading-4 text-muted-foreground">
              {t('限流窗口长度，默认 {n} 秒。', { n: DEFAULT_LOGIN_RATE_WINDOW_SEC })}
            </p>
            <div className="flex items-center gap-2">
              <NumberField
                variant="muted"
                value={rateWindowSec}
                min={1}
                max={MAX_LOGIN_RATE_WINDOW_SEC}
                disabled={!rateLimitEnabled}
                onValueChange={(next) =>
                  setPreference(
                    'fizz.web.loginRateWindowSec',
                    normalizePref(
                      'fizz.web.loginRateWindowSec',
                      next ?? DEFAULT_LOGIN_RATE_WINDOW_SEC
                    )
                  )
                }
                invalidHint={t('需为 {min}–{max} 的整数，离开输入框会夹到最近的边界', {
                  min: 1,
                  max: MAX_LOGIN_RATE_WINDOW_SEC
                })}
                aria-label={t('限流窗口长度')}
                className="w-24 font-mono"
              />
              <span className="text-xs text-muted-foreground">{t('秒')}</span>
            </div>
          </div>
        </div>
      </div>

      {action && (
        <SecurityDialog action={action} title={titles[action]} enabled={status.enabled} close={close}
          recovering={action === 'bind' && status.canReplace}
          api={api} disconnect={app.disconnect} />
      )}
    </section>
  )
}

function SecurityDialog({ action, title, enabled, recovering, close, api, disconnect }: {
  recovering: boolean
  action: Action
  title: string
  enabled: boolean
  close: () => void
  api: NonNullable<AgentApp['api']>
  disconnect: () => void
}) {
  const t = useT()
  const passwordId = useId()
  const [draft, setDraft] = useState<TotpDraft>()
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const changePassword = action === 'password'
  const feedback = useFactorFeedback()
  const editCode = () => {
    feedback.reset()
  }
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (busy || (draft && !saved)) return
    const fields = event.currentTarget.elements
    const password = (fields.namedItem('password') as HTMLInputElement | null)?.value ?? ''
    const codeField = fields.namedItem('code') as HTMLInputElement | null
    const code = codeField?.value.trim()
    const hasOtp = codeField?.hasAttribute('data-input-otp') === true
    if (hasOtp && code?.length !== 6) {
      codeField.focus()
      return
    }
    if (hasOtp) feedback.start()
    setBusy(true)
    try {
      if (action === 'password') {
        await api.changePassword({ newPassword: password, code })
        if (hasOtp) await feedback.success()
        toast.success(t('密码已更新'))
        close()
        if (getAgentHost().showConnectionGate) disconnect()
        return
      }
      const result = await api.manageTotp(draft ? { action: 'confirm', id: draft.id, code } : { action, password, code })
      if (hasOtp) await feedback.success()
      if ('id' in result) {
        feedback.reset()
        setDraft(result)
        return
      }
      close()
      if (getAgentHost().showConnectionGate) disconnect()
      toast.success(t('双重身份验证设置已更新'))
    } catch (err) {
      const message = err instanceof Error ? err.message : '保存失败'
      if (hasOtp && message === '口令无效或已使用，请重试') feedback.fail()
      else feedback.reset()
      toast.error(t(message))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open onOpenChange={open => { if (!open && !busy) close() }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {t('保存后，所有远程客户端都需要重新登录。')}
          </DialogDescription>
        </DialogHeader>
        <form method="post" className="min-w-0 space-y-4" onSubmit={submit}>
          {draft ? (
            <>
              {draft.uri && (
                <div className="space-y-2 text-sm">
                  <p>{t('在 Microsoft Authenticator 中选择「添加账户 → 其他账户」，扫描二维码。')}</p>
                  <QRCodeSVG className="mx-auto" value={draft.uri} size={184} marginSize={4} title={t('验证器绑定二维码')} />
                  <details className="text-xs">
                    <summary className="cursor-pointer">{t('无法扫码？手动输入密钥')}</summary>
                    <code className="mt-1 block select-all break-all">{new URL(draft.uri).searchParams.get('secret')}</code>
                  </details>
                </div>
              )}
              <RecoveryCodes codes={draft.recoveryCodes} saved={saved} onSaved={setSaved} />
              {draft.uri && <FactorInput allowRecovery={false} phase={feedback.phase} onEdit={editCode} variant="muted" />}
            </>
          ) : (
            <>
              <div className="space-y-2">
                <label htmlFor={passwordId}>{t(changePassword ? '新密码' : '当前登录密码')}</label>
                <Input id={passwordId} type="password" name="password" autoFocus required variant="muted"
                  autoComplete={changePassword ? 'new-password' : 'current-password'} />
              </div>
              {enabled && !recovering && <FactorInput phase={feedback.phase} onEdit={editCode} variant="muted" />}
              {recovering && <p className="text-sm">{t('恢复登录后，请在 10 分钟内完成换绑。')}</p>}
              {enabled && action === 'bind' && <p className="text-xs text-muted-foreground">{t('新验证器确认前，原验证器仍然有效。')}</p>}
            </>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={close}>{t('取消')}</Button>
            <Button type="submit" variant={action === 'disable' ? 'destructive' : 'default'} disabled={busy || (!!draft && !saved)}>
              {busy ? t('处理中…') : !draft && (action === 'bind' || action === 'regenerate') ? t('下一步') : title}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function RecoveryCodes({ codes, saved, onSaved }: { codes: string[]; saved: boolean; onSaved: (value: boolean) => void }) {
  const t = useT()
  const id = useId()
  const text = codes.join('\n')
  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">{t('恢复码仅显示一次，每个限用一次。确认保存后，旧恢复码失效。')}</p>
      <div className="grid gap-1 rounded-md bg-muted p-2 font-mono text-xs sm:grid-cols-2">
        {codes.map(code => <span key={code} className="select-all">{code}</span>)}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="outline" size="sm" onClick={() => void writeClipboard(text).then(
          () => toast.success(t('恢复码已复制')), () => toast.error(t('复制失败，请手动选中'))
        )}>{t('复制全部')}</Button>
        <a className="text-xs underline" download="fizz-recovery-codes.txt" href={`data:text/plain;charset=utf-8,${encodeURIComponent(text)}`}>
          {t('下载恢复码')}
        </a>
      </div>
      <div className="flex items-center gap-2">
        <Checkbox id={id} checked={saved} onCheckedChange={value => onSaved(!!value)} />
        <label htmlFor={id}>{t('我已妥善保存恢复码')}</label>
      </div>
    </div>
  )
}
