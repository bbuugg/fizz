/**
 * 保存插件设置项的值：POST /api/plugins/config
 *
 * 插件在 `plugin.json` 的 `settings` 里声明设置项，设置页渲染成表单，值存这里
 * （服务端）；挂载插件时作为 `apply(ctx, config)` 的第二个参数交给它 —— 于是
 * 「storage.to 的 API 令牌」这类东西不必再写进环境变量。
 *
 * 三条约束：
 * 1. **请求体是不可信输入**：只有插件**自己声明过**的键才收，类型按声明收敛（`select` 还要
 *    落在候选里）—— 否则界面上一个手改的请求就能往存储里塞任意键值；
 * 2. **密钥项**（`secret: true`）加密落盘（SecretBox），且空串 = **保持原值**（明文不在浏览器
 *    手里，没法回传）；要清空请显式传 `null`；
 * 3. 配置进入插件缓存指纹（`pluginFingerprint`），下一次调用界面或开始对话会使用新值。
 *
 * 不在这里返回刷新后的清单：前端保存成功后自己重拉（面板已有 load），少一份要同步的形状。
 */
import { inspectPluginUi } from '@fizz/plugin/loader'
import {
  isPluginSettingValue,
  type PluginConfigInput,
  type PluginSettingValue,
  type UiSettingItem,
  type UiSettingType
} from '@fizz/plugin'
import { discoverServerPlugins } from '@/lib/server/plugin-roots'
import { domain } from '@/lib/server/state'
import { refreshPluginModels  } from '@/lib/server/plugin-models'
import { invalidatePluginRuntime } from '@/lib/server/plugin-runtime'
import { editingPlugin } from '@/lib/server/plugin-lifecycle'
import { jsonError, parseJsonBody } from '@/app/api/_lib/auth'

const COLOR_RE = /^#[0-9a-fA-F]{6}$/

/** 按声明的类型收敛一个值；返回 undefined = 类型不对（回 400） */
function coerceValue(item: UiSettingItem, raw: unknown): PluginSettingValue | undefined {
  if (item.type === 'boolean') {
    if (typeof raw === 'boolean') return raw
    if (raw === 'true') return true
    if (raw === 'false') return false
    return undefined
  }
  if (item.type === 'number' || item.type === 'range') {
    if (typeof raw !== 'number' && typeof raw !== 'string') return undefined
    const n = typeof raw === 'number' ? raw : Number(raw)
    if (!Number.isFinite(n)) return undefined
    if (item.integer && !Number.isInteger(n)) return undefined
    if (item.min !== undefined && n < item.min) return undefined
    if (item.max !== undefined && n > item.max) return undefined
    return n
  }
  if (item.type === 'multiselect') {
    if (!Array.isArray(raw)) return undefined
    const allowed = new Set((item.options ?? []).map((o) => o.value))
    if (raw.some((value) => typeof value !== 'string' || !allowed.has(value))) return undefined
    return [...new Set(raw as string[])]
  }
  if (item.type === 'keyvalue') {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
    const entries: Array<[string, string]> = []
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      if (!key.trim() || typeof value !== 'string') return undefined
      entries.push([key, value])
    }
    return Object.fromEntries(entries)
  }
  if (item.type === 'json') {
    return isPluginSettingValue(raw) ? raw : undefined
  }
  // string / select / color / path / datetime
  if (typeof raw !== 'string') return undefined
  if (item.type === 'select' && !item.options?.some((o) => o.value === raw)) return undefined
  if (item.type === 'color' && !COLOR_RE.test(raw)) return undefined
  if (item.type === 'datetime' && Number.isNaN(Date.parse(raw))) return undefined
  return raw
}

export async function POST(request: Request): Promise<Response> {
  const body = await parseJsonBody<PluginConfigInput>(request)
  if (!body?.id || typeof body.id !== 'string') return jsonError(400, '缺少插件 id')
  if (!body.values || typeof body.values !== 'object' || Array.isArray(body.values)) {
    return jsonError(400, '缺少 values')
  }

  if (editingPlugin(body.id)) return jsonError(409, '插件正在变更')
  const all = await discoverServerPlugins()
  const target = all.find((d) => d.id === body.id)
  if (!target) return jsonError(404, '这个插件不存在或没被扫描到（可能已被删除）')

  // 它自己声明了哪些设置项 —— 只认这些键
  const { ui } = await inspectPluginUi([target])
  const declared = ui[target.id]?.settings ?? []
  if (declared.length === 0) return jsonError(400, '这个插件没有声明任何设置项')

  const patch: Record<string, PluginSettingValue | null> = {}
  for (const item of declared) {
    // action 只是「点一下调插件 RPC」，本身没有可保存的值
    if (item.type === 'action') continue
    if (!(item.id in body.values)) continue
    const raw = body.values[item.id]
    if (raw === null) {
      patch[item.id] = null
      continue
    }
    // 密钥项的空串 = 保持原值（界面留空就是「不改」），不当清空
    if (item.secret && raw === '') continue
    if (!isPluginSettingValue(raw)) {
      return jsonError(400, `设置项「${item.title}」的值类型不对`)
    }
    const value = coerceValue(item, raw)
    if (value === undefined) {
      const hint = item.type === 'number' || item.type === 'range'
        ? `应为${item.integer ? '整数' : '数字'}${item.min !== undefined || item.max !== undefined ? `（${item.min ?? '-∞'}–${item.max ?? '+∞'}）` : ''}`
        : `应为 ${item.type as UiSettingType}`
      return jsonError(400, `设置项「${item.title}」的值不合法（${hint}） / Invalid value`)
    }
    patch[item.id] = value
  }
  if (Object.keys(patch).length === 0) return jsonError(400, '没有任何可保存的设置项')

  // 发现与 inspect 都会 await：另一客户端可能已开始清理，写入前必须复查。
  if (editingPlugin(target.id)) return jsonError(409, '插件正在变更')
  try {
    domain.savePluginValues(
      target.id,
      patch,
      declared.filter((item) => item.secret).map((item) => item.id)
    )
  } catch (err) {
    return jsonError(500, `保存失败：${err instanceof Error ? err.message : String(err)}`)
  }
  // 插件可能用刚保存的 token 注册模型配置：立即重建全局模型清单
  await invalidatePluginRuntime(target.id)
  await refreshPluginModels()
  return Response.json({ ok: true })
}
