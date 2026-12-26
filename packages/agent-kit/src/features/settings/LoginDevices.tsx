import { useEffect, useState } from 'react'
import { MonitorSmartphone } from 'lucide-react'
import { toast } from 'sonner'
import type { LoginSessionsResult, RevokeLoginInput } from '@fizz/contracts/agent-api'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { Button } from '@fizz/ui/button'
import { SettingsRow } from '@fizz/ui/settings-navigation'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@fizz/ui/dialog'

export function LoginDevices({ api, disconnect }: { api: NonNullable<AgentApp['api']>; disconnect: () => void }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [data, setData] = useState<LoginSessionsResult>()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const [confirm, setConfirm] = useState<RevokeLoginInput>()

  useEffect(() => {
    if (!open) return
    let active = true
    setFailed(false)
    setData(undefined)
    void api.loginSessions().then(
      result => { if (active) setData(result) },
      () => { if (active) setFailed(true) }
    )
    return () => { active = false }
  }, [api, open, refresh])

  const revoke = async (input: RevokeLoginInput) => {
    if (busy) return
    setBusy(true)
    try {
      const next = await api.revokeLogin(input)
      setConfirm(undefined)
      if (data?.current && !next.sessions.some(row => row.id === data.current)) {
        setOpen(false)
        disconnect()
      } else setData(next)
    } catch {
      toast.error(t('退出设备失败，请重试'))
    } finally {
      setBusy(false)
    }
  }
  const target = confirm?.action === 'one' ? data?.sessions.find(row => row.id === confirm.id) : undefined
  const title = confirm?.action === 'all' ? '退出全部设备' : confirm?.action === 'others' ? '退出其他设备' : '退出此设备'
  return <>
    <SettingsRow
      icon={<MonitorSmartphone className="size-4" />}
      title={t('登录设备')}
      description={t('每次登录单独列出，共用该登录的标签页会一起退出。')}
      onClick={() => setOpen(true)}
    />
    <Dialog open={open} onOpenChange={value => {
      if (busy) return
      setOpen(value)
      setConfirm(undefined)
      if (!value) setData(undefined)
    }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>{t(confirm ? title : '登录设备')}</DialogTitle>
          <DialogDescription>{t(confirm ? '退出后，所选登录的连接将立即断开，需要重新登录。' : '每次登录单独列出，共用该登录的标签页会一起退出。')}</DialogDescription>
        </DialogHeader>
        {confirm ? <>
          {target && <p className="break-all text-sm">{target.client} · {target.ip} · {new Date(target.createdAt).toLocaleString()}</p>}
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setConfirm(undefined)}>{t('取消')}</Button>
            <Button variant="destructive" disabled={busy} onClick={() => void revoke(confirm)}>{t(title)}</Button>
          </DialogFooter>
        </> : <>
          <div className="min-w-0 divide-y" aria-live="polite">
            {failed ? t('加载登录设备失败') : !data ? t('加载中…') : !data.sessions.length ? t('暂无登录设备') :
              data.sessions.map(row => <div key={row.id} className="flex items-start gap-2 py-3">
                <div className="min-w-0 flex-1 space-y-1 break-words text-xs text-muted-foreground">
                  <p className="text-sm font-medium text-foreground">{row.client} {row.id === data.current && `· ${t('当前设备')}`}</p>
                  <p className="break-all">IP · {row.ip}</p>
                  <p>{t('登录时间')} · {new Date(row.createdAt).toLocaleString()}</p>
                  <p>{t('最近活跃')} · {new Date(row.lastActiveAt).toLocaleString()}</p>
                  <p>{t('到期时间')} · {new Date(row.expiresAt).toLocaleString()}</p>
                </div>
                <Button size="sm" variant="outline" onClick={() => setConfirm({ action: 'one', id: row.id })}>{t('退出此设备')}</Button>
              </div>)}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" disabled={!data && !failed} onClick={() => setRefresh(v => v + 1)}>{t('刷新')}</Button>
            {data?.current && <Button size="sm" variant="outline" disabled={data.sessions.length < 2} onClick={() => setConfirm({action: 'others'})}>{t('退出其他设备')}</Button>}
            <Button size="sm" variant="destructive" disabled={!data?.sessions.length} onClick={() => setConfirm({action: 'all'})}>{t('退出全部设备')}</Button>
          </div>
        </>}
      </DialogContent>
    </Dialog>
  </>
}
