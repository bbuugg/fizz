/**
 * 状态栏的「运行中的 SSH 隧道」徽标。
 *
 * ## 有事才出现
 *
 * 只有至少一条隧道处于 `running` 才渲染（与后台任务 / SFTP 传输徽标同一个原则）：
 * 没有隧道在跑时回 `null`，不占底栏位置。`starting` 不算 —— 它只是启动中的瞬态，
 * 真正跑起来由 state-ws 的 `sshTunnels` 快照推过来，徽标随之出现。
 *
 * ## 数据来源
 *
 * 直接读 store 的 `sshTunnels` / `tunnelRuntimes`（state-ws 快照域，服务端推送，
 * 不轮询）：起停与连接数变化都会立刻反映到徽标上。隧道是服务端后台能力 —— 用户关掉
 * 隧道面板、切到别的标签后它仍在跑，所以入口必须挂在全局状态栏。
 *
 * 点一下打开全局单例的隧道面板（`openTunnelTab`）；悬停提示列出正在运行的隧道名。
 */
import { useMemo } from 'react'
import { Network } from 'lucide-react'
import { IconTip } from '@fizz/agent-kit/shared/components/IconTip'
import { STATUS_ITEM_CLASS } from '@fizz/agent-kit/shared/lib/status-bar'
import { useAgentStore } from '@fizz/agent-kit/shared/lib/stores/agent-store'
import { openTunnelTab } from '@fizz/agent-kit/shared/lib/tool-tabs'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { tunnelName } from '@fizz/agent-kit/features/tunnels/tunnel-format'

export function TunnelBadge({ side = 'top' }: { side?: 'top' | 'bottom' }) {
  const t = useT()
  const tunnels = useAgentStore((s) => s.sshTunnels)
  const runtimes = useAgentStore((s) => s.tunnelRuntimes)

  const runningNames = useMemo(() => {
    const nameById = new Map(tunnels.map((t) => [t.id, tunnelName(t)]))
    return runtimes
      .filter((r) => r.status === 'running')
      .map((r) => nameById.get(r.id) ?? r.id)
  }, [tunnels, runtimes])

  if (runningNames.length === 0) return null

  const count = runningNames.length
  return (
    <IconTip label={t('运行中的隧道（{count}）：{names}', { count, names: runningNames.join('、') })} side={side}>
      <button
        type="button"
        className={STATUS_ITEM_CLASS}
        aria-label={t('运行中的 SSH 隧道：{count} 条', { count })}
        onClick={() => openTunnelTab()}
      >
        <Network className="size-3" />
        <span className="tabular-nums">{t('隧道 {count}', { count })}</span>
      </button>
    </IconTip>
  )
}
