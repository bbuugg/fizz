/**
 * 设置 →「插件」：**全局（用户级）插件**的管理页。
 *
 * 只管 `~/.fizz/plugins` 那一份，启停存服务端全局一份、与项目无关 —— 用户级插件对所有
 * 项目生效，开关自然也该是全局的。**项目自己的插件**由「项目设置 → 插件」页管
 * （见 `features/projects/WorkspaceSettingsDialog`），两个面刻意不混。
 *
 * 内容本体是与项目设置共用的 `shared/components/PluginsPanel`（同一份列表 / 启停逻辑），
 * 这里只把作用域定死成 `global`，并在下方放全局的插件超时设置（界面渲染 / RPC）。
 */
import { Timer } from 'lucide-react'
import { NumberField } from '@fizz/ui/number-field'
import {
  DEFAULT_PLUGIN_RPC_TIMEOUT_SEC,
  DEFAULT_PLUGIN_UI_TIMEOUT_SEC,
  MAX_PLUGIN_RPC_TIMEOUT_SEC,
  MAX_PLUGIN_UI_TIMEOUT_SEC
} from '@fizz/contracts'
import { PluginsPanel } from '@fizz/agent-kit/shared/components/PluginsPanel'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { useT } from '@fizz/agent-kit/shared/lib/language'

export function PluginsTab({ app }: { app: AgentApp }) {
  const tr = useT()
  return (
    <div className="space-y-6">
      <PluginsPanel app={app} scope="global" />

      <section className="space-y-3">
        <div className="flex items-center gap-1.5 text-sm font-medium">
          <Timer className="size-3.5" />
          {tr('插件超时')}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <p className="text-xs leading-4 text-muted-foreground">
              {tr('插件界面渲染与动作回调的超时，默认 {n} 秒。', {
                n: DEFAULT_PLUGIN_UI_TIMEOUT_SEC
              })}
            </p>
            <div className="flex items-center gap-2">
              <NumberField
                variant="muted"
                value={app.pluginUiTimeoutSec}
                min={1}
                max={MAX_PLUGIN_UI_TIMEOUT_SEC}
                onValueChange={(next) =>
                  app.setPluginUiTimeoutSec(next ?? DEFAULT_PLUGIN_UI_TIMEOUT_SEC)
                }
                invalidHint={tr('需为 {min}–{max} 的整数，离开输入框会夹到最近的边界', {
                  min: 1,
                  max: MAX_PLUGIN_UI_TIMEOUT_SEC
                })}
                aria-label={tr('插件界面超时')}
                className="w-28 font-mono"
              />
              <span className="text-xs text-muted-foreground">{tr('秒')}</span>
            </div>
          </div>
          <div className="space-y-1.5">
            <p className="text-xs leading-4 text-muted-foreground">
              {tr('插件 RPC 调用的超时，默认 {n} 秒。', {
                n: DEFAULT_PLUGIN_RPC_TIMEOUT_SEC
              })}
            </p>
            <div className="flex items-center gap-2">
              <NumberField
                variant="muted"
                value={app.pluginRpcTimeoutSec}
                min={1}
                max={MAX_PLUGIN_RPC_TIMEOUT_SEC}
                onValueChange={(next) =>
                  app.setPluginRpcTimeoutSec(next ?? DEFAULT_PLUGIN_RPC_TIMEOUT_SEC)
                }
                invalidHint={tr('需为 {min}–{max} 的整数，离开输入框会夹到最近的边界', {
                  min: 1,
                  max: MAX_PLUGIN_RPC_TIMEOUT_SEC
                })}
                aria-label={tr('插件 RPC 超时')}
                className="w-28 font-mono"
              />
              <span className="text-xs text-muted-foreground">{tr('秒')}</span>
            </div>
          </div>
        </div>
      </section>
    </div>
  )
}
