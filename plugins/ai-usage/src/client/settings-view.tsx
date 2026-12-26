import * as React from 'react'
import {
  ChevronDown,
  Loader2,
  Pencil,
  Plus,
  Save,
  Server,
  Trash2
} from 'lucide-react'
import { Badge } from '@fizz/ui/badge'
import { Button } from '@fizz/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@fizz/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@fizz/ui/dropdown-menu'
import { Input } from '@fizz/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@fizz/ui/select'
import { SettingsGroup } from '@fizz/ui/settings-navigation'
import type { ClientContext, PluginSettingItem } from './use-usage'

const RELAY_MODES = [
  { value: 'auto', label: '自动识别' },
  { value: 'openai-billing', label: 'OpenAI Billing' },
  { value: 'one-api', label: 'One-API' },
  { value: 'new-api', label: 'New-API' }
] as const

type RelayMode = (typeof RELAY_MODES)[number]['value']

interface RelayDraft {
  id: string
  name: string
  baseUrl: string
  token: string
  tokenSet: boolean
  userId: string
  mode: RelayMode
}

const SECRET_KEYS = [
  'deepseekKey',
  'moonshotKey',
  'siliconflowKey',
  'openrouterKey',
  'openaiAdminKey',
  'anthropicAdminKey',
  'copilotToken'
] as const

const TEXT_KEYS = [
  'moonshotBaseUrl',
  'siliconflowBaseUrl',
  'openaiOrgId',
  'claudeCodeCredPath',
  'codexAuthPath',
  'copilotTokenPath',
  'geminiCredPath',
  'geminiProjectId'
] as const

type TextKey = (typeof TEXT_KEYS)[number]

interface FieldDef {
  id: TextKey
  label: string
  placeholder: string
}

interface ApiProviderDef {
  id: string
  name: string
  subtitle: string
  keyId: (typeof SECRET_KEYS)[number]
  fields: FieldDef[]
}

const API_PROVIDERS: ApiProviderDef[] = [
  {
    id: 'deepseek',
    name: 'DeepSeek',
    subtitle: '账户余额查询',
    keyId: 'deepseekKey',
    fields: []
  },
  {
    id: 'moonshot',
    name: 'Moonshot / Kimi',
    subtitle: '账户余额查询',
    keyId: 'moonshotKey',
    fields: [
      {
        id: 'moonshotBaseUrl',
        label: 'API 地址',
        placeholder: 'https://api.moonshot.cn'
      }
    ]
  },
  {
    id: 'siliconflow',
    name: 'SiliconFlow',
    subtitle: '账户余额查询',
    keyId: 'siliconflowKey',
    fields: [
      {
        id: 'siliconflowBaseUrl',
        label: 'API 地址',
        placeholder: 'https://api.siliconflow.cn'
      }
    ]
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    subtitle: '余额与用量查询',
    keyId: 'openrouterKey',
    fields: []
  },
  {
    id: 'openai-admin',
    name: 'OpenAI Admin',
    subtitle: '组织级本月 / 今日费用与 Token',
    keyId: 'openaiAdminKey',
    fields: [
      {
        id: 'openaiOrgId',
        label: 'Organization ID（可选）',
        placeholder: 'org-...'
      }
    ]
  },
  {
    id: 'anthropic-admin',
    name: 'Anthropic Admin',
    subtitle: '组织级本月 / 今日费用与 Token',
    keyId: 'anthropicAdminKey',
    fields: []
  }
]

interface CliAccountDef {
  id: string
  switchId: 'claudeCodeEnabled' | 'codexEnabled' | 'copilotEnabled' | 'geminiEnabled'
  name: string
  description: string
  secretId?: 'copilotToken'
  fields: FieldDef[]
}

