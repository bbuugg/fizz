import { useId, useRef, useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { API_ROUTES } from '@fizz/agent-client/api-contract'
import { resolveServerUrl, type Connection } from '@fizz/agent-client/api'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { usePrefersReducedMotion } from '@fizz/agent-kit/shared/hooks/usePrefersReducedMotion'
import { Button } from '@fizz/ui/button'
import { Input } from '@fizz/ui/input'
import { OtpPill, type OtpPhase } from '@fizz/ui/otp-pill'

export interface LoginChallenge {
  challenge: string
  base?: string
}

/** 仅在服务端已确认成功后短暂停留，减少动态效果时直接进入下一步。 */
export function useFactorFeedback() {
  const reduced = usePrefersReducedMotion()
  const [phase, setPhase] = useState<OtpPhase>('input')
  return {
    phase,
    start: () => setPhase('verifying'),
    fail: () => setPhase('error'),
    reset: () => setPhase('input'),
    async success() {
      setPhase('success')
      if (!reduced) await new Promise(resolve => setTimeout(resolve, 450))
    }
  }
}

export function FactorInput({ allowRecovery = true, login = false, phase, onEdit, onRecoveryChange, variant }: {
  allowRecovery?: boolean
  login?: boolean
  phase: OtpPhase
  onEdit: () => void
  onRecoveryChange?: (recovery: boolean) => void
  variant?: 'default' | 'muted'
}) {
  const t = useT()
  const id = useId()
  const [recovery, setRecovery] = useState(false)
  const busy = phase === 'verifying' || phase === 'success'
  return (
    <div className="space-y-3">
      <label className="block text-sm font-medium" htmlFor={id}>
        {t(recovery ? '一次性恢复码' : login ? '输入六位动态口令后自动登录' : '验证器中的六位动态口令')}
      </label>
      {recovery ? (
        <Input id={id} type="text" name="code" required autoFocus readOnly={busy}
          autoComplete="one-time-code" autoCorrect="off" autoCapitalize="none" spellCheck={false}
          maxLength={32} className="font-mono" variant={variant} onChange={onEdit} />
      ) : (
        <OtpPill id={id} name="code" phase={phase} onEdit={onEdit}
          labels={{ enter: t('输入动态口令'), verifying: t('正在验证…'), success: t('验证通过') }}
          onComplete={login ? form => form.requestSubmit() : undefined} />
      )}
      {allowRecovery && (
        <Button type="button" variant="link" size="sm" className="px-0" disabled={busy} onClick={() => {
          onEdit()
          setRecovery(!recovery)
          onRecoveryChange?.(!recovery)
        }}>
          {t(recovery ? '使用动态口令' : '使用恢复码')}
        </Button>
      )}
    </div>
  )
}

/** 验证成功才把正式连接交给宿主。挑战只存在于当前登录页，沿用密码步骤选定的服务器。 */
export function TotpLogin({ pending, onBack, onConnect }: {
  pending: LoginChallenge
  onBack: (error?: string) => void
  onConnect: (connection: Connection) => Promise<boolean>
}) {
  const t = useT()
  const [recovery, setRecovery] = useState(false)
  const feedback = useFactorFeedback()
  const busy = feedback.phase === 'verifying' || feedback.phase === 'success'
  const submitting = useRef(false)
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (submitting.current) return
    const form = event.currentTarget
    const input = form.elements.namedItem('code') as HTMLInputElement
    if (!recovery && !/^\d{6}$/.test(input.value)) return
    submitting.current = true
    feedback.start()
    try {
      const { base, challenge } = pending
      const res = await fetch(resolveServerUrl(base, API_ROUTES.authLoginTotp), {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ challenge, code: input.value.trim() })
      })
      const body = await res.json()
      if (!res.ok || !body.token) {
        if (body.code === 'expired') return onBack(t('验证已失效，请重新登录'))
        toast.error(t(body.error || '登录失败'))
        feedback.fail()
        if (recovery) input.select()
        return
      }
      if (!recovery) await feedback.success()
      if (!form.isConnected) return
      if (!(await onConnect({ token: body.token, ...(base ? { serverBase: base } : {}) }))) return onBack()
      if (body.canReplace) toast.info(t('如需换绑，请在 10 分钟内前往「设置 → 通用 → 登录安全」。'), { duration: 15000 })
    } catch {
      feedback.fail()
      toast.error(t('连不上服务端：请确认服务端已启动'))
    } finally {
      submitting.current = false
    }
  }
  return (
    <form method="post" className="mt-8 space-y-3" onSubmit={submit}>
      <fieldset className="min-w-0 space-y-3 text-center">
        <legend className="mx-auto mb-2 text-base font-semibold">{t('双重身份验证')}</legend>
        <FactorInput login phase={feedback.phase} onRecoveryChange={setRecovery} onEdit={() => {
          feedback.reset()
        }} />
        {recovery && (
          <Button className="w-full" type="submit" disabled={busy}>{t(busy ? '登录中…' : '验证并登录')}</Button>
        )}
        <Button className="w-full" type="button" variant="ghost" disabled={busy} onClick={() => onBack()}>{t('返回上一步')}</Button>
      </fieldset>
    </form>
  )
}
