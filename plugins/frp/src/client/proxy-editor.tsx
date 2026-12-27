/** 映射编辑器不接触密钥；保存只通过宿主设置桥。 */
import { useId, useRef, useState } from 'react'
import type { PluginClientI18n } from '@fizz/plugin-sdk/client'
import { Button } from '@fizz/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@fizz/ui/dialog'
import { Input } from '@fizz/ui/input'
import { Label } from '@fizz/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@fizz/ui/select'
import { parseProxies } from '../shared/proxies'
import type { ProxyRule, ProxyType } from '../shared/types'

export function ProxyEditor({ rule, t, onClose, onSave }: {
  rule: ProxyRule
  t: PluginClientI18n['t']
  onClose: () => void
  onSave: (rule: ProxyRule) => Promise<void>
}) {
  const id = useId()
  const errorRef = useRef<HTMLParagraphElement>(null)
  const [name, setName] = useState(rule.name)
  const [type, setType] = useState<ProxyType>(rule.type)
  const [localIP, setLocalIP] = useState(rule.localIP)
  const [localPort, setLocalPort] = useState(String(rule.localPort))
  const [remotePort, setRemotePort] = useState(String(rule.remotePort ?? 6000))
  const [domains, setDomains] = useState(rule.customDomains?.join(', ') ?? '')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const hostType = type === 'http' || type === 'https'
  return (
    <Dialog open onOpenChange={open => { if (!open && !saving) onClose() }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('编辑映射')}</DialogTitle>
          <DialogDescription>{t('保存配置会重载插件；自动启动关闭时需手动启动。')}</DialogDescription>
        </DialogHeader>
        <form className="space-y-4" aria-label={t('编辑映射')} onChange={() => setError('')} onSubmit={event => {
          event.preventDefault()
          if (saving) return
          setSaving(true)
          void (async () => {
            try {
              const next = parseProxies(JSON.stringify([{ name, type, localIP, localPort: Number(localPort),
                ...(hostType ? { customDomains: domains.split(/[,，\s]+/).filter(Boolean) } : { remotePort: Number(remotePort) })
              }]))[0]!
              await onSave(next)
              onClose()
            } catch (err) {
              setError(t(err instanceof Error ? err.message : String(err)))
              requestAnimationFrame(() => errorRef.current?.focus())
            } finally { setSaving(false) }
          })()
        }}>
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-name`}>{t('名称')}</Label>
            <Input variant="muted" id={`${id}-name`} name="name" value={name} onChange={e => setName(e.target.value)} required maxLength={64} autoCapitalize="none" spellCheck={false} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-type`}>{t('协议')}</Label>
            <Select name="type" value={type} onValueChange={value => { if (value) { setType(value as ProxyType); setError('') } }}>
              <SelectTrigger variant="muted" id={`${id}-type`}><SelectValue /></SelectTrigger>
              <SelectContent>{(['tcp', 'udp', 'http', 'https'] as const).map(item => <SelectItem key={item} value={item}>{item.toUpperCase()}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-localIP`}>{t('本地地址')}</Label>
            <Input variant="muted" id={`${id}-localIP`} name="localIP" value={localIP} onChange={e => setLocalIP(e.target.value)} required autoCapitalize="none" spellCheck={false} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-localPort`}>{t('本地端口')}</Label>
            <Input variant="muted" id={`${id}-localPort`} name="localPort" type="number" min={1} max={65535} step={1} value={localPort} onChange={e => setLocalPort(e.target.value)} required />
          </div>
          {hostType ? (
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-domains`}>{t('域名（逗号分隔）')}</Label>
              <Input variant="muted" id={`${id}-domains`} name="domains" value={domains} onChange={e => setDomains(e.target.value)} required autoCapitalize="none" spellCheck={false} aria-describedby={`${id}-hint`} />
              <p id={`${id}-hint`} className="text-xs text-muted-foreground">{t('服务端需开启对应虚拟主机端口；HTTPS 由本地服务终止 TLS。')}</p>
            </div>
          ) : (
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-remotePort`}>{t('远端端口')}</Label>
              <Input variant="muted" id={`${id}-remotePort`} name="remotePort" type="number" min={1} max={65535} step={1} value={remotePort} onChange={e => setRemotePort(e.target.value)} required />
            </div>
          )}
          {error && <p ref={errorRef} tabIndex={-1} role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={saving} onClick={onClose}>{t('取消')}</Button>
            <Button type="submit" disabled={saving}>{t(saving ? '保存中…' : '保存映射')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
