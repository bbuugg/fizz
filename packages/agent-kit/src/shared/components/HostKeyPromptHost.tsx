/**
 * SSH 主机密钥首次确认对话框（TOFU）的**全局宿主**。
 *
 * 服务端在连接未信任主机时经全局状态 WS 广播 `ssh:host-key-check`，这里订阅到事件后
 * 弹 AlertDialog，展示 host:port / 算法 / 指纹让用户决定。答复走 HTTP POST（上行），
 * 服务端与所有端的对话框都靠 `ssh:host-key-check-resolved` 一起收起。
 *
 * 挂在外壳 AppGate（web/desktop + mobile 两处），与 `<AppToaster />` 并列 —— 登录页
 * 与工作台共用同一个实例，不会漏掉在连接页发起的 SSH 连接。
 *
 * ⚠️ 这里展示的指纹只是给用户看的：权威比对永远在服务端用原始 host key 现算，
 * 对话框不参与「这台机器是否可信」的判定本身。
 */
import { useEffect, useRef, useState } from 'react'
import type { SshHostKeyCheckEvent } from '@fizz/agent/event-types'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '@fizz/ui/alert-dialog'
import { useAppContext } from '@fizz/agent-kit/shared/hooks/use-app-context'
import { subscribeServerEvent } from '@fizz/agent-kit/shared/lib/state-ws'
import { useT } from '@fizz/agent-kit/shared/lib/language'

export function HostKeyPromptHost() {
  const { app } = useAppContext()
  const t = useT()
  const [queue, setQueue] = useState<SshHostKeyCheckEvent[]>([])
  /** 已答复的 id：AlertDialogAction 点击会先触发 onClick(true) 再触发 onOpenChange(false)，去重避免答两次 */
  const answered = useRef<string | null>(null)

  useEffect(
    () =>
      subscribeServerEvent((event) => {
        if (event.type === 'ssh:host-key-check') {
          setQueue((q) => (q.some((x) => x.id === event.id) ? q : [...q, event]))
        } else if (event.type === 'ssh:host-key-check-resolved') {
          setQueue((q) => q.filter((x) => x.id !== event.id))
        }
      }),
    []
  )

  const answer = (id: string, approved: boolean, remember?: boolean) => {
    if (answered.current === id) return
    answered.current = id
    setQueue((q) => q.filter((x) => x.id !== id))
    // api 还没就绪（连接页阶段）就不发答复 —— 服务端闸门超时后按拒绝处理，仍然 fail closed
    void app.api?.resolveHostKeyCheck(id, approved, remember).catch(() => {
      // 服务端可能已超时 / 在别处答复；resolved:false 不是错误，忽略即可
    })
  }

  const current = queue[0]
  if (!current) return null

  return (
    <AlertDialog
      open
      onOpenChange={(next) => {
        // Esc / 点遮罩一律算「拒绝」（安全默认值）
        if (!next) answer(current.id, false)
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('信任这台主机的密钥？')}</AlertDialogTitle>
          <AlertDialogDescription className="wrap-anywhere">
            <span className="flex flex-col gap-2 text-sm">
              <span>
                {t('首次连接到这台主机，无法确认其身份。核对下面的指纹无误后再信任。')}
              </span>
              <span>
                <span className="text-muted-foreground">{t('主机')}：</span>
                <code className="font-mono">
                  {current.host}:{current.port}
                </code>
              </span>
              {current.hopLabel && (
                <span>
                  <span className="text-muted-foreground">{t('跳板')}：</span>
                  {current.hopLabel}
                </span>
              )}
              <span>
                <span className="text-muted-foreground">{t('算法')}：</span>
                {current.algorithm}
              </span>
              <span>
                <span className="text-muted-foreground">{t('指纹')}：</span>
                <code className="font-mono break-all">{current.fingerprint}</code>
              </span>
              <span className="text-muted-foreground">
                {t('「仅本次运行」只在本次服务运行期间有效，重启后会重新询问；「永久信任并保存」会把指纹记下来，下次连接自动比对，指纹若变化将拒绝连接。')}
              </span>
            </span>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={() => answer(current.id, false)}>
            {t('拒绝信任')}
          </AlertDialogCancel>
          <AlertDialogAction variant="outline" onClick={() => answer(current.id, true, false)}>
            {t('仅本次运行')}
          </AlertDialogAction>
          <AlertDialogAction onClick={() => answer(current.id, true, true)}>
            {t('永久信任并保存')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