const CLI_ACCOUNTS: CliAccountDef[] = [
  {
    id: 'claude-code',
    switchId: 'claudeCodeEnabled',
    name: 'Claude Code',
    description: '读取本机登录凭据查询 5 小时 / 每周额度',
    fields: [
      {
        id: 'claudeCodeCredPath',
        label: '凭据路径（可选）',
        placeholder: '~/.claude/.credentials.json'
      }
    ]
  },
  {
    id: 'codex',
    switchId: 'codexEnabled',
    name: 'Codex',
    description: '读取本机登录凭据查询 5 小时 / 每周额度',
    fields: [
      {
        id: 'codexAuthPath',
        label: '凭据路径（可选）',
        placeholder: '~/.codex/auth.json'
      }
    ]
  },
  {
    id: 'copilot',
    switchId: 'copilotEnabled',
    name: 'GitHub Copilot',
    description: '高级请求 / 聊天 / 补全额度',
    secretId: 'copilotToken',
    fields: [
      {
        id: 'copilotTokenPath',
        label: '凭据路径（可选）',
        placeholder: '~/.config/github-copilot/hosts.json'
      }
    ]
  },
  {
    id: 'gemini',
    switchId: 'geminiEnabled',
    name: 'Gemini CLI',
    description: 'Code Assist 配额查询（Google 登录账号）',
    fields: [
      {
        id: 'geminiCredPath',
        label: '凭据路径（可选）',
        placeholder: '~/.gemini/oauth_creds.json'
      },
      {
        id: 'geminiProjectId',
        label: 'Project ID（可选）',
        placeholder: '留空自动获取'
      }
    ]
  }
]

const REFRESH_OPTIONS = [
  { value: 30, label: '30 秒' },
  { value: 60, label: '1 分钟' },
  { value: 120, label: '2 分钟' },
  { value: 300, label: '5 分钟' },
  { value: 600, label: '10 分钟' },
  { value: 1800, label: '30 分钟' },
  { value: 3600, label: '60 分钟' }
]

type DialogState =
  | { type: 'api'; provider: ApiProviderDef; mode: 'add' | 'edit' }
  | { type: 'cli'; account: CliAccountDef; mode: 'add' | 'edit' }
  | { type: 'relay'; relayId: string | null }

function mapSettings(items: PluginSettingItem[]): Record<string, PluginSettingItem> {
  return Object.fromEntries(items.map((item) => [item.id, item]))
}

