/**
 * 通用设置 →「网络代理」分组里的表单。
 *
 * 交互对齐「屏幕常亮」等通用设置项：代理模式用 `SettingsChoicePopover` 选择，选到手动代理
 * 后在下方展开表单；**修改即存、实时生效，没有保存按钮**（输入停顿后自动提交，模式切换、
 * 清除密码立即提交）。
 *
 * 代理配置是**服务端全局**一份（不是各端的本地偏好）：
 * - 保存走 `POST /api/system/proxy`，密码落盘加密、读取只回 `hasPassword`；
 * - 保存即生效（服务端换全局 Dispatcher + 写子进程环境变量 + 更新浏览器代理快照），不用重启；
 * - 作用于 AI 请求、MCP、网页抓取、命令行子进程与内置浏览器。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Globe, Loader2 } from 'lucide-react'
import { Button } from '@fizz/ui/button'
import { Input } from '@fizz/ui/input'
import { SettingsChoicePopover } from '@fizz/agent-kit/features/settings/ChoicePopover'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import {
  browserProxyCompatibilityError,
  parseProxyUrl,
  type ProxySettings,
  type ProxySettingsPatch,
  type ProxySettingsView,
  type ProxyTestResult
} from '@fizz/workspace/proxy'

const PROXY_MODES: Array<{ value: ProxySettings['mode']; label: string }> = [
  { value: 'direct', label: '直接连接' },
  { value: 'auto', label: '自动检测' },
  { value: 'manual', label: '手动代理' }
]

/** 输入停顿多久后自动提交（模式切换 / 清除密码走即时提交） */
const APPLY_DEBOUNCE_MS = 450

function buildPatch(
  settings: ProxySettings,
  password: string,
  clearPassword: boolean
): ProxySettingsPatch {
  const body: ProxySettingsPatch = {
    mode: settings.mode,
    url: settings.url.trim(),
    username: settings.username.trim(),
    noProxy: settings.noProxy
  }
  if (clearPassword) body.password = null
  else if (password !== '') body.password = password
  return body
}

function patchKey(patch: ProxySettingsPatch): string {
  return JSON.stringify(patch)
}

