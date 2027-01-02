/**
 * **出站网络代理**：GET / POST `/api/system/proxy`。
 *
 * - GET  → `ProxySettingsView`（设置 + `hasPassword` + 自动检测结果，不含密码明文）；
 * - POST → body `ProxySettingsPatch`（缺字段 = 保留；`password: null` = 清除密码）。
 *
 * 保存后**立刻生效、不用重启**：重新解析生效配置（手动用设置，自动检测走
 * `detectAutoProxy`），交给 `configureOutboundProxy` 换全局 Dispatcher、写子进程环境变量、
 * 更新 Playwright 读取的进程内快照。`force` 让「自动检测 / 重新检测」每次都重新探测。
 *
 * 密码落盘走 SecretBox（同模型 apiKey），任何响应都只回 `hasPassword`，不回传密码本身。
 */
import { browserProxyCompatibilityError } from '@fizz/workspace/proxy'
import { domain } from '@/lib/server/state'
import {
  configureOutboundProxy,
  getAutoProxyDetection,
  previewAutoProxyDetection,
  resolveProxyRuntime
} from '@/lib/server/outbound-proxy'
import { parseProxyPatch } from '@/lib/server/proxy-settings'
import { jsonError, parseJsonBody } from '@/app/api/_lib/auth'

export async function GET(): Promise<Response> {
  const view = domain.getProxySettings()
  return Response.json({
    ...view,
    detected: view.settings.mode === 'auto' ? previewAutoProxyDetection() : null
  })
}

export async function POST(request: Request): Promise<Response> {
  const body = await parseJsonBody<unknown>(request)
  const current = domain.getProxySettings().settings
  const parsed = parseProxyPatch(body, current)
  if (!parsed.ok) return jsonError(400, parsed.error)

  const { resolved } = resolveProxyRuntime(domain.resolveProxyDraftConfig(parsed.patch))
  const compatibilityError = resolved && browserProxyCompatibilityError(
    resolved.protocol, Boolean(resolved.username || resolved.password)
  )
  if (compatibilityError) return jsonError(400, compatibilityError)

  domain.saveProxySettings(parsed.patch)
  configureOutboundProxy(domain.getProxyRuntimeConfig(), { force: true })
  const view = domain.getProxySettings()
  return Response.json({
    ...view,
    detected: view.settings.mode === 'auto' ? getAutoProxyDetection() : null
  })
}
