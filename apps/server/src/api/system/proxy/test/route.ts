/**
 * **测试代理连通性**：POST `/api/system/proxy/test`。
 *
 * body 与保存接口同形（`ProxySettingsPatch`），但**不落盘、不改全局代理**：用当前盘上
 * 配置合并补丁（密码同样支持「缺省沿用已存」「null 清除」「新值替换」），解析出生效配置
 * （手动直接用，自动检测现探测），拿临时 Dispatcher 经代理发一次轻量请求。返回
 * `ProxyTestResult`（`{ ok, message, latencyMs? }`），错误信息里的凭据已打码。
 */
import { browserProxyCompatibilityError } from '@fizz/workspace/proxy'
import { domain } from '@/lib/server/state'
import { resolveProxyRuntime, testOutboundProxy } from '@/lib/server/outbound-proxy'
import { parseProxyPatch } from '@/lib/server/proxy-settings'
import { jsonError, parseJsonBody } from '@/app/api/_lib/auth'

export async function POST(request: Request): Promise<Response> {
  const body = await parseJsonBody<unknown>(request)
  const current = domain.getProxySettings().settings
  const parsed = parseProxyPatch(body, current)
  if (!parsed.ok) return jsonError(400, parsed.error)

  const config = domain.resolveProxyDraftConfig(parsed.patch)
  const { resolved, detection } = resolveProxyRuntime(config)
  if (!resolved) {
    if (config.settings.mode === 'auto') {
      return Response.json({ ok: false, message: detection?.message ?? '未检测到可用的代理' })
    }
    return jsonError(400, '请先选择手动代理并填写有效的代理地址')
  }

  const compatibilityError = browserProxyCompatibilityError(
    resolved.protocol, Boolean(resolved.username || resolved.password)
  )
  if (compatibilityError) return jsonError(400, compatibilityError)

  return Response.json(await testOutboundProxy(resolved))
}
