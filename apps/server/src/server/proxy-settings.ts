/**
 * 出站代理设置接口的入参校验（保存与测试连接两条路共用，避免两处口径漂移）。
 *
 * 只做形状 / 长度 / URL 校验；密码的加密、缺省保留与清除语义在 `AgentDomain.saveProxySettings`
 * 里。校验失败返回可读中文错误，路由层统一 400。
 */
import {
  normalizeBypassList,
  parseProxyUrl,
  type ProxySettingsPatch
} from '@fizz/workspace/proxy'

export type ProxyPatchResult =
  | { ok: true; patch: ProxySettingsPatch }
  | { ok: false; error: string }

/**
 * 解析并校验补丁；`current` 是盘上现有设置（用来判断合并后的 mode 与 url）。
 *
 * 密码：`null` = 清除；非空字符串 = 替换；空串 / 缺省 = 保持原密码（不写进 patch）。
 */
export function parseProxyPatch(
  body: unknown,
  current: { mode: string; url: string }
): ProxyPatchResult {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: '请求体必须是 JSON 对象' }
  }
  const raw = body as Record<string, unknown>
  const patch: ProxySettingsPatch = {}

  const mode = raw.mode === undefined ? current.mode : raw.mode
  if (mode !== 'direct' && mode !== 'auto' && mode !== 'manual') {
    return { ok: false, error: 'mode 只能是 direct / auto / manual' }
  }
  if (raw.mode !== undefined) patch.mode = mode

  if (raw.url !== undefined) {
    if (typeof raw.url !== 'string') return { ok: false, error: '代理地址必须是字符串' }
    if (raw.url.length > 2048) return { ok: false, error: '代理地址过长' }
    patch.url = raw.url.trim()
  }

  if (raw.username !== undefined) {
    if (typeof raw.username !== 'string') return { ok: false, error: '用户名必须是字符串' }
    const username = raw.username.trim()
    if (username.length > 256) return { ok: false, error: '用户名不能超过 256 个字符' }
    patch.username = username
  }

  if (raw.noProxy !== undefined) {
    if (typeof raw.noProxy !== 'string') return { ok: false, error: '绕过列表必须是字符串' }
    if (raw.noProxy.length > 8192) return { ok: false, error: '绕过列表过长' }
    patch.noProxy = normalizeBypassList(raw.noProxy)
  }

  if (raw.password !== undefined) {
    if (raw.password === null) {
      patch.password = null
    } else if (typeof raw.password !== 'string') {
      return { ok: false, error: '密码必须是字符串' }
    } else if (raw.password.length > 1024) {
      return { ok: false, error: '密码不能超过 1024 个字符' }
    } else if (raw.password !== '') {
      patch.password = raw.password
    }
  }

  if (mode === 'manual') {
    const parsed = parseProxyUrl(patch.url ?? current.url)
    if (!parsed.ok) return { ok: false, error: parsed.error }
  }

  return { ok: true, patch }
}
