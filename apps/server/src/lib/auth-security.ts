/**
 * 登录安全相关的运行时设置（来自 `CoreData.prefs` 里那几个 key）。
 *
 * ## 为什么有一份内存镜像
 *
 * `auth-jwt` / `captcha` / `rate-limit` 是鉴权链最底层的纯模块：它们**不能** import
 * `server/state`（那里有 top-level await 打开真实数据目录，单测 import 一下就会写用户目录），
 * 但设置页改完又要立刻生效。所以沿用 `docker.ts` 的 `configureDockerConnection` 同款做法：
 * 由 `state.ts` 启动时与 `POST /api/prefs` 保存后调用 `configureAuthSecurity` 刷新这份镜像，
 * 底层模块只读镜像。
 *
 * 默认值与 `DEFAULT_PREFS` 对齐（`normalizePref` 负责夹紧 / 回落），没调过 configure 时
 * 与旧版环境变量缺省行为一致：验证码开、限流开、每 60 秒 10 次、token 30 分钟。
 */
import { normalizePref, type PrefsSnapshot } from '@fizz/workspace/prefs'

export interface AuthSecuritySettings {
  /** JWT 有效期（分钟） */
  tokenTtlMin: number
  /** 登录是否要求验证码（鉴权启用时生效） */
  authCaptcha: boolean
  /** 登录是否启用滑动窗口限流 */
  loginRateLimit: boolean
  /** 窗口内最大尝试次数 */
  loginRateMax: number
  /** 窗口长度（秒） */
  loginRateWindowSec: number
}

function read(prefs: Partial<PrefsSnapshot> | undefined): AuthSecuritySettings {
  return {
    tokenTtlMin: Number(normalizePref('fizz.web.tokenTtl', prefs?.['fizz.web.tokenTtl'])),
    authCaptcha: normalizePref('fizz.web.authCaptcha', prefs?.['fizz.web.authCaptcha']) === '1',
    loginRateLimit: normalizePref('fizz.web.loginRateLimit', prefs?.['fizz.web.loginRateLimit']) === '1',
    loginRateMax: Number(normalizePref('fizz.web.loginRateMax', prefs?.['fizz.web.loginRateMax'])),
    loginRateWindowSec: Number(
      normalizePref('fizz.web.loginRateWindowSec', prefs?.['fizz.web.loginRateWindowSec'])
    )
  }
}

let current: AuthSecuritySettings = read(undefined)

/** 用一份（完整或部分）偏好刷新镜像；缺的 key 按默认值处理 */
export function configureAuthSecurity(prefs?: Partial<PrefsSnapshot>): void {
  current = read(prefs)
}

/** 当前生效的登录安全设置（每次调用现取，改完立刻生效） */
export function authSecurity(): AuthSecuritySettings {
  return current
}
