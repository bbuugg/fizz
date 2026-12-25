/**
 * 插件路由：扫插件目录 + 全局启停设置。
 *
 * 插件只有全局作用域（用户级 `~/.fizz/plugins`），启停与活动栏入口存全局一份
 * （`domain.getGlobalPluginSettings`）。
 *
 * 装配与响应形状都在 `_lib/list.ts`（安装 / 卸载两条路由共用同一份，返回同一形状）。
 */
import { domain } from '@/lib/server/state'
import { refreshPluginModels  } from '@/lib/server/plugin-models'
import { invalidatePluginRuntime } from '@/lib/server/plugin-runtime'
import { parseJsonBody } from '@/app/api/_lib/auth'
import { listGlobal } from './_lib/list'

export async function GET() {
  return listGlobal()
}

export async function POST(request: Request) {
  const body = await parseJsonBody<{
    disabled?: string[]
    hiddenActivities?: string[]
  }>(request)
  // HTTP 请求体是不可信输入：非字符串项直接丢掉；没传的字段保持原值（局部更新）
  const patch: { disabled?: string[]; hiddenActivities?: string[] } = {}
  if (Array.isArray(body?.disabled)) {
    patch.disabled = body.disabled.filter((x): x is string => typeof x === 'string')
  }
  if (Array.isArray(body?.hiddenActivities)) {
    patch.hiddenActivities = body.hiddenActivities.filter((x): x is string => typeof x === 'string')
  }

  const before = new Set(domain.getGlobalPluginSettings().disabled)
  domain.saveGlobalPluginSettings(patch)
  if (patch.disabled) {
    const after = new Set(patch.disabled)
    const changed = [...new Set([...before, ...after])].filter(id => id && before.has(id) !== after.has(id))
    for (const id of changed) await invalidatePluginRuntime(id)
    if (changed.length) await refreshPluginModels()
  }
  return listGlobal()
}