function stringValue(
  map: Record<string, PluginSettingItem>,
  id: string,
  fallback = ''
): string {
  const value = map[id]?.value
  return typeof value === 'string' ? value : fallback
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function Field({
  label,
  children,
  className = ''
}: {
  label: string
  children: React.ReactNode
  className?: string
}) {
  return (
    <div className={`block space-y-1.5 ${className}`}>
      <span className="block text-xs font-medium text-muted-foreground">{label}</span>
      {children}
    </div>
  )
}

function newRelayId(): string {
  return `relay-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
}

function relayPayload(relays: RelayDraft[]): {
  relayList: Array<Record<string, string>>
  relayTokens: Record<string, string>
} {
  return {
    relayList: relays.map((relay) => ({
      id: relay.id,
      name: relay.name.trim() || '中转站',
      baseUrl: relay.baseUrl.trim(),
      userId: relay.userId.trim(),
      mode: relay.mode
    })),
    relayTokens: Object.fromEntries(
      relays.flatMap((relay) => {
        const token = relay.token.trim()
        if (token) return [[relay.id, token]]
        if (relay.tokenSet) return [[relay.id, '']]
        return []
      })
    )
  }
}

function relayModeLabel(mode: RelayMode, t: (key: string) => string): string {
  return t(RELAY_MODES.find((item) => item.value === mode)?.label ?? '自动识别')
}

function ProviderDialog({
  ctx,
  dialog,
  map,
  relays,
  saving,
  onClose,
  onSave
}: {
  ctx: ClientContext
  dialog: DialogState
  map: Record<string, PluginSettingItem>
  relays: RelayDraft[]
  saving: boolean
  onClose: () => void
  onSave: (patch: Record<string, unknown>, message?: string) => Promise<boolean>
}) {
  const t = ctx.i18n.t
  const [submitting, setSubmitting] = React.useState(false)
  const busy = submitting || saving

  const existingRelay =
    dialog.type === 'relay' && dialog.relayId
      ? relays.find((relay) => relay.id === dialog.relayId)
      : undefined

  const [apiKey, setApiKey] = React.useState('')
  const [fields, setFields] = React.useState<Record<string, string>>(() => {
    const out: Record<string, string> = {}
    if (dialog.type === 'api') {
      for (const field of dialog.provider.fields) {
        out[field.id] = stringValue(map, field.id)
      }
    } else if (dialog.type === 'cli') {
      for (const field of dialog.account.fields) {
        out[field.id] = stringValue(map, field.id)
      }
    }
    return out
  })
  const [secretValue, setSecretValue] = React.useState('')
  const [clearSecret, setClearSecret] = React.useState(false)
  const [relay, setRelay] = React.useState<RelayDraft>(() => ({
    id: existingRelay?.id ?? newRelayId(),
    name: existingRelay?.name ?? '',
    baseUrl: existingRelay?.baseUrl ?? '',
    token: '',
    tokenSet: existingRelay?.tokenSet ?? false,
    userId: existingRelay?.userId ?? '',
    mode: existingRelay?.mode ?? 'auto'
  }))

  const title = (() => {
    if (dialog.type === 'api') {
      return `${t(dialog.mode === 'add' ? '添加' : '编辑')} ${dialog.provider.name}`
    }
    if (dialog.type === 'cli') {
      return `${t(dialog.mode === 'add' ? '添加' : '编辑')} ${dialog.account.name}`
    }
    return `${t(dialog.relayId ? '编辑' : '添加')} ${t('中转站')}`
  })()

  const description =
    dialog.type === 'api'
      ? t(dialog.provider.subtitle)
      : dialog.type === 'cli'
        ? t(dialog.account.description)
        : t('支持 One-API / New-API / OpenAI Billing 等中转站。')

  const submit = async () => {
    if (busy) return
    if (dialog.type === 'api') {
      const key = apiKey.trim()
      const hasKey = Boolean(map[dialog.provider.keyId]?.hasValue)
      if (!hasKey && !key) {
        ctx.notify.error(t('请输入 API Key'))
        return
      }
      const patch: Record<string, unknown> = {}
      if (key) patch[dialog.provider.keyId] = key
      for (const field of dialog.provider.fields) {
        patch[field.id] = (fields[field.id] ?? '').trim()
      }
      setSubmitting(true)
      try {
        if (await onSave(patch)) onClose()
      } finally {
        setSubmitting(false)
      }
      return
    }

    if (dialog.type === 'cli') {
      const patch: Record<string, unknown> = { [dialog.account.switchId]: true }
      for (const field of dialog.account.fields) {
        patch[field.id] = (fields[field.id] ?? '').trim()
      }
      if (dialog.account.secretId) {
        const value = secretValue.trim()
        if (value) patch[dialog.account.secretId] = value
        else if (clearSecret) patch[dialog.account.secretId] = null
      }
      setSubmitting(true)
      try {
        if (await onSave(patch)) onClose()
      } finally {
        setSubmitting(false)
      }
      return
    }

    const name = relay.name.trim() || '中转站'
    const baseUrl = relay.baseUrl.trim()
    const token = relay.token.trim()
    if (!baseUrl) {
      ctx.notify.error(t('中转站「{name}」缺少站点地址', { name }))
      return
    }
    if (!/^https?:\/\//i.test(baseUrl)) {
      ctx.notify.error(t('中转站「{name}」的站点地址需要以 http:// 或 https:// 开头', { name }))
      return
    }
    if (!relay.tokenSet && !token) {
      ctx.notify.error(t('中转站「{name}」缺少 Token', { name }))
      return
    }
    const nextRelays = dialog.relayId
      ? relays.map((item) =>
          item.id === relay.id ? { ...item, ...relay, name, baseUrl } : item
        )
      : [...relays, { ...relay, name, baseUrl }]
    const payload = relayPayload(nextRelays)
    setSubmitting(true)
    try {
      if (await onSave(payload)) onClose()
    } finally {
      setSubmitting(false)
    }
  }

  const hasApiKey = dialog.type === 'api' && Boolean(map[dialog.provider.keyId]?.hasValue)
  const hasCliSecret =
    dialog.type === 'cli' && Boolean(dialog.account.secretId && map[dialog.account.secretId]?.hasValue)

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose()
      }}
    >
      <DialogContent className="sm:max-w-md">
        <form
          onSubmit={(event) => {
            event.preventDefault()
            void submit()
          }}
          className="space-y-4"
        >
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>

          {dialog.type === 'api' && (
            <div className="grid gap-3">
              <Field label={t('API Key')}>
                <Input
                  variant="muted"
                  type="password"
                  autoComplete="new-password"
                  value={apiKey}
                  placeholder={
                    hasApiKey ? t('已配置，留空保持不变') : t('输入 API Key')
                  }
                  onChange={(event) => setApiKey(event.target.value)}
                />
              </Field>
              {dialog.provider.fields.map((field) => (
                <Field key={field.id} label={t(field.label)}>
                  <Input
                    variant="muted"
                    value={fields[field.id] ?? ''}
                    placeholder={field.placeholder}
                    onChange={(event) =>
                      setFields((current) => ({
                        ...current,
                        [field.id]: event.target.value
                      }))
                    }
                  />
                </Field>
              ))}
            </div>
          )}

          {dialog.type === 'cli' && (
            <div className="grid gap-3">
              {dialog.account.secretId && (
                <Field label={t('OAuth Token（可选）')}>
                  <div className="flex items-center gap-1.5">
                    <Input
                      variant="muted"
                      type="password"
                      autoComplete="new-password"
                      value={secretValue}
                      placeholder={
                        hasCliSecret && !clearSecret
                          ? t('已配置，留空保持不变')
                          : t('留空自动读取本机凭据')
                      }
                      onChange={(event) => {
                        setSecretValue(event.target.value)
                        setClearSecret(false)
                      }}
                    />
                    {hasCliSecret && !clearSecret && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="shrink-0 text-muted-foreground hover:text-destructive"
                        onClick={() => {
                          setSecretValue('')
                          setClearSecret(true)
                        }}
                      >
                        {t('清除')}
                      </Button>
                    )}
                  </div>
                </Field>
              )}
              {dialog.account.fields.map((field) => (
                <Field key={field.id} label={t(field.label)}>
                  <Input
                    variant="muted"
                    value={fields[field.id] ?? ''}
                    placeholder={field.placeholder}
                    onChange={(event) =>
                      setFields((current) => ({
                        ...current,
                        [field.id]: event.target.value
                      }))
                    }
                  />
                </Field>
              ))}
            </div>
          )}

          {dialog.type === 'relay' && (
            <div className="grid gap-3">
              <Field label={t('名称')}>
                <Input
                  variant="muted"
                  value={relay.name}
                  placeholder={t('中转站 A')}
                  onChange={(event) =>
                    setRelay((current) => ({ ...current, name: event.target.value }))
                  }
                />
              </Field>
              <Field label={t('站点地址')}>
                <Input
                  variant="muted"
                  value={relay.baseUrl}
                  placeholder="https://relay.example.com"
                  onChange={(event) =>
                    setRelay((current) => ({ ...current, baseUrl: event.target.value }))
                  }
                />
              </Field>
              <Field label={t('Token')}>
                <Input
                  variant="muted"
                  type="password"
                  autoComplete="new-password"
                  value={relay.token}
                  placeholder={
                    relay.tokenSet ? t('已配置，留空保持不变') : t('输入 Token')
                  }
                  onChange={(event) =>
                    setRelay((current) => ({ ...current, token: event.target.value }))
                  }
                />
              </Field>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label={t('用户 ID（可选）')}>
                  <Input
                    variant="muted"
                    value={relay.userId}
                    placeholder="1"
                    onChange={(event) =>
                      setRelay((current) => ({ ...current, userId: event.target.value }))
                    }
                  />
                </Field>
                <Field label={t('查询方式')}>
                  <Select
                    value={relay.mode}
                    onValueChange={(value) =>
                      setRelay((current) => ({ ...current, mode: value as RelayMode }))
                    }
                  >
                    <SelectTrigger variant="muted" className="h-9 w-full text-sm">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {RELAY_MODES.map((mode) => (
                        <SelectItem key={mode.value} value={mode.value}>
                          {t(mode.label)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
              </div>
            </div>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
              {t('取消')}
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Save className="size-3.5" />}
              {busy ? t('保存中…') : t('保存')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function SettingsView({ ctx }: { ctx: ClientContext }) {
  const t = ctx.i18n.t
  const bridge = ctx.pluginSettings
  const [items, setItems] = React.useState<PluginSettingItem[] | null>(null)
  const [loadError, setLoadError] = React.useState<string | null>(null)
  const [saving, setSaving] = React.useState(false)
  const [refreshSec, setRefreshSec] = React.useState(300)
  const [relays, setRelays] = React.useState<RelayDraft[]>([])
  const [dialog, setDialog] = React.useState<DialogState | null>(null)

  const map = React.useMemo(() => mapSettings(items ?? []), [items])

  const applyItems = React.useCallback((next: PluginSettingItem[]) => {
    const nextMap = mapSettings(next)
    setItems(next)
    const interval = nextMap.refreshInterval?.value
    setRefreshSec(typeof interval === 'number' && Number.isFinite(interval) ? interval : 300)

    let listValue = nextMap.relayList?.value
    if (typeof listValue === 'string') {
      try {
        listValue = JSON.parse(listValue)
      } catch {
        listValue = []
      }
    }
    const tokenValue = nextMap.relayTokens?.value
    const tokenKeys = new Set(
      tokenValue && typeof tokenValue === 'object' && !Array.isArray(tokenValue)
        ? Object.keys(tokenValue as Record<string, unknown>)
        : []
    )
    const drafts: RelayDraft[] = []
    if (Array.isArray(listValue)) {
      for (const entry of listValue) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue
        const rec = entry as Record<string, unknown>
        const id = typeof rec.id === 'string' ? rec.id : ''
        if (!id) continue
        drafts.push({
          id,
          name: typeof rec.name === 'string' ? rec.name : '',
          baseUrl: typeof rec.baseUrl === 'string' ? rec.baseUrl : '',
          token: '',
          tokenSet: tokenKeys.has(id),
          userId: typeof rec.userId === 'string' ? rec.userId : '',
          mode: RELAY_MODES.some((mode) => mode.value === rec.mode)
            ? (rec.mode as RelayMode)
            : 'auto'
        })
      }
    }
    setRelays(drafts)
  }, [])

  const load = React.useCallback(async () => {
    if (!bridge) {
      setLoadError(t('当前宿主不支持自定义设置界面'))
      return
    }
    setLoadError(null)
    try {
      applyItems(await bridge.load())
    } catch (error) {
      setLoadError(errorMessage(error))
    }
  }, [bridge, applyItems, t])

  React.useEffect(() => {
    void load()
  }, [load])

  const runSave = async (
    patch: Record<string, unknown>,
    message = t('设置已保存')
  ): Promise<boolean> => {
    if (!bridge || saving) return false
    setSaving(true)
    try {
      await bridge.save(patch)
      ctx.notify.success(message)
      await load()
      return true
    } catch (error) {
      ctx.notify.error(errorMessage(error))
      return false
    } finally {
      setSaving(false)
    }
  }

  const confirmDelete = async (title: string, description: string): Promise<boolean> => {
    if (!ctx.confirm) return true
    return await ctx.confirm({
      title,
      description,
      confirmLabel: t('删除'),
      destructive: true
    })
  }

  const deleteApiProvider = async (provider: ApiProviderDef) => {
    if (saving) return
    const ok = await confirmDelete(
      t('删除 {name}', { name: provider.name }),
      t('将清除该平台已保存的 API Key 与地址设置。')
    )
    if (!ok) return
    const patch: Record<string, unknown> = { [provider.keyId]: null }
    for (const field of provider.fields) patch[field.id] = ''
    await runSave(patch, t('已删除 {name}', { name: provider.name }))
  }

  const deleteCliAccount = async (account: CliAccountDef) => {
    if (saving) return
    const ok = await confirmDelete(
      t('删除 {name}', { name: account.name }),
      t('将停用该 CLI 账号并清除已保存的路径 / Token 设置。')
    )
    if (!ok) return
    const patch: Record<string, unknown> = { [account.switchId]: false }
    for (const field of account.fields) patch[field.id] = ''
    if (account.secretId) patch[account.secretId] = null
    await runSave(patch, t('已删除 {name}', { name: account.name }))
  }

  const deleteRelay = async (relay: RelayDraft) => {
    if (saving) return
    const name = relay.name.trim() || t('未命名中转站')
    const ok = await confirmDelete(
      t('删除 {name}', { name }),
      t('将删除该中转站配置及已保存的 Token。')
    )
    if (!ok) return
    const next = relays.filter((item) => item.id !== relay.id)
    await runSave(relayPayload(next), t('已删除 {name}', { name }))
  }

  const saveRefreshInterval = async (value: string) => {
    const seconds = Number(value)
    if (!Number.isFinite(seconds) || seconds === refreshSec) return
    setRefreshSec(seconds)
    await runSave({ refreshInterval: seconds })
  }

  if (!bridge) {
    return <p className="text-sm text-muted-foreground">{t('当前宿主不支持自定义设置界面')}</p>
  }
  if (loadError) {
    return (
      <div className="flex flex-col items-start gap-2 py-3">
        <p className="text-sm text-muted-foreground">{loadError}</p>
        <Button type="button" size="sm" variant="outline" onClick={() => void load()}>
          {t('重试')}
        </Button>
      </div>
    )
  }
  if (!items) {
    return (
      <div className="flex items-center gap-2 py-4 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" />
        {t('正在读取设置…')}
      </div>
    )
  }

  const configuredApi = API_PROVIDERS.filter((provider) =>
    Boolean(map[provider.keyId]?.hasValue)
  )
  const configuredCli = CLI_ACCOUNTS.filter(
    (account) => map[account.switchId]?.value !== false
  )
  const refreshOptions = REFRESH_OPTIONS.some((option) => option.value === refreshSec)
    ? REFRESH_OPTIONS
    : [...REFRESH_OPTIONS, { value: refreshSec, label: `${refreshSec} ${t('秒')}` }]

  const entries: Array<
    | { kind: 'api'; key: string; provider: ApiProviderDef }
    | { kind: 'relay'; key: string; relay: RelayDraft }
    | { kind: 'cli'; key: string; account: CliAccountDef }
  > = [
    ...configuredApi.map((provider) => ({
      kind: 'api' as const,
      key: `api:${provider.id}`,
      provider
    })),
    ...relays.map((relay) => ({
      kind: 'relay' as const,
      key: `relay:${relay.id}`,
      relay
    })),
    ...configuredCli.map((account) => ({
      kind: 'cli' as const,
      key: `cli:${account.id}`,
      account
    }))
  ]

  const apiSummary = (provider: ApiProviderDef): string => {
    const parts: string[] = []
    for (const field of provider.fields) {
      const value = stringValue(map, field.id)
      if (value) parts.push(value)
    }
    parts.push(t('API Key 已配置'))
    return parts.join(' · ')
  }

  const dialogKey =
    dialog === null
      ? 'closed'
      : dialog.type === 'relay'
        ? `relay:${dialog.relayId ?? 'new'}`
        : `${dialog.type}:${dialog.type === 'api' ? dialog.provider.id : dialog.account.id}`

  return (
    <div className="min-w-0 space-y-4">
      <SettingsGroup
        title={t('通用')}
        footer={t('保存后立即生效；刷新间隔过短可能触发上游限流。')}
      >
        <div className="flex items-center gap-3 px-3.5 py-3">
          <div className="min-w-0 flex-1">
            <div className="text-sm font-medium text-foreground">{t('刷新间隔')}</div>
            <div className="mt-0.5 text-xs text-muted-foreground">
              {t('状态栏数据缓存多久后重新查询')}
            </div>
          </div>
          <Select
            value={String(refreshSec)}
            disabled={saving}
            onValueChange={(value) => void saveRefreshInterval(value)}
          >
            <SelectTrigger variant="muted" className="h-8 w-32 shrink-0 text-sm">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {refreshOptions.map((option) => (
                <SelectItem key={option.value} value={String(option.value)}>
                  {t(option.label)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </SettingsGroup>

      <section className="space-y-2">
        <div className="flex items-start justify-between gap-3 px-1">
          <div className="space-y-0.5">
            <h3 className="text-xs font-medium text-muted-foreground">{t('配置组')}</h3>
            <p className="text-xs leading-4 text-muted-foreground">
              {t('添加要查询的 AI 账号、中转站或 CLI 订阅账号；修改后立即生效。')}
            </p>
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" size="sm" variant="outline" disabled={saving}>
                <Plus className="size-3.5" />
                {t('添加')}
                <ChevronDown className="size-3.5 opacity-60" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-60">
              <DropdownMenuLabel>{t('API 账号')}</DropdownMenuLabel>
              {API_PROVIDERS.map((provider) => {
                const added = Boolean(map[provider.keyId]?.hasValue)
                return (
                  <DropdownMenuItem
                    key={provider.id}
                    disabled={added}
                    onSelect={() => setDialog({ type: 'api', provider, mode: 'add' })}
                    className="gap-2"
                  >
                    <span className="min-w-0 flex-1 truncate">{provider.name}</span>
                    {added && (
                      <span className="text-[0.625rem] text-muted-foreground">{t('已添加')}</span>
                    )}
                  </DropdownMenuItem>
                )
              })}
              <DropdownMenuSeparator />
              <DropdownMenuLabel>{t('中转站')}</DropdownMenuLabel>
              <DropdownMenuItem
                onSelect={() => setDialog({ type: 'relay', relayId: null })}
                className="gap-2"
              >
                <span className="min-w-0 flex-1 truncate">{t('添加中转站')}</span>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuLabel>{t('CLI 订阅账号')}</DropdownMenuLabel>
              {CLI_ACCOUNTS.map((account) => {
                const added = map[account.switchId]?.value !== false
                return (
                  <DropdownMenuItem
                    key={account.id}
                    disabled={added}
                    onSelect={() => setDialog({ type: 'cli', account, mode: 'add' })}
                    className="gap-2"
                  >
                    <span className="min-w-0 flex-1 truncate">{account.name}</span>
                    {added && (
                      <span className="text-[0.625rem] text-muted-foreground">{t('已添加')}</span>
                    )}
                  </DropdownMenuItem>
                )
              })}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        <div className="overflow-hidden rounded-xl border border-border/60 bg-card">
          {entries.length === 0 ? (
            <div className="flex flex-col items-center gap-2 px-4 py-8 text-center">
              <Server className="size-5 text-muted-foreground" />
              <p className="text-sm text-muted-foreground">{t('还没有配置任何提供商')}</p>
              <p className="text-xs text-muted-foreground">
                {t('点击右上角「添加」选择要查询的提供商')}
              </p>
            </div>
          ) : (
            <div className="divide-y divide-border/60">
              {entries.map((entry) => {
                if (entry.kind === 'api') {
                  const provider = entry.provider
                  return (
                    <div key={entry.key} className="flex items-center gap-3 px-3.5 py-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate text-sm font-medium text-foreground">
                            {provider.name}
                          </span>
                          <Badge variant="secondary" className="h-5 px-1.5 text-[0.625rem]">
                            {t('API 账号')}
                          </Badge>
                        </div>
                        <p className="mt-0.5 truncate text-xs text-muted-foreground">
                          {apiSummary(provider)}
                        </p>
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="size-8 shrink-0 text-muted-foreground hover:text-foreground"
                        title={t('编辑')}
                        disabled={saving}
                        onClick={() =>
                          setDialog({ type: 'api', provider, mode: 'edit' })
                        }
                      >
                        <Pencil className="size-3.5" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="size-8 shrink-0 text-muted-foreground hover:text-destructive"
                        title={t('删除')}
                        disabled={saving}
                        onClick={() => void deleteApiProvider(provider)}
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    </div>
                  )
                }
                if (entry.kind === 'relay') {
                  const relay = entry.relay
                  return (
                    <div key={entry.key} className="flex items-center gap-3 px-3.5 py-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate text-sm font-medium text-foreground">
                            {relay.name.trim() || t('未命名中转站')}
                          </span>
                          <Badge variant="secondary" className="h-5 px-1.5 text-[0.625rem]">
                            {t('中转站')}
                          </Badge>
                        </div>
                        <p className="mt-0.5 truncate text-xs text-muted-foreground">
                          {relay.baseUrl} · {relayModeLabel(relay.mode, t)}
                        </p>
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="size-8 shrink-0 text-muted-foreground hover:text-foreground"
                        title={t('编辑')}
                        disabled={saving}
                        onClick={() => setDialog({ type: 'relay', relayId: relay.id })}
                      >
                        <Pencil className="size-3.5" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="size-8 shrink-0 text-muted-foreground hover:text-destructive"
                        title={t('删除')}
                        disabled={saving}
                        onClick={() => void deleteRelay(relay)}
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    </div>
                  )
                }
                const account = entry.account
                const pathValue = account.fields
                  .map((field) => stringValue(map, field.id))
                  .find(Boolean)
                return (
                  <div key={entry.key} className="flex items-center gap-3 px-3.5 py-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-sm font-medium text-foreground">
                          {account.name}
                        </span>
                        <Badge variant="secondary" className="h-5 px-1.5 text-[0.625rem]">
                          {t('CLI 订阅账号')}
                        </Badge>
                      </div>
                      <p className="mt-0.5 truncate text-xs text-muted-foreground">
                        {pathValue || t(account.description)}
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-8 shrink-0 text-muted-foreground hover:text-foreground"
                      title={t('编辑')}
                      disabled={saving}
                      onClick={() => setDialog({ type: 'cli', account, mode: 'edit' })}
                    >
                      <Pencil className="size-3.5" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-8 shrink-0 text-muted-foreground hover:text-destructive"
                      title={t('删除')}
                      disabled={saving}
                      onClick={() => void deleteCliAccount(account)}
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </section>

      {dialog && (
        <ProviderDialog
          key={dialogKey}
          ctx={ctx}
          dialog={dialog}
          map={map}
          relays={relays}
          saving={saving}
          onClose={() => setDialog(null)}
          onSave={runSave}
        />
      )}
    </div>
  )
}
