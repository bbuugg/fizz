/**
 * 已信任的 SSH 主机密钥管理（TOFU）：列出所有已保存的指纹并允许撤销。
 *
 * 撤销的用途：服务器重装 / 换密钥后旧指纹会一直触发「密钥变更」而连不上，这里删掉旧
 * 信任，下次连接重新走一遍确认即可。撤销是轻量操作（只是回到「未知主机」状态），
 * 不需要二次确认弹窗。
 *
 * 表单弹窗按仓库约定 `sm:max-w-md`；指纹是公钥派生数据，明文展示即可。
 */
import { useEffect, useState } from 'react'
import { KeyRound, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import type { TrustedHostKeyView } from '@fizz/contracts/agent-api'
import { Button } from '@fizz/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@fizz/ui/dialog'
import { useAppContext } from '@fizz/agent-kit/shared/hooks/use-app-context'
import { useT } from '@fizz/agent-kit/shared/lib/language'

export function TrustedHostKeysDialog({
  open,
  onOpenChange
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { app } = useAppContext()
  const t = useT()
  const [keys, setKeys] = useState<TrustedHostKeyView[]>([])

  // 每次打开重新拉一份（服务端是唯一真源；不在 useEffect 依赖里放 app —— 它每次渲染都是新的）
  useEffect(() => {
    if (!open) return
    let cancelled = false
    app.api
      ?.listTrustedHostKeys()
      .then((list) => {
        if (!cancelled) setKeys(list)
      })
      .catch(() => {
        if (!cancelled) toast.error(t('加载已信任主机密钥失败'))
      })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const revoke = (key: TrustedHostKeyView) => {
    app.api
      ?.untrustHostKey(key.host, key.port)
      .then(setKeys)
      .catch(() => toast.error(t('撤销信任失败')))
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('已信任主机密钥')}</DialogTitle>
          <DialogDescription>
            {t('首次连接时确认保存的主机指纹。删除后下次连接会重新要求确认。')}
          </DialogDescription>
        </DialogHeader>
        <div className="flex max-h-[50vh] flex-col gap-2 overflow-y-auto wrap-anywhere">
          {keys.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              {t('还没有信任任何主机密钥。')}
            </p>
          ) : (
            keys.map((key) => (
              <div
                key={`${key.host}:${key.port}`}
                className="flex items-start gap-2 rounded-md border px-3 py-2"
              >
                <KeyRound className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1 text-sm">
                  <div className="font-medium">
                    {key.host}:{key.port}
                  </div>
                  <div className="text-muted-foreground">{key.algorithm}</div>
                  <code className="font-mono text-xs break-all">{key.fingerprint}</code>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={t('撤销信任')}
                  onClick={() => revoke(key)}
                >
                  <Trash2 className="size-3.5" />
                </Button>
              </div>
            ))
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