export function ProxySection({ app }: { app: AgentApp }) {
  const tr = useT()
  const api = app.api
  const [view, setView] = useState<ProxySettingsView | null>(null)
  const [draft, setDraft] = useState<ProxySettings | null>(null)
  /** 新输入的密码（空 = 不改动已存密码） */
  const [password, setPassword] = useState('')
  /** 用户点了「清除已保存的密码」：自动提交 `password: null` */
  const [clearPassword, setClearPassword] = useState(false)
  const [saving, setSaving] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<ProxyTestResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  /** 最近一次已提交（成功或失败）的补丁指纹：避免回包后重复提交同一份内容 */
  const appliedKeyRef = useRef<string | null>(null)

  const load = useCallback(async () => {
    if (!api) return
    try {
      const next = await api.getProxySettings()
      setView(next)
      setDraft(next.settings)
      setPassword('')
      setClearPassword(false)
      setError(null)
      appliedKeyRef.current = patchKey(buildPatch(next.settings, '', false))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [api])

  useEffect(() => {
    void load()
  }, [load])

  const parsed = draft?.mode === 'manual' ? parseProxyUrl(draft.url) : null
  const compatibilityError = parsed?.ok && draft
    ? browserProxyCompatibilityError(parsed.value.protocol, Boolean(
      draft.username.trim() || (clearPassword ? '' : password || view?.hasPassword)
    ))
    : null
  const canApply = !!draft && (draft.mode !== 'manual' || parsed?.ok === true) && !compatibilityError
  const validationError =
    draft && draft.mode === 'manual' && draft.url.trim() !== '' && parsed && !parsed.ok
      ? parsed.error
      : compatibilityError

  // 修改即存：同一时刻只发一个保存请求，串行排队；模式切换与清密码立即生效，输入停顿后提交
  useEffect(() => {
    if (!api || !view || !draft || !canApply || saving) return
    const body = buildPatch(draft, password, clearPassword)
    const key = patchKey(body)
    if (key === appliedKeyRef.current) return
    const immediate = draft.mode !== view.settings.mode || clearPassword
    const timer = window.setTimeout(
      () => {
        appliedKeyRef.current = key
        setSaving(true)
        void api
          .saveProxySettings(body)
          .then((next) => {
            setView(next)
            setError(null)
            // 只清掉「已提交且之后没再改」的密码输入，避免打字途中被回包清空
            if (body.password) setPassword((prev) => (prev === body.password ? '' : prev))
            if (body.password === null) setClearPassword((prev) => (prev ? false : prev))
          })
          .catch((err: unknown) => {
            setError(err instanceof Error ? err.message : String(err))
          })
          .finally(() => {
            setSaving(false)
          })
      },
      immediate ? 0 : APPLY_DEBOUNCE_MS
    )
    return () => window.clearTimeout(timer)
  }, [api, view, draft, password, clearPassword, canApply, saving])

  const edit = (next: Partial<ProxySettings>): void => {
    setError(null)
    setTestResult(null)
    setDraft((prev) => (prev ? { ...prev, ...next } : prev))
  }

  /** 重新探测系统代理并让它立即生效（自动检测模式下用） */
  const refreshDetect = async (): Promise<void> => {
    if (!api || !draft || draft.mode !== 'auto' || refreshing || saving) return
    setRefreshing(true)
    setError(null)
    try {
      const next = await api.saveProxySettings(buildPatch(draft, password, clearPassword))
      setView(next)
      setTestResult(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setRefreshing(false)
    }
  }

  const test = async (): Promise<void> => {
    if (!api || !draft || !canApply || testing || draft.mode !== 'manual') return
    setTesting(true)
    setTestResult(null)
    try {
      const result = await api.testProxySettings(buildPatch(draft, password, clearPassword))
      setTestResult(result)
    } catch (err) {
      setTestResult({ ok: false, message: err instanceof Error ? err.message : String(err) })
    } finally {
      setTesting(false)
    }
  }

  if (!draft) {
    return error ? (
      <p className="break-words px-3.5 py-3 text-[11px] leading-4 text-destructive">{error}</p>
    ) : null
  }

  const showError = validationError ?? error

  return (
    <>
      <SettingsChoicePopover
        title={tr('代理模式')}
        icon={<Globe className="size-3.5" />}
        description={tr('切换后立即生效')}
        valueLabel={tr(PROXY_MODES.find((item) => item.value === draft.mode)?.label ?? '直接连接')}
        value={draft.mode}
        onSelect={(next) => {
          setError(null)
          setTestResult(null)
          setDraft((prev) => (prev ? { ...prev, mode: next } : prev))
        }}
        options={PROXY_MODES.map((item) => ({ value: item.value, label: tr(item.label) }))}
      />

      {draft.mode === 'auto' && (
        <div className="space-y-2 px-3.5 pb-3">
          <div className="flex flex-wrap items-center gap-2">
            <p className="min-w-0 text-xs leading-5 text-muted-foreground">
              {view?.detected
                ? view.detected.found
                  ? (
                    <>
                      {tr('已检测到')}{' '}
                      <span className="break-all font-mono">{view.detected.url}</span>
                      {`（${tr(view.detected.source === 'env' ? '环境变量' : '系统代理')}）`}
                    </>
                  )
                  : tr(view.detected.message)
                : tr('正在检测…')}
            </p>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-6 px-2 text-xs"
              disabled={!api || refreshing || saving}
              onClick={() => void refreshDetect()}
            >
              {refreshing ? <Loader2 className="size-3.5 animate-spin" /> : tr('重新检测')}
            </Button>
            {saving && <Loader2 className="size-3.5 animate-spin text-muted-foreground" />}
          </div>
        </div>
      )}

      {draft.mode === 'manual' && (
        <div className="space-y-2 px-3.5 pb-3">
          <Input
            variant="muted"
            value={draft.url}
            onChange={(event) => edit({ url: event.target.value })}
            placeholder="http://127.0.0.1:7890 / socks5://127.0.0.1:1080"
            spellCheck={false}
            className="h-8 font-mono text-xs"
          />
          <div className="grid gap-2 sm:grid-cols-2">
            <Input
              variant="muted"
              value={draft.username}
              onChange={(event) => edit({ username: event.target.value })}
              placeholder={tr('用户名（可选）')}
              autoComplete="off"
              spellCheck={false}
              className="h-8 text-xs"
            />
            <Input
              variant="muted"
              type="password"
              value={password}
              onChange={(event) => {
                setError(null)
                setTestResult(null)
                setPassword(event.target.value)
                if (event.target.value) setClearPassword(false)
              }}
              placeholder={
                clearPassword
                  ? tr('已清除')
                  : view?.hasPassword
                    ? tr('已保存（留空保持不变）')
                    : tr('密码（可选）')
              }
              autoComplete="new-password"
              className="h-8 text-xs"
            />
          </div>
          {view?.hasPassword && !clearPassword && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-6 px-2 text-xs"
              onClick={() => {
                setError(null)
                setTestResult(null)
                setPassword('')
                setClearPassword(true)
              }}
            >
              {tr('清除已保存的密码')}
            </Button>
          )}
          <Input
            variant="muted"
            value={draft.noProxy}
            onChange={(event) => edit({ noProxy: event.target.value })}
            placeholder={tr('不走代理的地址（可选），如 .corp.local, 10.0.0.5')}
            spellCheck={false}
            className="h-8 font-mono text-xs"
          />
          <p className="text-xs leading-5 text-muted-foreground">
            {tr('支持 http://、https://、socks5://；本机回环（localhost / 127.0.0.1 / ::1）始终直连；地址列表用逗号或换行分隔')}{' '}
            {tr('SOCKS5 仅支持无认证代理；需要用户名或密码时请使用 HTTP(S) 代理')}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-6 px-2 text-xs"
              disabled={!api || !canApply || testing || saving}
              onClick={() => void test()}
            >
              {testing ? <Loader2 className="size-3.5 animate-spin" /> : tr('测试连接')}
            </Button>
            {saving && <Loader2 className="size-3.5 animate-spin text-muted-foreground" />}
          </div>
          {testResult && (
            <p
              className={
                testResult.ok
                  ? 'text-[11px] leading-4 text-muted-foreground'
                  : 'break-words text-[11px] leading-4 text-destructive'
              }
            >
              {testResult.ok
                ? `${tr('代理连接正常')}${testResult.latencyMs !== undefined ? `（${testResult.latencyMs}ms）` : ''}`
                : testResult.message}
            </p>
          )}
        </div>
      )}

      {showError && (
        <p className="break-words px-3.5 pb-3 text-[11px] leading-4 text-destructive">{tr(showError)}</p>
      )}
    </>
  )
}
