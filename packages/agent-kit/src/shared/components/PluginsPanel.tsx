/**
 * 插件管理面板（列表 / 启停 / 声明预览 / 刷新 / 目录入口）。
 *
 * 插件只有全局作用域：已安装目录（`~/.fizz/plugins`），启停存服务端
 * 全局一份。设置页通过 `features/settings/PluginsTab` 挂载它。
 *
 * 插件的生效时机**按能力分**（面板里有说明，别写混）：
 * - 工具 / 提示词 / 钩子挂在 turn context 上 → **下一轮对话**；
 *
 * 插件的**设置项**（`plugin.json` 的静态 `settings`）由卡片上的「配置」打开。值存在服务端
 * （密钥项加密，且只回 `hasValue`），保存后立刻生效（挂载缓存指纹里含设置值）。
 */
import { useCallback, useEffect, useId, useRef, useState, type InputHTMLAttributes } from 'react'
import { unzipSync } from 'fflate'
import {
  ArrowLeft,
  Braces,
  CheckCircle2,
  Circle,
  Clock,
  Copy,
  ExternalLink,
  FileArchive,
  FileText,
  FolderOpen,
  Gauge,
  GitBranch,
  Hash,
  KeyRound,
  List,
  ListChecks,
  Loader2,
  Mic,
  Package,
  Palette,
  Play,
  Plus,
  Puzzle,
  RotateCw,
  Search,
  SlidersHorizontal,
  Square,
  Tags,
  ToggleLeft,
  Trash2,
  Type,
  Upload,
  Volume2,
  X,
  XCircle
} from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@fizz/ui/badge'
import { Button } from '@fizz/ui/button'
import { SpinnerButton } from '@fizz/ui/spinner-button'
import { Input } from '@fizz/ui/input'
import { NumberField } from '@fizz/ui/number-field'
import { Textarea } from '@fizz/ui/textarea'
import { Switch } from '@fizz/ui/switch'
import {
  SettingsActionRow,
  SettingsGroup,
  SettingsRow,
  SettingsSwitchRow
} from '@fizz/ui/settings-navigation'
import {
  SettingsInlineSubpageHeader,
  SettingsPageHeaderPortal,
  useSettingsNavigation
} from '@fizz/agent-kit/features/settings/navigation'
import { LiquidGlassButton } from '@fizz/ui/liquid-glass'
import { SegmentedToggle } from '@fizz/agent-kit/shared/components/SegmentedToggle'
import { SettingsChoicePopover } from '@fizz/agent-kit/features/settings/ChoicePopover'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@fizz/ui/dropdown-menu'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@fizz/ui/dialog'
import { Checkbox } from '@fizz/ui/checkbox'
import { Slider } from '@fizz/ui/slider'
import { DateTimePicker } from '@fizz/ui/date-time-picker'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { ConfirmDeleteDialog } from '@fizz/agent-kit/shared/components/ConfirmDeleteDialog'
import { writeClipboard } from '@fizz/agent-kit/shared/lib/clipboard'
import { useLanguage, useT } from '@fizz/agent-kit/shared/lib/language'
import {
  localizePluginSettings,
  localizePluginText,
  type PluginMessages
} from '@fizz/agent-kit/shared/lib/plugin-i18n'
import { openFilesTab } from '@fizz/agent-kit/shared/lib/tool-tabs'
import { collectPluginUpdates, pluginUpdateVersion, type PluginCatalogUpdate } from '@fizz/agent-kit/shared/lib/plugin-update'
import { groupPluginsByTag, pluginTagsOf } from '@fizz/agent-kit/shared/lib/plugin-tags'
import { readPref, subscribePrefs, writePref } from '@fizz/agent-kit/shared/lib/prefs-sync'
import { refreshPluginSurfaces, usePluginSurfaces } from '@fizz/agent-kit/shared/lib/plugin-surfaces'
import {
  groupAutoPluginSettings,
  isSettingTakenOver,
  notifyPluginSettingsSaved,
  resolveSettingsReplacement
} from '@fizz/agent-kit/shared/lib/plugin-settings-replace'
import { invalidatePluginSettingsEntryMetaCache } from '@fizz/agent-kit/features/plugins/plugin-settings-opener'
import {
  refreshSpeechProviders,
  useSpeechProviders
} from '@fizz/agent-kit/shared/lib/speech-status'
import {
  refreshTtsProviders,
  useTtsProviders
} from '@fizz/agent-kit/shared/lib/tts-status'
import { openExternal } from '@fizz/agent-client/web-host'
import { ttsPlayback } from '@fizz/agent-client/tts'
import { stopAutoReadAloud } from '@fizz/agent-kit/features/chat/auto-read-aloud'
import { ttsPreviewPluginOptions } from '@fizz/agent-kit/shared/lib/tts-preview'
import type { SpeechProviderInfo } from '@fizz/plugin/speech'
import type { TtsProviderInfo } from '@fizz/plugin/tts'
import { PluginClearDataDialog } from '@fizz/agent-kit/features/plugins/PluginClearDataDialog'
import { PluginDiagnosticsPanel } from '@fizz/agent-kit/features/plugins/PluginDiagnosticsPanel'
import { PluginDataTransferSection } from '@fizz/agent-kit/features/plugins/PluginDataTransferSection'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { fileToBase64, type PluginRuntimeStatus, type PluginsResponse } from '@fizz/agent-client/api'
import { getAgentHostOrNull } from '@fizz/agent-client/host'
import type { PluginDataCategory } from '@fizz/plugin/plugin-data'
import type { BackgroundTaskLogLine, BackgroundTaskStatus } from '@fizz/agent'
import {
  PLUGIN_INSTALL_STEPS,
  cleanInstallLogText,
  resolveInstallStepStates,
  type InstallStepState
} from './plugin-install-steps'
import type {
  PluginCatalogItem,
  PluginDescriptor,
  PluginGitPreview,
  PluginSettingValue,
  PluginSettingView,
  PluginSettings
} from '@fizz/plugin'
import { ONLINE_PLUGIN_ORG_URL as PLUGIN_ORG_URL, onlinePluginRepoUrl, type PluginUpdateTarget } from '@fizz/agent-client/api-contract'

/** 插件列表按标签分组的本地偏好（设备形态相关，只存本地） */
const GROUP_BY_TAG_PREF = 'fizz.plugins.groupByTag'

/** 面板固定文案 */
const COPY = {
  intro: '插件',
  empty: '暂无插件'
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/** 与服务端安装接口一致的上限：先在客户端拦，避免把超大压缩包解进内存 / 白传一趟 */
const MAX_PLUGIN_PACKAGE_BYTES = 20 * 1024 * 1024
const MAX_PLUGIN_FILES = 400

/** 待二次确认弹窗里展示的插件卡片信息（插件库 / 本地目录 / 压缩包共用同一套字段） */
type InstallPreview = Pick<
  PluginCatalogItem,
  'name' | 'description' | 'version' | 'icon' | 'i18n'
> & { id?: string }

/** 与服务端 loader 的图标类型表一致：icon 是插件目录内相对路径时，前端预览也转 data URI */
const ICON_MIME_BY_EXT: Record<string, string> = {
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon'
}

/**
 * 从本地挑选的插件文件里读 `plugin.json`，生成与插件库一致的二次确认卡片信息。
 *
 * 服务端体检（完整 manifest 校验）仍要等确认后才做；这里只是尽量还原图标 / 名称 / 描述 / 版本，
 * 读不到或格式不对就退回文件名，不影响正常安装。
 */
async function parseManifestPreview(
  getBytes: (path: string) => Promise<Uint8Array | undefined> | Uint8Array | undefined,
  fallbackName: string
): Promise<InstallPreview> {
  const raw = await getBytes('plugin.json')
  if (!raw) return { name: fallbackName }
  let record: Record<string, unknown>
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(raw))
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { name: fallbackName }
    record = parsed as Record<string, unknown>
  } catch {
    return { name: fallbackName }
  }
  const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')
  const name = text(record.name) || fallbackName
  const id = text(record.id)
  const description = text(record.description)
  const version = text(record.version)
  const i18n =
    record.i18n && typeof record.i18n === 'object' && !Array.isArray(record.i18n)
      ? (record.i18n as PluginMessages)
      : undefined
  let icon: string | undefined
  const iconRaw = text(record.icon)
  if (iconRaw) {
    if (iconRaw.startsWith('data:image/')) {
      if (iconRaw.length <= 64_000) icon = iconRaw
    } else if (!iconRaw.startsWith('data:') && !/^[a-z][a-z0-9+.-]*:/i.test(iconRaw)) {
      const rel = iconRaw.replace(/\\/g, '/').replace(/^\.\//, '')
      if (
        rel &&
        !rel.startsWith('/') &&
        !rel.split('/').some((part) => !part || part === '.' || part === '..')
      ) {
        const mime = ICON_MIME_BY_EXT[`.${rel.split('.').pop()?.toLowerCase() ?? ''}`]
        const bytes = mime ? await getBytes(rel) : undefined
        if (mime && bytes && bytes.byteLength <= 48 * 1024) {
          const uri =
            mime === 'image/svg+xml'
              ? `data:image/svg+xml,${encodeURIComponent(new TextDecoder().decode(bytes))}`
              : `data:${mime};base64,${bytesToBase64(bytes)}`
          if (uri.length <= 64_000) icon = uri
        }
      }
    }
  }
  return {
    ...(id ? { id } : {}),
    name,
    ...(description ? { description } : {}),
    ...(version ? { version } : {}),
    ...(icon ? { icon } : {}),
    ...(i18n ? { i18n } : {})
  }
}

/** 待二次确认的安装来源：选择 / 填完后先落到这里，确认后才真正启动安装任务 */
type PendingInstall =
  | { kind: 'catalog'; item: PluginCatalogItem }
  | { kind: 'git'; url: string; preview: InstallPreview; revision: string; previewId: string }
  | {
      kind: 'directory'
      rootName: string
      entries: Array<{ file: File; path: string }>
      preview: InstallPreview
    }
  | { kind: 'zip'; archive: File; preview: InstallPreview }

/** 从目录选择的文件清单里筛出可安装文件（跳过隐藏文件与 node_modules） */
function prepareDirectoryEntries(
  picked: File[]
): { rootName: string; entries: Array<{ file: File; path: string }> } | null {
  const entries: Array<{ file: File; path: string }> = []
  let rootName = ''
  for (const file of picked) {
    const rel = (file.webkitRelativePath || file.name).replace(/\\/g, '/')
    const segments = rel.split('/')
    // 跳过隐藏文件 / node_modules：它们不是插件源码，传上去只会拖慢安装
    if (segments.some((part) => !part || part.startsWith('.') || part === 'node_modules')) continue
    // 有 webkitRelativePath 时去掉最外层目录名；单选文件（无相对路径）用文件名
    const path = file.webkitRelativePath ? segments.slice(1).join('/') : file.name
    if (!path) continue
    if (!rootName && file.webkitRelativePath) rootName = segments[0] ?? ''
    entries.push({ file, path })
  }
  if (!entries.length) return null
  return { rootName, entries }
}

/** Uint8Array → base64（分块，避免大数组展开参数爆栈） */
function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

const COLOR_RE = /^#[0-9a-fA-F]{6}$/

/** 设置项当前生效的值（已保存值 > 声明的 default > undefined） */
function effectiveSettingValue(item: PluginSettingView): PluginSettingValue | undefined {
  if (item.value !== undefined && item.value !== null) return item.value
  if (item.default !== undefined) return item.default
  return undefined
}

function settingBoolean(item: PluginSettingView): boolean {
  return Boolean(effectiveSettingValue(item) ?? false)
}

function settingNumber(item: PluginSettingView): number | undefined {
  const value = effectiveSettingValue(item)
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Number(value)
  return undefined
}

function settingString(item: PluginSettingView): string {
  const value = effectiveSettingValue(item)
  if (value === undefined || value === null) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return JSON.stringify(value, null, 2)
}

function settingJson(item: PluginSettingView): string {
  const value = effectiveSettingValue(item)
  if (value === undefined || value === null) return ''
  return JSON.stringify(value, null, 2)
}

function settingStringArray(item: PluginSettingView): string[] {
  const value = effectiveSettingValue(item)
  if (!Array.isArray(value)) return []
  return value.filter((entry): entry is string => typeof entry === 'string')
}

function settingRecord(item: PluginSettingView): Record<string, string> {
  const value = effectiveSettingValue(item)
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const out: Record<string, string> = {}
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (typeof entry === 'string') out[key] = entry
  }
  return out
}

function initialSettingDraft(item: PluginSettingView): string {
  if (item.secret) return ''
  if (item.type === 'boolean' || item.type === 'select' || item.type === 'action') return ''
  if (item.type === 'number' || item.type === 'range') {
    const value = settingNumber(item)
    return value === undefined ? '' : String(value)
  }
  if (item.type === 'json') return settingJson(item)
  if (item.type === 'multiselect' || item.type === 'keyvalue' || item.type === 'path' || item.type === 'datetime') {
    return item.type === 'path' || item.type === 'datetime' ? settingString(item) : ''
  }
  return settingString(item)
}

function truthySettingValue(value: PluginSettingValue | undefined): boolean {
  if (value === undefined || value === null) return false
  if (typeof value === 'boolean') return value
  if (typeof value === 'number') return value !== 0
  if (typeof value === 'string') return value.length > 0
  if (Array.isArray(value)) return value.length > 0
  return Object.keys(value).length > 0
}

function sameSettingValue(a: PluginSettingValue | undefined, b: PluginSettingValue): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b)
}

/** 是否满足联动显示规则（dependsOn）：依赖项本身也必须可见（自定义设置的 Field 复用同一判断） */
export function isPluginSettingVisible(
  item: PluginSettingView,
  settings: PluginSettingView[],
  seen: Set<string> = new Set()
): boolean {
  const rule = item.dependsOn
  if (!rule) return true
  if (seen.has(item.id)) return false
  seen.add(item.id)
  const dependency = settings.find((entry) => entry.id === rule.id)
  if (!dependency || !isPluginSettingVisible(dependency, settings, seen)) return false
  const value = effectiveSettingValue(dependency)
  return rule.equals === undefined ? truthySettingValue(value) : sameSettingValue(value, rule.equals)
}

/**
 * 插件设置项的表单**本体**（全局设置用配置弹窗，项目设置用原地配置页）。
 *
 * 交互取舍：
 * - 开关 / 下拉 / 多选 / 滑块松手 / 动作按钮**即时保存**（一次交互就是一个值）；
 * - 文本 / 数字 / 颜色 / 路径 / 日期 / JSON / 键值对走**失焦保存**（边打字边发请求太吵），
 *   `Enter` 也当失焦；
 * - 密钥项：输入框**从空开始**（明文不在浏览器手里），留空 = 不改，已设置时给一个「清除」；
 * - 保存失败**回滚草稿**并 toast 原话 —— 免得界面上显示的值和盘上的不一致；
 * - 支持的类型：boolean / string / number / select / multiselect / range / color / path /
 *   datetime / json / keyvalue / action（调插件 RPC），以及 `dependsOn` 联动显隐。
 *
 * ## 与系统设置一致
 *
 * 插件每个配置项都是设置卡片中的一行：左侧标题 / 说明，右侧控件；长文本、JSON、多选和键值表
 * 在卡片内纵向展开。桌面、Web 与手机端共用当前组件与设计 token。
 */
export function PluginSettingsForm({
  settings,
  onSave,
  pluginId,
  api,
  filter
}: {
  settings: PluginSettingView[]
  onSave: (patch: Record<string, PluginSettingValue | null>) => Promise<void>
  /** `action` 类型设置项调用插件 RPC 时用 */
  pluginId?: string
  api?: AgentApp['api']
  /** 只渲染命中的项；联动显隐仍按完整 `settings` 解析，跨分组依赖不会失效。 */
  filter?: (item: PluginSettingView) => boolean
}) {
  return (
    <div className="min-w-0">
      {settings
        .filter((item) => isPluginSettingVisible(item, settings) && (!filter || filter(item)))
        .map((item) => (
          <PluginSettingRow
            key={item.id}
            item={item}
            onSave={onSave}
            pluginId={pluginId}
            api={api}
          />
        ))}
    </div>
  )
}

/** 按设置项类型给一个统一的行内小图标，避免插件没声明图标时名称旁空一块 */
function settingTypeIcon(item: PluginSettingView) {
  const cls = 'size-3.5'
  switch (item.type) {
    case 'boolean': return <ToggleLeft className={cls} />
    case 'select': return <List className={cls} />
    case 'multiselect': return <ListChecks className={cls} />
    case 'number': return <Hash className={cls} />
    case 'range': return <Gauge className={cls} />
    case 'action': return <Play className={cls} />
    case 'color': return <Palette className={cls} />
    case 'path': return <FolderOpen className={cls} />
    case 'datetime': return <Clock className={cls} />
    case 'json': return <Braces className={cls} />
    case 'keyvalue': return <List className={cls} />
    default:
      if (item.secret) return <KeyRound className={cls} />
      return item.multiline ? <FileText className={cls} /> : <Type className={cls} />
  }
}

function PluginSettingRow({
  item,
  onSave,
  pluginId,
  api
}: {
  item: PluginSettingView
  onSave: (patch: Record<string, PluginSettingValue | null>) => Promise<void>
  pluginId?: string
  api?: AgentApp['api']
}) {
  const tr = useT()
  const typeIcon = settingTypeIcon(item)
  const [busy, setBusy] = useState(false)
  const [actionBusy, setActionBusy] = useState(false)
  const [numberReset, setNumberReset] = useState(0)
  /** 文本 / 数字 / JSON / 颜色 / 路径的草稿；密钥项恒从空开始（见表单说明） */
  const [draft, setDraft] = useState(() => initialSettingDraft(item))
  const [kvRows, setKvRows] = useState<Array<{ key: string; value: string }>>(() =>
    Object.entries(settingRecord(item)).map(([key, value]) => ({ key, value }))
  )

  /** 返回是否保存成功（密钥项成功后要把草稿清空） */
  const push = async (
    patch: Record<string, PluginSettingValue | null>,
    revert?: () => void
  ): Promise<boolean> => {
    setBusy(true)
    try {
      await onSave(patch)
      return true
    } catch (err) {
      revert?.()
      toast.error(tr('{name}：{error}', { name: item.title, error: messageOf(err) }))
      return false
    } finally {
      setBusy(false)
    }
  }

  const label = (
    <div className="min-w-0">
      <div className="flex items-center gap-1.5 text-sm leading-5 break-words text-foreground">
        <span aria-hidden className="shrink-0 text-muted-foreground">{typeIcon}</span>
        <span className="min-w-0">{item.title}</span>
      </div>
      {/*
        `break-words` 是这里**必须有**的一行：插件的说明里常带长 URL / 长键名（如 OSS 的
        `https://s3.oss-cn-hangzhou.aliyuncs.com`），它们是「不可断行」的 token。标签盒虽然
        `min-w-0` 能缩，但文字本身缩不下去，就会溢出盒子，再被最近的可滚动祖先接住 ——
        表现就是配置弹窗里冒出一条横向滚动条（用户实测反馈过）。
      */}
      {item.description && (
        <div className="text-xs leading-4 break-words text-muted-foreground">
          {item.description}
        </div>
      )}
    </div>
  )

  if (item.type === 'boolean') {
    return (
      <SettingsSwitchRow
        id={`plugin-setting-${pluginId ?? 'plugin'}-${item.id}`}
        icon={typeIcon}
        title={item.title}
        description={item.description}
        checked={settingBoolean(item)}
        disabled={busy}
        onCheckedChange={(next) => void push({ [item.id]: next })}
      />
    )
  }

  if (item.type === 'select') {
    const current = settingString(item)
    const options = item.options ?? []
    return (
      <SettingsChoicePopover
        icon={typeIcon}
        title={item.title}
        description={item.description}
        value={current}
        valueLabel={options.find(option => option.value === current)?.label ?? (current || tr('未设置'))}
        options={options}
        disabled={busy}
        onSelect={(next) => void push({ [item.id]: next })}
      />
    )
  }

  if (item.type === 'multiselect') {
    const selected = settingStringArray(item)
    const toggle = (value: string, checked: boolean): void => {
      const next = checked
        ? [...selected.filter((entry) => entry !== value), value]
        : selected.filter((entry) => entry !== value)
      void push({ [item.id]: next.length ? next : null })
    }
    return (
      <div className="space-y-3 px-3.5 py-3">
        {label}
        <div
          role="group"
          aria-label={item.title}
          className="flex flex-wrap gap-x-3 gap-y-1.5 rounded-md bg-muted px-2.5 py-1.5"
        >
          {(item.options ?? []).map((option) => (
            <label key={option.value} className="flex min-h-8 items-center gap-2 rounded-md px-1.5 text-sm text-foreground">
              <Checkbox
                checked={selected.includes(option.value)}
                disabled={busy}
                onCheckedChange={(checked) => toggle(option.value, checked === true)}
              />
              {option.label}
            </label>
          ))}
        </div>
      </div>
    )
  }

  if (item.type === 'number') {
    const committed = settingNumber(item) ?? null
    const commitNumber = (next: number | null): void => {
      if (next === null) {
        if (committed === null) return
        void push({ [item.id]: null }, () => setNumberReset(value => value + 1))
        return
      }
      if (item.integer && !Number.isInteger(next)) {
        toast.error(tr('{name}：要填一个整数', { name: item.title }))
        setNumberReset(value => value + 1)
        return
      }
      if ((item.min !== undefined && next < item.min) || (item.max !== undefined && next > item.max)) {
        toast.error(tr('{name}：取值范围 {min}–{max}', {
          name: item.title, min: item.min ?? '-∞', max: item.max ?? '+∞'
        }))
        setNumberReset(value => value + 1)
        return
      }
      if (next === committed) return
      void push({ [item.id]: next }, () => setNumberReset(value => value + 1))
    }
    return (
      <SettingsRow
        icon={typeIcon}
        title={item.title}
        description={item.description}
        trailing={(
          <NumberField
            key={numberReset}
            variant="muted"
            value={committed}
            min={item.min}
            max={item.max}
            integer={false}
            clamp={false}
            commitWhileTyping={false}
            step={item.step ?? (item.integer ? 1 : 'any')}
            disabled={busy}
            aria-label={item.title}
            invalidHint={tr('{name}：取值范围 {min}–{max}', {
              name: item.title, min: item.min ?? '-∞', max: item.max ?? '+∞'
            })}
            className="w-28 shrink-0 text-sm"
            onValueChange={commitNumber}
          />
        )}
      />
    )
  }

  if (item.type === 'range') {
    const min = item.min ?? 0
    const max = item.max ?? 100
    const committed = Math.min(Math.max(settingNumber(item) ?? min, min), max)
    const step = item.step ?? (item.integer ? 1 : 1)
    const draftNumber = Number(draft)
    const display = Number.isFinite(draftNumber)
      ? Math.min(Math.max(draftNumber, min), max)
      : committed
    return (
      <SettingsRow
        icon={typeIcon}
        title={item.title}
        description={item.description}
        trailing={(
          <div className="flex w-32 shrink-0 items-center gap-2">
            <Slider
              className="flex-1"
              min={min}
              max={max}
              step={step}
              value={[display]}
              disabled={busy}
              thumbProps={{ 'aria-label': item.title }}
              onValueChange={(next) => {
                if (typeof next[0] === 'number') setDraft(String(next[0]))
              }}
              onValueCommitted={(next) => {
                const value = next[0]
                if (typeof value !== 'number') return
                if (value === committed) {
                  setDraft(String(committed))
                  return
                }
                void push({ [item.id]: value }, () => setDraft(String(committed)))
              }}
            />
            <span className="w-8 shrink-0 text-right text-sm tabular-nums text-muted-foreground">{display}</span>
          </div>
        )}
      />
    )
  }

  if (item.type === 'action') {
    const run = async (): Promise<void> => {
      if (!api || !pluginId) {
        toast.error(tr('未连接服务端'))
        return
      }
      setActionBusy(true)
      try {
        const result = await api.pluginRpc({
          pluginId,
          method: item.action ?? ''
        })
        if (!result.ok) throw new Error(result.error || tr('操作失败'))
        const data = result.data
        toast.success(typeof data === 'string' && data.trim() ? data.trim() : tr('操作成功'))
      } catch (err) {
        toast.error(messageOf(err))
      } finally {
        setActionBusy(false)
      }
    }
    return (
      <SettingsRow
        icon={typeIcon}
        title={item.title}
        description={item.description}
        trailing={(
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 shrink-0 gap-1 px-3 text-xs"
            disabled={busy || actionBusy || !api || !pluginId}
            onClick={() => void run()}
          >
            {actionBusy ? <Loader2 className="size-3 animate-spin" /> : <Play className="size-3" />}
            {item.actionLabel ?? item.title}
          </Button>
        )}
      />
    )
  }

  if (item.type === 'color') {
    const committed = settingString(item)
    const swatch = COLOR_RE.test(draft) ? draft : COLOR_RE.test(committed) ? committed : '#000000'
    const commitColor = (): void => {
      const trimmed = draft.trim()
      if (trimmed === committed) return
      if (!trimmed) {
        if (!committed) return
        void push({ [item.id]: null }, () => setDraft(committed))
        return
      }
      if (!COLOR_RE.test(trimmed)) {
        toast.error(tr('{name}：要填 #rrggbb 格式的颜色', { name: item.title }))
        setDraft(committed)
        return
      }
      void push({ [item.id]: trimmed.toLowerCase() }, () => setDraft(committed))
    }
    return (
      <SettingsRow
        icon={typeIcon}
        title={item.title}
        description={item.description}
        trailing={(
          <div className="flex shrink-0 items-center gap-1">
            <input
              type="color"
              aria-label={item.title}
              value={swatch}
              disabled={busy}
              onChange={(e) => {
                const next = e.target.value
                setDraft(next)
                if (next === committed) return
                void push({ [item.id]: next }, () => setDraft(committed))
              }}
              className="h-8 w-10 shrink-0 cursor-pointer rounded-md border border-input bg-transparent p-1"
            />
            <Input
              variant="muted"
              value={draft}
              disabled={busy}
              aria-label={item.title}
              autoComplete="off"
              placeholder={item.placeholder ?? '#000000'}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={commitColor}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur()
              }}
              className="h-8 w-28 font-mono text-sm"
            />
          </div>
        )}
      />
    )
  }

  if (item.type === 'path') {
    const committed = settingString(item)
    const host = getAgentHostOrNull()
    const canPickDirectory =
      item.pathKind === 'directory' && typeof host?.pickLocalDirectory === 'function'
    const pickDirectory = async (): Promise<void> => {
      try {
        const picked = await host!.pickLocalDirectory!()
        if (!picked) return
        setDraft(picked)
        if (picked === committed) return
        void push({ [item.id]: picked }, () => setDraft(committed))
      } catch (err) {
        toast.error(messageOf(err))
      }
    }
    return (
      <SettingsRow
        icon={typeIcon}
        title={item.title}
        description={item.description}
        trailing={(
          <div className="flex w-40 shrink-0 items-center gap-1">
            <Input
              variant="muted"
              value={draft}
              disabled={busy}
              aria-label={item.title}
              autoComplete="off"
              placeholder={item.placeholder ?? ''}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={() => {
                if (draft === committed) return
                void push({ [item.id]: draft.trim() ? draft : null }, () => setDraft(committed))
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur()
              }}
              className="h-8 w-full min-w-0 text-sm"
            />
            {canPickDirectory && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 shrink-0 px-2"
                disabled={busy}
                title={tr('选择目录')}
                aria-label={tr('选择目录')}
                onClick={() => void pickDirectory()}
              >
                <FolderOpen className="size-3.5" />
              </Button>
            )}
          </div>
        )}
      />
    )
  }

  if (item.type === 'datetime') {
    const raw = settingString(item)
    const parsed = raw ? new Date(raw) : undefined
    const value = parsed && !Number.isNaN(parsed.getTime()) ? parsed : undefined
    return (
      <SettingsRow
        icon={typeIcon}
        title={item.title}
        description={item.description}
        trailing={(
          <DateTimePicker
            value={value}
            disabled={busy}
            placeholder={item.placeholder ?? tr('选择日期与时间')}
            className="h-8 w-40 justify-start px-3 text-sm"
            onChange={(next) => {
              const nextIso = next ? next.toISOString() : null
              if ((nextIso ?? '') === raw) return
              void push({ [item.id]: nextIso })
            }}
          />
        )}
      />
    )
  }

  if (item.type === 'json') {
    const committed = settingJson(item)
    const commitJson = (): void => {
      const trimmed = draft.trim()
      if (trimmed === committed.trim()) return
      if (!trimmed) {
        if (!committed) return
        void push({ [item.id]: null }, () => setDraft(committed))
        return
      }
      try {
        const parsed = JSON.parse(trimmed) as unknown
        if (parsed === null) {
          toast.error(tr('{name}：JSON 不能是 null（清空请删掉全部内容）', { name: item.title }))
          setDraft(committed)
          return
        }
        void push({ [item.id]: parsed as PluginSettingValue }, () => setDraft(committed))
      } catch {
        toast.error(tr('{name}：不是合法的 JSON', { name: item.title }))
        setDraft(committed)
      }
    }
    return (
      <div className="space-y-3 px-3.5 py-3">
        {label}
        <Textarea
          variant="muted"
          value={draft}
          disabled={busy}
          aria-label={item.title}
          placeholder={item.placeholder ?? '{ }'}
          spellCheck={false}
          autoComplete="off"
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commitJson}
          // 固定高度 + 内部滚动：长 JSON 不把设置卡整页撑开；resize-y 允许手动拉高
          style={{ fieldSizing: 'fixed' }}
          className="h-32 min-h-24 w-full resize-y overflow-y-auto font-mono text-sm"
        />
      </div>
    )
  }

  if (item.type === 'keyvalue') {
    const saveRows = (nextRows: Array<{ key: string; value: string }>): void => {
      const previous = kvRows
      setKvRows(nextRows)
      const nextValue: Record<string, string> = {}
      for (const row of nextRows) {
        const key = row.key.trim()
        if (key) nextValue[key] = row.value
      }
      const committed = settingRecord(item)
      if (JSON.stringify(nextValue) === JSON.stringify(committed)) return
      const hasAny = Object.keys(nextValue).length > 0
      void push({ [item.id]: hasAny ? nextValue : null }, () => setKvRows(previous))
    }
    return (
      <div className="space-y-3 px-3.5 py-3">
        {label}
        {item.secret && (
          <p className="text-xs leading-4 text-muted-foreground">{tr('已有项留空保持原值。')}</p>
        )}
        <div className="space-y-2">
          {kvRows.map((row, index) => (
            <div key={index} className="flex items-center gap-1">
              <Input
                variant="muted"
                value={row.key}
                disabled={busy}
                aria-label={`${item.title} ${tr('键')}`}
                placeholder={item.placeholder || tr('键')}
                autoComplete="off"
                onChange={(e) => {
                  const next = kvRows.map((entry, i) =>
                    i === index ? { ...entry, key: e.target.value } : entry
                  )
                  setKvRows(next)
                }}
                onBlur={() => saveRows(kvRows)}
                className="h-8 w-32 shrink-0 text-sm"
              />
              <Input
                variant="muted"
                value={row.value}
                disabled={busy}
                type={item.secret ? 'password' : undefined}
                aria-label={`${item.title} ${tr('值')}`}
                placeholder={item.secret ? tr('值（留空保持原值）') : tr('值')}
                autoComplete={item.secret ? 'new-password' : 'off'}
                onChange={(e) => {
                  const next = kvRows.map((entry, i) =>
                    i === index ? { ...entry, value: e.target.value } : entry
                  )
                  setKvRows(next)
                }}
                onBlur={() => saveRows(kvRows)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur()
                }}
                className="h-8 min-w-0 flex-1 text-sm"
              />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-8 w-8 shrink-0 p-0"
                disabled={busy}
                title={tr('删除这一项')}
                aria-label={tr('删除这一项')}
                onClick={() => saveRows(kvRows.filter((_, i) => i !== index))}
              >
                <X className="size-3.5" />
              </Button>
            </div>
          ))}
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 shrink-0 gap-1 px-3 text-xs"
            disabled={busy}
            onClick={() => setKvRows([...kvRows, { key: '', value: '' }])}
          >
            <Plus className="size-3" />
            {tr('添加条目')}
          </Button>
        </div>
      </div>
    )
  }

  /** 失焦提交：没改就不发请求；密钥留空代表不改。 */
  const commit = (): void => {
    const committed = settingString(item)
    if (item.secret) {
      if (draft === '') return // 留空 = 不改（明文不在手里，没法回传）
      void push({ [item.id]: draft }, () => setDraft('')).then((ok) => {
        if (ok) setDraft('')
      })
      return
    }
    if (draft === committed) return
    void push({ [item.id]: draft }, () => setDraft(committed))
  }

  if (item.multiline) {
    return (
      <div className="space-y-3 px-3.5 py-3">
        {label}
        {/* 固定高度 + 内部滚动：长提示词 / 工具描述不把设置卡整页撑开；resize-y 允许手动拉高 */}
        <Textarea
          variant="muted"
          value={draft}
          disabled={busy}
          aria-label={item.title}
          placeholder={item.placeholder ?? ''}
          autoComplete="off"
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          style={{ fieldSizing: 'fixed' }}
          className="h-32 min-h-24 w-full resize-y overflow-y-auto text-sm"
        />
      </div>
    )
  }

  return (
    <SettingsRow
      icon={typeIcon}
      title={item.title}
      description={item.description}
      trailing={(
        <div className="flex w-36 shrink-0 items-center gap-1">
          <Input
            variant="muted"
            type={item.secret ? 'password' : 'text'}
            value={draft}
            disabled={busy}
            aria-label={item.title}
            autoComplete={item.secret ? 'new-password' : 'off'}
            data-lpignore="true"
            data-1p-ignore="true"
            placeholder={
              item.secret
                ? item.hasValue
                  ? tr('已设置（留空不改）')
                  : tr('未设置')
                : (item.placeholder ?? '')
            }
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur()
            }}
            className="h-8 w-full min-w-0 text-sm"
          />
          {item.secret && item.hasValue && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-8 shrink-0 px-2 text-xs"
              disabled={busy}
              title={tr('清掉已保存的值')}
              aria-label={tr('清掉已保存的值')}
              onClick={() => void push({ [item.id]: null }, () => setDraft(''))}
            >
              {tr('清除')}
            </Button>
          )}
        </div>
      )}
    />
  )
}

/**
 * 插件配置里的「语音识别服务」状态条：这个插件通过 `ctx.speech.register()` 注册了识别服务时，
 * 在设置表单上方显示服务名 / 是否已配置 /「测试连接」。
 *
 * 为什么放这儿：识别服务的凭据、引擎、热词等都在同一张设置表单里，填完保存就能就地测连接，
 * 不必再跳去「设置 → 语音」（那一页只负责选用哪个服务）。
 */
function SpeechProviderTest({ api, pluginId }: { api: AgentApp['api']; pluginId: string }) {
  const tr = useT()
  const result = useSpeechProviders()
  const providers = (result?.providers ?? []).filter((provider) => provider.pluginId === pluginId)
  const [testingId, setTestingId] = useState<string | null>(null)
  if (providers.length === 0) return null

  const test = async (provider: SpeechProviderInfo): Promise<void> => {
    if (!api) return
    setTestingId(provider.id)
    try {
      const res = await api.speechTestProvider(provider.id)
      toast.success(res.message || tr('连接成功'))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setTestingId(null)
    }
  }

  return (
    <SettingsGroup title={tr('语音服务')} footer={tr('配置保存后可以在这里测试连接。')}>
      {providers.map((provider) => (
        <SettingsRow
          key={provider.id}
          icon={<Mic className="size-3.5" />}
          title={
            <span className="flex flex-wrap items-center gap-1.5">
              <span className="truncate">{provider.name}</span>
              <span
                className={cn(
                  'shrink-0 rounded-sm px-1 text-[10px]',
                  provider.configured
                    ? 'bg-muted text-muted-foreground'
                    : 'bg-destructive/10 text-destructive'
                )}
              >
                {provider.configured ? tr('已配置') : tr('未配置')}
              </span>
            </span>
          }
          description={
            !provider.configured && provider.missingReason
              ? tr(provider.missingReason)
              : tr('测试当前语音识别服务的连接')
          }
          trailing={
            <Button
              variant="outline"
              size="sm"
              disabled={!provider.configured || testingId !== null}
              onClick={() => void test(provider)}
            >
              {testingId === provider.id ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Play className="size-3.5" />
              )}
              {tr('测试连接')}
            </Button>
          }
        />
      ))}
    </SettingsGroup>
  )
}

function TtsProviderTest({ api, pluginId }: { api: AgentApp['api']; pluginId: string }) {
  const tr = useT()
  const result = useTtsProviders()
  const providers = (result?.providers ?? []).filter((provider) => provider.pluginId === pluginId)
  const [testingId, setTestingId] = useState<string | null>(null)
  const [previewingId, setPreviewingId] = useState<string | null>(null)
  const previewRef = useRef<AbortController | null>(null)

  useEffect(() => () => {
    previewRef.current?.abort()
    previewRef.current = null
  }, [pluginId])

  if (providers.length === 0) return null

  const test = async (provider: TtsProviderInfo): Promise<void> => {
    if (!api) return
    setTestingId(provider.id)
    try {
      const res = await api.ttsTestProvider(provider.id)
      toast.success(res.message || tr('连接成功'))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setTestingId(null)
    }
  }

  const togglePreview = async (provider: TtsProviderInfo): Promise<void> => {
    if (previewRef.current && previewingId === provider.id) {
      previewRef.current.abort()
      previewRef.current = null
      setPreviewingId(null)
      return
    }
    if (!api || !provider.configured) return
    previewRef.current?.abort()
    const controller = new AbortController()
    previewRef.current = controller
    stopAutoReadAloud()
    setPreviewingId(provider.id)
    try {
      await ttsPlayback.speak({
        text: tr('你好，这是语音合成试听。'),
        providerId: provider.id,
        providers: result?.providers ?? [],
        pluginOptions: ttsPreviewPluginOptions(provider.settings),
        signal: controller.signal,
        synthesize: (input, signal) => api.ttsSynthesize(input, signal)
      })
    } catch (error) {
      if (!controller.signal.aborted && !(error instanceof Error && error.name === 'AbortError')) {
        toast.error(error instanceof Error ? error.message : String(error))
      }
    } finally {
      if (previewRef.current === controller) {
        previewRef.current = null
        setPreviewingId(null)
      }
    }
  }

  return (
    <SettingsGroup
      title={tr('语音合成服务')}
      footer={tr('配置保存后可以在这里测试连接；试听按当前音色、语速等参数实际播放效果。')}
    >
      {providers.map((provider) => {
        const isPreviewing = previewingId === provider.id
        const missingReason = !provider.configured && provider.missingReason ? tr(provider.missingReason) : undefined
        return (
          <SettingsRow
            key={provider.id}
            icon={<Volume2 className="size-3.5" />}
            title={
              <span className="flex flex-wrap items-center gap-1.5">
                <span className="truncate">{provider.name}</span>
                <span
                  className={cn(
                    'shrink-0 rounded-sm px-1 text-[10px]',
                    provider.configured
                      ? 'bg-muted text-muted-foreground'
                      : 'bg-destructive/10 text-destructive'
                  )}
                >
                  {provider.configured ? tr('已配置') : tr('未配置')}
                </span>
              </span>
            }
            // 说明固定，试听进度只改按钮图标/文字，不把「正在朗读」等临时状态塞进描述撑高行
            description={missingReason ?? tr('按当前保存的音色与参数朗读示例')}
            trailing={
              <div className="flex shrink-0 items-center gap-1.5">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!provider.configured || testingId !== null}
                  onClick={() => void togglePreview(provider)}
                >
                  {isPreviewing ? <Square className="size-3.5" /> : <Volume2 className="size-3.5" />}
                  {isPreviewing ? tr('停止试听') : tr('试听')}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!provider.configured || testingId !== null || previewingId !== null}
                  onClick={() => void test(provider)}
                >
                  {testingId === provider.id ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <Play className="size-3.5" />
                  )}
                  {tr('测试连接')}
                </Button>
              </div>
            }
          />
        )
      })}
    </SettingsGroup>
  )
}

type InstallTaskDialogProps = {
  task: {
    taskId: string
    name: string
    updating?: boolean
    batch?: boolean
    status: BackgroundTaskStatus
    error: string
    logs: BackgroundTaskLogLine[]
    cancelling: boolean
    cancelable?: boolean
  }
  tr: ReturnType<typeof useT>
  onCancel: () => void
  onReplace: (id: string) => void
  onClose: () => void
}

function PluginInstallTaskDialog({ task, tr, onCancel, onReplace, onClose }: InstallTaskDialogProps) {
  const logsRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = logsRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [task.logs])

  const stepStates = resolveInstallStepStates(task.status, task.logs)
  const running = task.status === 'running'
  const conflict = task.status === 'failed'
    ? /^\[plugin-conflict:([A-Za-z0-9][A-Za-z0-9._-]{0,63})\] /.exec(task.error)
    : null
  const batchProgress = task.batch
    ? /^\[batch:(\d+)\/(\d+)\] 更新插件 (.+)$/.exec([...task.logs].reverse().find(line => /^\[batch:/.test(line.text))?.text ?? '')
    : null
  const title = task.batch
    ? tr(task.status === 'done' ? '全部更新完成' : task.status === 'failed' ? '批量更新失败' : task.status === 'canceled' ? '批量更新已取消' : '正在更新全部插件…')
    : task.status === 'done'
      ? tr(task.updating ? '已更新「{name}」' : '已安装「{name}」', { name: task.name })
      : task.status === 'failed'
        ? tr(task.updating ? '更新失败' : '安装失败')
        : task.status === 'canceled'
          ? tr(task.updating ? '更新已取消' : '安装已取消')
          : tr(task.updating ? '正在更新 {name}' : '正在安装 {name}', { name: task.name })
  const description = task.batch
    ? tr('逐个更新插件；已完成的更新会保留。失败时继续更新其余插件，取消时回滚当前插件并停止后续更新，详细结果见日志。')
    : task.status === 'done'
      ? tr('已写入插件目录并完成加载体检。')
      : task.status === 'failed'
        ? tr(task.updating ? '更新未完成；已尝试恢复原版本，请查看日志确认恢复结果。' : '安装未完成，已撤回写入的文件。')
        : task.status === 'canceled'
          ? tr(task.updating ? '更新已取消，已恢复原版本。' : '安装已取消，临时文件已清理。')
          : tr(task.updating ? '更新中…' : '安装中…')

  const [open, setOpen] = useState(true)
  const requestClose = (): void => setOpen(false)
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !running) requestClose()
      }}
      onOpenChangeComplete={(next) => {
        if (!next) onClose()
      }}
    >
      <DialogContent className="sm:max-w-md" showCloseButton={!running}>
        <DialogHeader>
          <DialogTitle>{conflict ? tr('插件目录已存在') : title}</DialogTitle>
          <DialogDescription>
            {conflict
              ? tr('覆盖将替换「{id}」目录中的全部文件，包括本地修改。安装失败或取消时会恢复原目录。', { id: conflict[1]! })
              : description}
          </DialogDescription>
        </DialogHeader>

        <p role="status" aria-live="polite" className="sr-only">{title}</p>
        {task.batch ? (
          <p role="status" className="text-sm text-foreground">
            {!running ? title : batchProgress ? tr('正在更新 {name}（{current}/{total}）', {
              name: batchProgress[3]!, current: batchProgress[1]!, total: batchProgress[2]!
            }) : tr('正在更新全部插件…')}
          </p>
        ) : <ol className="space-y-2 py-1">
          {PLUGIN_INSTALL_STEPS.map((label, index) => (
            <li key={label} className="flex items-center gap-2.5 text-sm">
              <InstallStepIcon state={stepStates[index]!} />
              <span
                className={cn(
                  stepStates[index] === 'pending' ? 'text-muted-foreground' : 'text-foreground'
                )}
              >
                {tr(label)}
              </span>
            </li>
          ))}
        </ol>}

        <div
          ref={logsRef}
          aria-label={tr('日志')}
          className="h-40 overflow-y-auto rounded-md bg-muted p-2 font-mono text-[11px] leading-relaxed"
        >
          {task.logs.length === 0 ? (
            <div className="text-muted-foreground">—</div>
          ) : (
            task.logs.map((line, index) => {
              const isStep = line.text.startsWith('[step:')
              return (
                <div
                  key={`${line.at}-${index}`}
                  className={cn(
                    'whitespace-pre-wrap break-all',
                    line.level === 'error'
                      ? 'text-destructive'
                      : isStep
                        ? 'font-medium text-foreground'
                        : 'text-muted-foreground'
                  )}
                >
                  {cleanInstallLogText(line.text) || ' '}
                </div>
              )
            })
          )}
        </div>

        {task.status === 'failed' && task.error ? (
          <div className="max-h-32 overflow-y-auto whitespace-pre-wrap break-words rounded-md border border-destructive/30 bg-destructive/5 p-2.5 text-xs text-destructive">
            {conflict ? task.error.slice(conflict[0].length) : task.error}
          </div>
        ) : null}

        <DialogFooter>
          {conflict ? (
            <>
              <Button variant="outline" autoFocus onClick={requestClose}>{tr('取消')}</Button>
              <Button variant="destructive" onClick={() => onReplace(conflict[1]!)}>{tr('强制覆盖')}</Button>
            </>
          ) : running ? (
            <Button variant="outline" onClick={onCancel} disabled={task.cancelling || task.cancelable === false}>
              {task.cancelling ? (
                <>
                  <Loader2 aria-hidden="true" className="size-3.5 animate-spin motion-reduce:animate-none" />
                  {tr('取消中…')}
                </>
              ) : (
                tr(task.updating ? '取消更新' : '取消安装')
              )}
            </Button>
          ) : (
            <Button onClick={requestClose}>{tr('完成')}</Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function InstallStepIcon({ state }: { state: InstallStepState }) {
  switch (state) {
    case 'done':
      return <CheckCircle2 className="size-4 shrink-0 text-primary" />
    case 'running':
      return <Loader2 aria-hidden="true" className="size-4 shrink-0 animate-spin text-primary motion-reduce:animate-none" />
    case 'error':
      return <XCircle className="size-4 shrink-0 text-destructive" />
    case 'canceled':
      return <XCircle className="size-4 shrink-0 text-muted-foreground" />
    default:
      return <Circle className="size-4 shrink-0 text-muted-foreground" />
  }
}

export function PluginsPanel({
  app,
  className,
  inlineSettings = false,
  settingsPanels,
  onBusyChange,
  onDetailChange,
  route,
  onOpenPlugin,
  onOpenSection,
  onBack
}: {
  app: AgentApp
  className?: string
  /** 项目设置内用原地配置页，不叠加插件配置弹窗；全局设置保留原行为。 */
  inlineSettings?: boolean
  /** 由设置宿主挂载插件自定义面，避免表单与 PluginClientSurface 循环依赖。 */
  settingsPanels?: React.ReactNode
  onBusyChange?: (busy: boolean) => void
  /** 进入 / 退出插件详情页（宿主可据此收起列表页底部内容） */
  onDetailChange?: (open: boolean) => void
  /**
   * 受控路由（设置页用）：根页 / 插件详情 / 设置分组都被宿主压成独立页面栈页。
   * 不传时保持项目弹窗里的原地切换（本地 state）。
   */
  route?: { pluginId?: string | null; section?: string | null }
  onOpenPlugin?: (plugin: { id: string; name: string }) => void
  onOpenSection?: (plugin: { id: string; name: string }, section: string) => void
  onBack?: () => void
}) {
  const tr = useT()
  const language = useLanguage()
  const pluginSurfaces = usePluginSurfaces(app)
  /** 插件清单静态文案：`i18n` 点路径查不到回落原字段 */
  const pluginNameOf = (
    i18n: PluginMessages | undefined,
    name: string
  ): string => localizePluginText(i18n, language, 'name', name)
  const pluginDescOf = (
    i18n: PluginMessages | undefined,
    description: string | undefined
  ): string | undefined => localizePluginText(i18n, language, 'description', description) || undefined
  const navigation = useSettingsNavigation()
  /**
   * 是否手机宿主：手机页面栈顶栏自带返回键，安装 / 刷新入口挂到公共顶栏右侧，
   * 列表用手机单列卡片布局。
   *
   * ⚠️ 不能拿 `navigation.stacked` 判断：窄屏 web / desktop 的两级布局同样是 stacked，
   * 但按钮要继续用组名右侧的普通图标按钮、列表保持桌面栅格。手机专属分支只看 platform。
   */
  const mobileHost = navigation.platform === 'mobile'
  const [data, setData] = useState<PluginsResponse | null>(null)
  const [loading, setLoading] = useState(false)
  /** 最近一次读取失败的原因：用来区分「还在加载」与「加载完了但失败」 */
  const [loadError, setLoadError] = useState<string | null>(null)
  /**
   * 正在保存的那几项（启停 / 卸载）。
   *
   * 同一项连点会算出两份互相覆盖的清单，直接挡掉；**不同项可以连着点，但要串行落地**
   * （见 `saveChainRef`）—— 每笔写回的都是整份停用清单，并发时谁后落地谁赢，
   * 前一笔的改动会被后一笔带着的旧清单整条抹掉。用户看到的就是「点了好几次才停用」。
   */
  const [busyIds, setBusyIds] = useState<string[]>([])
  /** 正在执行卸载的插件 id：开关忙态复用 busyIds，卸载按钮要区分出「正在卸载」显示转圈 */
  const [uninstallingIds, setUninstallingIds] = useState<string[]>([])
  /** 搜索词（纯前端过滤：名字 / 路径 / 标签） */
  const [keyword, setKeyword] = useState('')
  /** 是否按标签分组（偏好持久化在本地） */
  const [groupByTagPref, setGroupByTagPref] = useState(() => readPref(GROUP_BY_TAG_PREF) === '1')
  useEffect(() => subscribePrefs(GROUP_BY_TAG_PREF, () => {
    setGroupByTagPref(readPref(GROUP_BY_TAG_PREF) === '1')
  }), [])
  const setGroupByTag = (next: boolean): void => {
    setGroupByTagPref(next)
    writePref(GROUP_BY_TAG_PREF, next ? '1' : '0')
  }
  /** 正在查看详情的那个插件 id（null = 列表页；未受控时用本地 state） */
  const [ownConfigPluginId, setOwnConfigPluginId] = useState<string | null>(null)
  /** 详情页里正在查看的设置分组（null = 详情根页；未受控时用本地 state） */
  const [ownSectionView, setOwnSectionView] = useState<string | null>(null)
  const controlledRoute = route !== undefined
  const configPluginId = controlledRoute ? (route.pluginId ?? null) : ownConfigPluginId
  const sectionView = controlledRoute ? (route.section ?? null) : ownSectionView
  const openPlugin = (plugin: {
    id: string
    name: string
    manifest?: { i18n?: PluginMessages }
  }): void => {
    const localized = { ...plugin, name: pluginNameOf(plugin.manifest?.i18n, plugin.name) }
    if (controlledRoute) {
      onOpenPlugin?.(localized)
      return
    }
    setOwnSectionView(null)
    setOwnConfigPluginId(plugin.id)
  }
  const openSection = (
    plugin: { id: string; name: string; manifest?: { i18n?: PluginMessages } },
    section: string
  ): void => {
    const localized = { ...plugin, name: pluginNameOf(plugin.manifest?.i18n, plugin.name) }
    if (controlledRoute) {
      onOpenSection?.(localized, section)
      return
    }
    setOwnSectionView(section)
  }
  const backFromSection = (): void => {
    if (controlledRoute) {
      onBack?.()
      return
    }
    setOwnSectionView(null)
  }
  const backFromDetail = (): void => {
    if (controlledRoute) {
      onBack?.()
      return
    }
    setOwnSectionView(null)
    setOwnConfigPluginId(null)
  }
  const gitUrlId = useId()
  const [gitOpen, setGitOpen] = useState(false)
  const [gitChecking, setGitChecking] = useState(false)
  const [gitCancelling, setGitCancelling] = useState(false)
  const [gitCheckError, setGitCheckError] = useState('')
  const gitCheckRef = useRef<{ id: string; cancelled: boolean; started: Promise<unknown> } | null>(null)
  useEffect(() => () => { gitCheckRef.current = null }, [])
  /** 待确认的安装：插件库点安装、填完 Git 地址、选完目录 / 压缩包都先停在这里，二次确认后才启动 */
  const [pendingInstall, setPendingInstall] = useState<PendingInstall | null>(null)
  /** 退场期间仍保留最后一份待安装内容，避免 `pendingInstall` 一清空就把 `<Dialog>` 根卸载 */
  const lastPendingInstallRef = useRef<PendingInstall | null>(null)
  /** 插件库弹窗：plugins/ 目录只作候选库，用户选中才安装进用户级目录 */
  const [catalogOpen, setCatalogOpen] = useState(false)
  const [catalogItems, setCatalogItems] = useState<PluginCatalogItem[] | null>(null)
  const catalogGenRef = useRef(0)
  const [catalogLoading, setCatalogLoading] = useState(false)
  const [catalogError, setCatalogError] = useState<string | null>(null)
  const [catalogKeyword, setCatalogKeyword] = useState('')
  /** 在线插件目录（fizz-plugins 组织）：与随包目录分开缓存，手动刷新失败保留旧列表 */
  const [catalogTab, setCatalogTab] = useState<'bundled' | 'online'>('online')
  const [onlineItems, setOnlineItems] = useState<PluginCatalogItem[] | null>(null)
  const onlineGenRef = useRef(0)
  const [onlineLoading, setOnlineLoading] = useState(false)
  const [onlineRefreshing, setOnlineRefreshing] = useState(false)
  const [onlineError, setOnlineError] = useState<string | null>(null)
  /** 确认时固定本批清单，搜索词不影响「全部」的范围。 */
  const [pendingUpdates, setPendingUpdates] = useState<PluginCatalogUpdate[] | null>(null)
  const updateAllCancelRef = useRef<HTMLButtonElement | null>(null)
  // 后台任务安装插件：弹窗展示步骤 / 日志 / 错误，取消走 background-tasks 接口（不依赖连接断开）
  const [installTask, setInstallTask] = useState<InstallTaskDialogProps['task'] | null>(null)
  const installSubmittingRef = useRef(false)
  const installTaskCtlRef = useRef<{ aborted: boolean; submitted: boolean; serverStarted: boolean } | null>(null)
  const installTaskNameRef = useRef('')
  const [savingConfig, setSavingConfig] = useState(0)
  /** 待确认卸载的插件 id —— 卸载是**删磁盘上的文件**，所以两步：先点一次出确认 */
  const [pendingUninstall, setPendingUninstall] = useState<string | null>(null)
  /** 卸载确认框里的勾选项：是否同时删除插件数据（设置 / 密钥 / 存储），默认保留 */
  const [deletePluginData, setDeletePluginData] = useState(false)
  const [clearDataOpen, setClearDataOpen] = useState(false)
  const clearDataRunningRef = useRef(false)
  const clearDataContextRef = useRef({ active: true })
  /** 选本地插件目录的隐藏 input（常挂树上、靠 ref 触发：每次新建 input 在 Safari 上会掉权限） */
  const installInputRef = useRef<HTMLInputElement | null>(null)
  /** 选插件压缩包的隐藏 input */
  const installZipInputRef = useRef<HTMLInputElement | null>(null)
  const pluginSearchRef = useRef<HTMLInputElement | null>(null)
  const catalogSearchRef = useRef<HTMLInputElement | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)
  const returnFocusPluginRef = useRef<string | null>(null)
  /** 代次防护：作用域 / 项目切换时旧响应可能后到，直接丢弃（脏展示很难查） */
  const loadGenRef = useRef(0)
  /**
   * 最新一份清单。
   *
   * 异步流程里读 `data` 读到的是**那次渲染的闭包快照**：连着点两个开关时，第二下若还按
   * 旧清单算 `next`，第一下的改动就被覆盖了。所有写入都走 `applyData`，这里始终是当下的值。
   */
  const dataRef = useRef<PluginsResponse | null>(null)
  /** 启停保存的串行链（见 `busyIds` 的说明） */
  const saveChainRef = useRef<Promise<unknown>>(Promise.resolve())

  /** 安装与更新均由后台任务驱动，取消只发到当前任务，不使用旧的全局依赖取消接口。 */
  const installing = installTask?.status === 'running'
  const busy = installing || gitChecking || savingConfig > 0 || busyIds.length > 0
  useEffect(() => {
    onBusyChange?.(busy)
    return () => onBusyChange?.(false)
  }, [busy, onBusyChange])

  useEffect(() => {
    onDetailChange?.(configPluginId !== null)
  }, [configPluginId, onDetailChange])

  useEffect(() => {
    if (configPluginId !== null || !returnFocusPluginRef.current) return
    const id = returnFocusPluginRef.current
    const trigger = [...(listRef.current?.querySelectorAll<HTMLButtonElement>('[data-plugin-config]') ?? [])]
      .find((button) => button.dataset.pluginConfig === id)
    trigger?.focus()
    returnFocusPluginRef.current = null
  }, [configPluginId])

  /*
   * 依赖里只能出现 `api`（连接级缓存的稳定引用），**不能出现整个 `app`**。
   *
   * 整店订阅下 `app` 是 `agentAppFrom()` 每帧现造的对象字面量：对话流式输出时每个 token /
   * 工具事件都换一次引用 → `fetchList` 换 → `load` 换 → 下面那个 `useEffect` 再来一遍。
   * 表现为「对话进行中设置页的插件列表在不停重扫」（每次 GET 服务端都真的扫磁盘），
   * 用户报过。同一个坑在 `shared/lib/plugin-surfaces.ts` 的 `usePluginSurfaces` 里
   * 也是按 `app.api` 收的，别改回去。
   */
  const api = app.api
  const ready = Boolean(api)
  useEffect(() => { setClearDataOpen(false) }, [api, configPluginId])
  useEffect(() => {
    const context = { active: true }
    clearDataContextRef.current = context
    clearDataRunningRef.current = false
    return () => { context.active = false }
  }, [api])
  const copy = COPY

  /** 改清单，并同步 `dataRef`（异步流程要读**刚写的**那一份，不是渲染快照） */
  const applyData = useCallback((next: PluginsResponse | null): void => {
    dataRef.current = next
    setData(next)
  }, [])

  /** 标记 / 取消某一项的「保存中」 */
  const markBusy = useCallback((id: string, on: boolean): void => {
    setBusyIds((prev) =>
      on ? (prev.includes(id) ? prev : [...prev, id]) : prev.filter((x) => x !== id)
    )
  }, [])

  /**
   * 重拉**界面清单**（图标栏 / 侧栏 / 标签条那一份是前端模块级缓存，见
   * `shared/lib/plugin-surfaces.ts`）。
   *
   * - 不重拉的话：启停之后图标栏纹丝不动，要等某个 `usePluginSurfaces` 的宿主重新挂载
   *   （比如点一下那颗图标）才刷新 —— 用户实测就是「改了没反应，点它才消失」；
   */
  const refreshSurfaces = (): void => {
    refreshPluginSurfaces(app)
    invalidatePluginSettingsEntryMetaCache()
    // 插件的增删 / 启停同样会改变语音服务清单（注册 / 注销 provider），一并强制对账
    void refreshSpeechProviders(true)
    void refreshTtsProviders(true)
  }

  const fetchList = useCallback((): Promise<PluginsResponse> => {
    if (!api) return Promise.reject(new Error(tr('还没有连接到服务端')))
    return api.listGlobalPlugins()
  }, [api, tr])

  const load = useCallback(async (): Promise<void> => {
    if (!ready) return
    const gen = ++loadGenRef.current
    setLoading(true)
    setLoadError(null)
    try {
      const next = await fetchList()
      if (gen === loadGenRef.current) applyData(next)
    } catch (err) {
      if (gen === loadGenRef.current) {
        const message = messageOf(err)
        setLoadError(message)
        toast.error(tr('读取插件失败：{error}', { error: message }))
      }
    } finally {
      if (gen === loadGenRef.current) setLoading(false)
    }
  }, [ready, fetchList, applyData, tr])

  const [restartingId, setRestartingId] = useState<string | null>(null)
  const runtimeLabel = (status: PluginRuntimeStatus) => ({
    idle: tr('未激活'), starting: tr('启动中'), running: tr('运行中'), stopping: tr('停止中'),
    failed: tr('运行异常'), disabled: tr('已停用'), 'circuit-open': tr('已熔断')
  })[status.state]
  const restart = async (id: string): Promise<void> => {
    if (!api || busy || restartingId) return
    const taskId = globalThis.crypto?.randomUUID?.() ?? `restart-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    setRestartingId(id)
    markBusy(id, true)
    try {
      await api.restartPlugin(id, taskId)
      for (;;) {
        const { task } = await api.getBackgroundTask(taskId)
        if (task.status !== 'running') {
          if (task.status !== 'done') throw new Error(task.error || tr('插件重启失败'))
          toast.success(tr('插件已重启'))
          break
        }
        await new Promise(resolve => setTimeout(resolve, 600))
      }
    } catch (error) {
      toast.error(messageOf(error))
    } finally {
      markBusy(id, false)
      setRestartingId(null)
      await load()
      refreshSurfaces()
    }
  }

  const clearData = async (id: string, categories: PluginDataCategory[], report: (lines: string[]) => void): Promise<boolean> => {
    if (!api || busy || clearDataRunningRef.current) return false
    clearDataRunningRef.current = true
    const context = clearDataContextRef.current
    const current = () => context.active
    const taskId = globalThis.crypto?.randomUUID?.() ?? `clear-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    markBusy(id, true)
    try {
      const started = await api.clearPluginData({ pluginId: id, taskId, categories })
      while (current()) {
        const { task, logs } = await api.getBackgroundTask(started.taskId)
        if (!current()) return false
        report(logs.map(line => line.text))
        if (task.status !== 'running') {
          if (task.status !== 'done') throw new Error(task.error || tr('插件数据清理未完成'))
          toast.success(tr('所选插件数据已清除'))
          return true
        }
        await new Promise(resolve => setTimeout(resolve, 600))
      }
      return false
    } catch (error) {
      if (current()) toast.error(tr('插件数据清理失败：{error}', { error: messageOf(error) }))
      return false
    } finally {
      markBusy(id, false)
      if (current()) {
        clearDataRunningRef.current = false
        await load()
        refreshSurfaces()
      }
    }
  }

  // 只在挂载时清空（`load` 的依赖已经收敛到 `api`，不会被对话推送带着重跑）。
  useEffect(() => {
    applyData(null)
    setLoadError(null)
  }, [applyData])

  useEffect(() => {
    void load()
  }, [load])

  /**
   * 保存一份完整的插件偏好（启停 / 活动栏入口）。
   *
   * 三件必须一起做（少任何一件都会变成「点了没反应 / 点好几次才生效」）：
   * 1. **先翻本地开关**：服务端回来前 `checked` 还停在旧值，开关不动用户就会再点一次；
   * 2. **串行落地**：整份偏好一起写回，两笔并发谁后到谁赢，先点的那笔会被抹掉；
   * 3. **重拉界面清单**：图标栏是前端缓存，不重拉的话停用 / 隐藏后那颗图标还在（见 `refreshSurfaces`）。
   */
  const persistSettings = async (
    next: PluginSettings,
    id: string,
    /** 启停切换时同步乐观更新插件的 enabled，避免与 settings.disabled 短暂不一致而误判成 plugins.yml 停用 */
    enabledOverride?: boolean
  ): Promise<void> => {
    const current = dataRef.current
    if (!api || !current || !ready) return
    if (busyIds.includes(id)) return
    const gen = loadGenRef.current
    markBusy(id, true)
    applyData({
      ...current,
      settings: next,
      plugins:
        enabledOverride === undefined
          ? current.plugins
          : current.plugins.map((plugin) =>
              plugin.id === id ? { ...plugin, enabled: enabledOverride } : plugin
            )
    })
    const run = saveChainRef.current.then(() => api.saveGlobalPlugins(next))
    // 链上失败不能把后面几笔一起带走：吞掉错误，只让这一次的调用方看到
    saveChainRef.current = run.catch(() => undefined)
    try {
      const result = await run
      // 保存期间若用户切了作用域 / 项目，这次结果就不该落到当前视图上
      if (gen === loadGenRef.current) {
        applyData(result)
        refreshSurfaces()
      }
    } catch (err) {
      toast.error(tr('保存失败：{error}', { error: messageOf(err) }))
      // 乐观改过的本地值不能留着：按服务端那份重新对齐
      if (gen === loadGenRef.current) void load()
    } finally {
      markBusy(id, false)
    }
  }

  /** 启用 / 停用：`disabled` 是完整清单，读当前 → 加/减一个 → 全量写回 */
  const toggle = async (id: string, enabled: boolean): Promise<void> => {
    const current = dataRef.current
    if (!current) return
    const disabled = current.settings.disabled
    const next = enabled ? disabled.filter((x) => x !== id) : [...new Set([...disabled, id])]
    await persistSettings({ ...current.settings, disabled: next }, id, enabled)
  }

  /** 活动栏入口的显示开关：`hiddenActivities` 是完整清单，语义与启停一致 */
  const toggleActivity = async (id: string, shown: boolean): Promise<void> => {
    const current = dataRef.current
    if (!current) return
    const hidden = current.settings.hiddenActivities ?? []
    const next = shown ? hidden.filter((x) => x !== id) : [...new Set([...hidden, id])]
    await persistSettings({ ...current.settings, hiddenActivities: next }, id)
  }

  /**
   * 提交安装：把准备好的文件清单发给服务端，由它写进这个作用域的插件目录。
   *
   * 服务端返回的就是重扫后的完整清单，所以这里直接 `applyData` —— 不必再拉一次。
   * 另外**强制重拉界面清单**（`refreshSurfaces`）：图标栏 / 侧栏那一份是前端缓存的，
   * 不重拉的话新插件的图标要等下次进设置才出现。
   */
  type InstallTaskInput =
    | { taskId: string; source: 'catalog'; pluginId: string; update?: boolean }
    | { taskId: string; source: 'plugin-updates'; targets: PluginUpdateTarget[]; update: true }
    | { taskId: string; source: 'git'; url: string; revision?: string; previewId?: string; update?: boolean }
    | { taskId: string; source: 'upload'; files: Array<{ path: string; content: string }>; update?: boolean }

  // 冲突重试使用原始包（含上传文件），关闭弹窗即释放。
  const retryInputRef = useRef<InstallTaskInput | null>(null)

  // 所有插件安装统一走后台任务弹窗：展示步骤、实时日志与错误，取消在弹窗内完成。
  // 取消与断连分离（AGENTS.md）：关页面/断连只停轮询，不会杀掉服务端正在跑的任务。
  const launchInstallTask = async (
    label: string,
    buildInput: (taskId: string) => Promise<InstallTaskInput>,
    replaceId?: string,
    updating = false,
    batch = false
  ): Promise<void> => {
    if (!api || !ready || installSubmittingRef.current || installTask?.status === 'running') return
    installSubmittingRef.current = true
    const taskId =
      typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `install-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    const ctl = { aborted: false, submitted: false, serverStarted: false }
    installTaskCtlRef.current = ctl
    installTaskNameRef.current = label
    // 插件库选择弹窗保持打开，安装过程弹窗叠在它上面；关闭安装弹窗后回到列表并同步安装状态
    setInstallTask({
      taskId,
      name: label,
      updating,
      batch,
      status: 'running',
      error: '',
      logs: [{ at: Date.now(), level: 'info', text: tr('准备插件包…') }],
      cancelling: false
    })
    try {
      const input = await buildInput(taskId)
      if (ctl.aborted || installTaskCtlRef.current !== ctl) return
      retryInputRef.current = input
      ctl.submitted = true
      const result = await api.startPluginInstallTask({ ...input, replaceId })
      ctl.serverStarted = true
      if (ctl.aborted || installTaskCtlRef.current !== ctl) {
        // 点取消时启动请求还在路上：服务端刚收到任务就立刻补一发取消
        await api.cancelBackgroundTask(result.taskId).catch(err => {
          toast.error(messageOf(err))
          setInstallTask(prev => prev?.taskId === taskId ? { ...prev, cancelling: false } : prev)
        })
      }
    } catch (err) {
      if ((ctl.aborted && !ctl.submitted) || installTaskCtlRef.current !== ctl) return
      const text = messageOf(err)
      setInstallTask((prev) =>
        prev && prev.taskId === taskId
          ? {
              ...prev,
              status: 'failed',
              error: text,
              logs: [...prev.logs, { at: Date.now(), level: 'error', text }]
            }
          : prev
      )
    } finally {
      installSubmittingRef.current = false
    }
  }

  const refreshAfterInstallRef = useRef<() => void>(() => {})
  useEffect(() => {
    refreshAfterInstallRef.current = () => {
      refreshSurfaces()
      void loadCatalog()
      void loadOnlineCatalog()
    }
  })

  const pollingInstallTaskId = installTask?.status === 'running' ? installTask.taskId : null
  const updatingInstallTask = installTask?.updating === true
  useEffect(() => {
    if (!pollingInstallTaskId || !api) return
    const id = pollingInstallTaskId
    let stopped = false
    let inFlight = false
    const tick = async (): Promise<void> => {
      if (stopped || inFlight) return
      inFlight = true
      try {
        const detail = await api.getBackgroundTask(id)
        if (stopped) return
        const nextStatus = detail.task.status
        setInstallTask((prev) =>
          prev && prev.taskId === id
            ? {
                ...prev,
                status: nextStatus,
                error: detail.task.error ?? '',
                logs: detail.logs,
                cancelable: detail.task.cancelable,
                cancelling: nextStatus === 'running' ? prev.cancelling : false
              }
            : prev
        )
        if (nextStatus !== 'running') {
          stopped = true
          if (nextStatus === 'done') {
            toast.success(tr(updatingInstallTask ? '已更新「{name}」' : '已安装「{name}」', { name: installTaskNameRef.current }))
          }
        }
      } catch {
        // 单次轮询失败不中断：下一次轮询继续（弹窗保持当前已知状态）
      } finally {
        inFlight = false
      }
    }
    void tick()
    const timer = setInterval(() => void tick(), 600)
    return () => {
      stopped = true
      clearInterval(timer)
    }
  }, [pollingInstallTaskId, api, tr, updatingInstallTask])

  const cancelInstallTask = async (): Promise<void> => {
    if (!api || !installTask || installTask.status !== 'running' || installTask.cancelling || installTask.cancelable === false) return
    const { taskId } = installTask
    const ctl = installTaskCtlRef.current
    if (ctl) ctl.aborted = true
    setInstallTask((prev) => (prev ? { ...prev, cancelling: true } : prev))
    if (!ctl?.serverStarted) {
      // 请求已发出时由启动回包补取消，轮询确认最终结果，不能提前宣称回滚成功。
      if (ctl?.submitted) return
      // 还在本地打包/编码阶段，服务端任务尚未登记：直接标取消
      setInstallTask((prev) =>
        prev && prev.taskId === taskId
          ? {
              ...prev,
              status: 'canceled',
              cancelling: false,
              logs: [...prev.logs, { at: Date.now(), level: 'info', text: tr('已取消安装') }]
            }
          : prev
      )
      return
    }
    try {
      await api.cancelBackgroundTask(taskId)
      const detail = await api.getBackgroundTask(taskId)
      setInstallTask((prev) =>
        prev && prev.taskId === taskId
          ? {
              ...prev,
              status: detail.task.status,
              error: detail.task.error ?? '',
              logs: detail.logs,
              cancelling: false
            }
          : prev
      )
    } catch (err) {
      toast.error(messageOf(err))
      setInstallTask((prev) => (prev ? { ...prev, cancelling: false } : prev))
    }
  }

  const closeInstallTaskDialog = (): void => {
    if (!installTask || installTask.status === 'running') return
    installTaskCtlRef.current = null
    const input = retryInputRef.current
    if (input?.source === 'git' && input.previewId) {
      void api?.discardPluginGitPreview(input.previewId).catch(err => toast.error(messageOf(err)))
    }
    retryInputRef.current = null
    setInstallTask(null)
    // 关闭安装过程弹窗后同步状态到列表（插件库的「已安装」标记与已安装插件清单）
    void load()
    refreshAfterInstallRef.current()
  }

  const installTaskDialog = installTask ? (
    <PluginInstallTaskDialog
      task={installTask}
      tr={tr}
      onCancel={() => void cancelInstallTask()}
      onReplace={(id) => {
        const input = retryInputRef.current
        if (input?.taskId !== installTask.taskId) return
        void launchInstallTask(installTask.name, async taskId => ({ ...input, taskId }), id)
      }}
      onClose={closeInstallTaskDialog}
    />
  ) : null

  const submitInstall = async (
    rootName: string,
    buildPayload: () => Promise<Array<{ path: string; content: string }>>,
    preview?: InstallPreview
  ): Promise<void> => {
    const updating = Boolean(pluginUpdateVersion(preview, dataRef.current?.plugins ?? []))
    await launchInstallTask(rootName, async (taskId) => ({
      taskId,
      source: 'upload',
      update: updating,
      files: await buildPayload()
    }), updating ? preview?.id : undefined, updating)
  }

  const loadCatalog = useCallback(async (): Promise<void> => {
    if (!api || !ready) return
    const gen = ++catalogGenRef.current
    setCatalogLoading(true)
    setCatalogError(null)
    try {
      const result = await api.listPluginCatalog()
      if (gen === catalogGenRef.current) setCatalogItems(result.plugins)
    } catch (err) {
      if (gen === catalogGenRef.current) setCatalogError(messageOf(err))
    } finally {
      if (gen === catalogGenRef.current) setCatalogLoading(false)
    }
  }, [api, ready])

  const loadOnlineCatalog = useCallback(async (refresh = false): Promise<void> => {
    if (!api || !ready) return
    const gen = ++onlineGenRef.current
    if (refresh) setOnlineRefreshing(true)
    else {
      setOnlineLoading(true)
      setOnlineError(null)
    }
    try {
      const result = await api.listOnlinePluginCatalog(refresh)
      if (gen === onlineGenRef.current) {
        setOnlineItems(result.plugins)
        setOnlineError(null)
      }
    } catch (err) {
      if (gen !== onlineGenRef.current) return
      setOnlineError(messageOf(err))
      if (refresh) toast.error(tr('刷新在线插件列表失败：{error}', { error: messageOf(err) }))
    } finally {
      if (gen === onlineGenRef.current) {
        setOnlineLoading(false)
        setOnlineRefreshing(false)
      }
    }
  }, [api, ready, tr])

  useEffect(() => {
    // 连接变化时先废弃旧请求；未连接时 loadCatalog / loadOnlineCatalog 会直接返回。
    catalogGenRef.current++
    setCatalogItems(null)
    void loadCatalog()
    onlineGenRef.current++
    setOnlineItems(null)
    void loadOnlineCatalog()
  }, [loadCatalog, loadOnlineCatalog])

  const openCatalogDialog = (): void => {
    setCatalogKeyword('')
    setCatalogOpen(true)
    void loadCatalog()
    void loadOnlineCatalog()
  }

  /** 安装插件库中的插件：弹出安装界面走后台任务，步骤、日志、取消都在弹窗里 */
  const installCatalog = async (item: PluginCatalogItem): Promise<void> => {
    await launchInstallTask(pluginNameOf(item.i18n, item.name), async (taskId) => ({
      taskId,
      source: 'catalog',
      pluginId: item.id,
      update: item.updateAvailable === true
    }), undefined, item.updateAvailable === true)
  }

  /**
   * **安装目录**：把用户选中的整个目录发给服务端。
   *
   * 目录里必须有 `plugin.json`（接口见 `@fizz/plugin` 的 `PluginManifest`）。路径去掉
   * 最外层目录名（`my-plugin/index.ts` → `index.ts`），服务端用 manifest.id 当安装目录名。
   */
  const installDirectory = async (
    pending: Extract<PendingInstall, { kind: 'directory' }>
  ): Promise<void> => {
    await submitInstall(pluginNameOf(pending.preview.i18n, pending.preview.name), async () =>
      Promise.all(
        pending.entries.map(async ({ file, path }) => ({
          path,
          content: await fileToBase64(file)
        }))
      ),
      pending.preview
    )
  }

  /**
   * 用 fflate 解压插件包并整理成「相对插件根目录的路径 → 字节」。
   *
   * 兼容「zip 里直接是 plugin.json」和「zip 里套了一层插件目录」两种结构；隐藏文件、
   * `node_modules`、`__MACOSX` 一律跳过。解压前按 entry 的原始大小拦截，防 zip bomb。
   * 二次确认弹窗的预览与真正安装共用这一份逻辑，避免两边剥离外层目录的规则不一致。
   */
  const unzipPluginArchive = async (archive: File): Promise<Map<string, Uint8Array>> => {
    const maxMb = Math.round(MAX_PLUGIN_PACKAGE_BYTES / 1024 / 1024)
    let total = 0
    let count = 0
    let unzipped: Record<string, Uint8Array>
    try {
      unzipped = unzipSync(new Uint8Array(await archive.arrayBuffer()), {
        filter(file) {
          const name = file.name.replace(/\\/g, '/')
          if (!name || name.endsWith('/')) return false
          const segments = name.split('/')
          if (
            segments.some(
              (part) =>
                !part ||
                part === '__MACOSX' ||
                part.startsWith('.') ||
                part === 'node_modules'
            )
          ) {
            return false
          }
          count += 1
          total += file.originalSize
          if (count > MAX_PLUGIN_FILES) {
            throw new Error(tr('文件太多：上限 {count} 个', { count: MAX_PLUGIN_FILES }))
          }
          if (total > MAX_PLUGIN_PACKAGE_BYTES) {
            throw new Error(tr('插件包解压后太大：超过 {size}MB 上限', { size: maxMb }))
          }
          return true
        }
      })
    } catch (err) {
      throw new Error(tr('压缩包无法解压：{error}', { error: messageOf(err) }))
    }

    // 统一路径分隔符并挡掉越界 / 点号段（服务端还会再校验一遍）
    const files = new Map<string, Uint8Array>()
    for (const [rawName, bytes] of Object.entries(unzipped)) {
      const name = rawName.replace(/\\/g, '/').replace(/^\.\//, '')
      if (!name || name.startsWith('/')) continue
      const segments = name.split('/')
      if (segments.some((part) => !part || part === '.' || part === '..')) continue
      files.set(name, bytes)
    }
    if (!files.size) throw new Error(tr('压缩包里没有可安装的文件'))

    // 去掉外层目录（zip 时选了文件夹）：逐层剥到 plugin.json 所在的那一层
    let prefix = ''
    while (!files.has(`${prefix}plugin.json`)) {
      const firsts = new Set(
        [...files.keys()].map((name) => name.slice(prefix.length).split('/')[0] ?? '')
      )
      if (firsts.size !== 1) break
      const only = [...firsts][0]
      if (!only) break
      prefix += `${only}/`
    }
    if (!files.has(`${prefix}plugin.json`)) {
      throw new Error(tr('压缩包根目录缺少 plugin.json'))
    }
    const stripped = new Map<string, Uint8Array>()
    for (const [name, bytes] of files) {
      if (name.startsWith(prefix) && name.length > prefix.length) {
        stripped.set(name.slice(prefix.length), bytes)
      }
    }
    return stripped
  }

  /** 压缩包的二次确认预览：读不到清单就退回压缩包文件名 */
  const previewZip = async (archive: File, fallbackName: string): Promise<InstallPreview> => {
    try {
      const files = await unzipPluginArchive(archive)
      return await parseManifestPreview((path) => files.get(path), fallbackName)
    } catch {
      return { name: fallbackName }
    }
  }

  /**
   * **安装压缩包**：前端用 fflate 解压成与服务端相同的 `files[]` 清单，再走同一条安装接口。
   */
  const installZip = async (archive: File, displayName: string, preview?: InstallPreview): Promise<void> => {
    if (!api || !ready) return
    const maxMb = Math.round(MAX_PLUGIN_PACKAGE_BYTES / 1024 / 1024)
    if (archive.size > MAX_PLUGIN_PACKAGE_BYTES) {
      toast.error(tr('插件包太大：超过 {size}MB 上限', { size: maxMb }))
      return
    }
    await submitInstall(displayName, async () => {
      const files = await unzipPluginArchive(archive)
      return [...files.entries()].map(([path, bytes]) => ({
        path,
        content: bytesToBase64(bytes)
      }))
    }, preview)
  }

  /**
   * **卸载**：删掉插件整个目录。服务端顺带清掉启停名单里的残留；设置、密钥和
   * `ctx.storage` 数据默认保留，`deleteData` 为真时才一起清除。
   */
  const uninstall = async (id: string, name: string, deleteData: boolean): Promise<void> => {
    if (!api || !ready) return
    const gen = loadGenRef.current
    markBusy(id, true)
    setUninstallingIds((prev) => (prev.includes(id) ? prev : [...prev, id]))
    try {
      const result = await api.uninstallPlugin({
        pluginId: id,
        ...(deleteData ? { deleteData: true } : {})
      })
      getAgentHostOrNull()?.capabilities.desktopWidgets?.forget(id)
      if (gen !== loadGenRef.current) return
      applyData(result)
      refreshSurfaces()
      void loadCatalog()
      setPendingUninstall(null)
      setDeletePluginData(false)
      // 它的设置弹窗可能还开着：关掉，免得对着一个已删除的插件编辑
      if (configPluginId === id) {
        if (controlledRoute) {
          onBack?.()
        } else {
          setOwnSectionView(null)
          setOwnConfigPluginId(null)
        }
      }
      toast.success(tr('已卸载「{name}」', { name }))
    } catch (err) {
      toast.error(tr('卸载失败：{error}', { error: messageOf(err) }))
    } finally {
      setUninstallingIds((prev) => prev.filter((x) => x !== id))
      markBusy(id, false)
    }
  }

  /**
   * 保存某个插件的设置项，成功后**重拉清单** —— 值 / `hasValue` 都要跟着刷新
   * （失败时抛给表单那一层：它负责回滚草稿 + toast 原话）。
   *
   * 同时强制重拉语音服务清单：服务端保存配置后已经作废了它的缓存，但前端这份是模块级
   * 缓存（`speech-status.ts`），不重拉的话配置弹窗顶部的「未配置 / 测试连接不可用」要
   * 关掉弹窗重进（重新挂载）才更新。
   */
  const saveSettings = async (
    pluginId: string,
    patch: Record<string, PluginSettingValue | null>
  ): Promise<void> => {
    if (!api) throw new Error(tr('未连接服务端'))
    setSavingConfig((count) => count + 1)
    try {
      await api.savePluginConfig(pluginId, patch)
      notifyPluginSettingsSaved(pluginId)
      await load()
      await refreshSpeechProviders(true)
      await refreshTtsProviders(true)
    } finally {
      setSavingConfig((count) => count - 1)
    }
  }

  const copyText = async (text: string, what: string): Promise<void> => {
    try {
      await writeClipboard(text)
      toast.success(tr('已复制{what}', { what }))
    } catch {
      toast.error(tr('复制失败：剪贴板不可用（可手动选中路径复制）'))
    }
  }

  /**
   * 在应用内的文件管理器里打开插件的存放目录。
   *
   * 不再调 `host.openPath`：浏览器 / Web 宿主没有本机文件系统，点下去只会报「打不开本机路径」；
   * 文件管理面板浏览的就是服务端（本机）整盘，Web 与桌面端都能用，还顺带能直接改文件。
   */
  const openDir = (dir: string): void => {
    openFilesTab(dir)
  }

  const plugins = data?.plugins ?? []
  const errors = data?.errors ?? []
  const roots = data?.roots ?? []
  /** 首屏还没拿到清单（请求中，或请求尚未发出）：列表区给加载态，别留一片空白 */
  const pending = ready && !data && !loadError
  const disabled = data?.settings.disabled ?? []
  const hiddenActivities = data?.settings.hiddenActivities ?? []
  const kw = keyword.trim().toLowerCase()
  /** 名字 / 路径 / 标签都能命中：装多了以后多半记得的是其中之一 */
  const shown = kw
    ? plugins.filter((p) =>
        [
          pluginNameOf(p.manifest.i18n, p.name),
          pluginDescOf(p.manifest.i18n, p.manifest.description) ?? '',
          p.file,
          ...pluginTagsOf(p)
        ].some((v) => v.toLowerCase().includes(kw))
      )
    : plugins
  const hasTags = plugins.some((p) => pluginTagsOf(p).length > 0)
  const groupByTag = groupByTagPref && hasTags
  const tagGroups = groupByTag ? groupPluginsByTag(shown) : []
  /** 插件库列表：随包 / 在线按页签取，搜索 + 按标签分组沿用同一份本地分组偏好 */
  const activeCatalogItems = catalogTab === 'online' ? onlineItems : catalogItems
  const catalogQuery = catalogKeyword.trim().toLowerCase()
  const catalogFiltered = activeCatalogItems
    ? catalogQuery
      ? activeCatalogItems.filter((item) =>
          [
            pluginNameOf(item.i18n, item.name),
            item.id,
            pluginDescOf(item.i18n, item.description) ?? '',
            ...pluginTagsOf(item)
          ].some((field) => field.toLowerCase().includes(catalogQuery))
        )
      : activeCatalogItems
    : []
  const catalogHasTags = (activeCatalogItems ?? []).some((item) => pluginTagsOf(item).length > 0)
  const catalogGroupByTag = groupByTagPref && catalogHasTags
  const catalogTagGroups = catalogGroupByTag ? groupPluginsByTag(catalogFiltered) : []
  /** 安装落盘目录（用户级可写根），供组名右侧「打开安装位置」打开 */
  const installDir = roots[0]?.dir
  /**
   * 弹窗里的那个插件：**按 id 现查**，而不是开弹窗时存一份快照 —— 保存设置后会 `load()` 重拉
   * 清单，现查才能让「已设置 / 未设置」这类状态立刻反映到表单上；插件从清单里消失（被删 /
   * 改名）时它自然变成 null，弹窗跟着关掉。
   */
  const configPlugin = plugins.find((p) => p.id === configPluginId) ?? null
  const uninstallTarget = plugins.find((p) => p.id === pendingUninstall) ?? null
  const configSettings = localizePluginSettings(
    configPlugin ? (data?.ui[configPlugin.id]?.settings ?? []) : [],
    configPlugin?.manifest.i18n,
    language
  )

  const settingsReplacement = configPlugin
    ? resolveSettingsReplacement(pluginSurfaces, configPlugin.id)
    : { full: false, fieldIds: new Set<string>() }
  // 部分接管（replacesSettings: string[]）只剔除接管字段；分组项数按剩余字段算，全接管的分组不显示
  const configSections: Array<[string, PluginSettingView[]]> =
    groupAutoPluginSettings(configSettings, tr('常规设置'), settingsReplacement)
  const configEnabled = configPlugin ? !disabled.includes(configPlugin.id) : false
  const configFromConfig = configPlugin ? !configPlugin.enabled && configEnabled : false
  const configHasActivity = Boolean(configPlugin?.manifest.client?.activity)
  const configShowInActivityBar = configPlugin ? !hiddenActivities.includes(configPlugin.id) : false
  const configTags = configPlugin ? pluginTagsOf(configPlugin) : []

  /**
   * 二次确认后才真正启动安装任务。
   *
   * 插件库选择、Git 地址提交、目录 / 压缩包选择都只登记 `pendingInstall`；
   * 任何一个入口漏了这一步都会变成「点一下就装」。
   */
  /** 检测走独立后台任务；关闭连接不等于取消，只有用户点取消才发取消请求。 */
  const checkGitPlugin = async (url: string): Promise<void> => {
    if (!api || gitCheckRef.current) return
    setGitChecking(true)
    setGitCheckError('')
    const check = { id: crypto.randomUUID(), cancelled: false, started: Promise.resolve<unknown>(undefined) }
    gitCheckRef.current = check
    try {
      check.started = api.startPluginGitPreview(check.id, url)
      await check.started
      while (gitCheckRef.current === check && !check.cancelled) {
        const detail = await api.getBackgroundTask(check.id)
        if (gitCheckRef.current !== check || check.cancelled) return
        if (detail.task.status === 'done') {
          const preview = JSON.parse(detail.result || '{}') as import('@fizz/plugin').PluginGitPreview
          if (!preview.id || !preview.name || !preview.revision || !preview.previewId) throw new Error(tr('插件信息检测失败'))
          setPendingInstall({ kind: 'git', url, preview, revision: preview.revision, previewId: preview.previewId })
          return
        }
        if (detail.task.status !== 'running') throw new Error(detail.task.error || tr('插件信息检测失败'))
        await new Promise(resolve => setTimeout(resolve, 500))
      }
    } catch (err) {
      if (gitCheckRef.current === check && !check.cancelled) setGitCheckError(messageOf(err))
    } finally {
      if (gitCheckRef.current === check && !check.cancelled) {
        gitCheckRef.current = null
        setGitChecking(false)
      }
    }
  }

  const closeGitDialog = async (): Promise<void> => {
    if (gitCancelling) return
    const check = gitCheckRef.current
    if (check && api) {
      check.cancelled = true
      setGitCancelling(true)
      try {
        const started = await check.started.then(() => true, () => false)
        if (started) {
          await api.cancelBackgroundTask(check.id)
          // 取消可能刚好晚于预检完成；已完成的任务不再取消，但其暂存包仍要回收。
          const detail = await api.getBackgroundTask(check.id)
          if (detail.task.status === 'done' && detail.result) {
            const preview = JSON.parse(detail.result) as import('@fizz/plugin').PluginGitPreview
            if (preview.previewId) await api.discardPluginGitPreview(preview.previewId)
          }
        }
      } catch (err) {
        // 保留检测界面，允许重试取消；不能把取消失败伪装成已经停止。
        setGitCheckError(messageOf(err))
        setGitCancelling(false)
        return
      }
      gitCheckRef.current = null
      setGitChecking(false)
      setGitCancelling(false)
    }
    setGitCheckError('')
    setGitOpen(false)
  }

  const dismissPendingInstall = (): void => {
    if (pendingInstall?.kind === 'git') {
      void api?.discardPluginGitPreview(pendingInstall.previewId).catch(err => toast.error(messageOf(err)))
    }
    setPendingInstall(null)
  }

  const confirmPendingInstall = (): void => {
    const pending = pendingInstall
    if (!pending) return
    if (pending.kind === 'catalog') {
      setPendingInstall(null)
      void installCatalog(pending.item)
    } else if (pending.kind === 'git') {
      const updating = Boolean(pluginUpdateVersion(pending.preview, dataRef.current?.plugins ?? []))
      setGitOpen(false)
      setPendingInstall(null)
      void launchInstallTask(pluginNameOf(pending.preview.i18n, pending.preview.name), async (taskId) => ({
        taskId,
        source: 'git',
        url: pending.url,
        revision: pending.revision,
        previewId: pending.previewId,
        update: updating
      }), updating ? pending.preview.id : undefined, updating)
    } else if (pending.kind === 'directory') {
      setPendingInstall(null)
      void installDirectory(pending)
    } else {
      setPendingInstall(null)
      void installZip(pending.archive, pluginNameOf(pending.preview.i18n, pending.preview.name), pending.preview)
    }
  }

  if (pendingInstall) lastPendingInstallRef.current = pendingInstall
  const installItem = pendingInstall ?? lastPendingInstallRef.current
  /**
   * 二次确认里的插件卡片：插件库、Git 与本地文件（目录 / 压缩包）走同一套字段与样式。
   * 本地文件在读不到 `plugin.json` 时退回文件名，Git 必须先通过服务端静态清单检测。
   */
  const installPreview: InstallPreview | null =
    installItem?.kind === 'catalog'
      ? installItem.item
      : installItem?.kind === 'directory' || installItem?.kind === 'zip' || installItem?.kind === 'git'
        ? installItem.preview
        : null
  const installedPreviewVersion = installItem?.kind === 'catalog'
    ? (installItem.item.updateAvailable ? installItem.item.installedVersion : undefined)
    : pluginUpdateVersion(installPreview, plugins)
  const updatingPreview = Boolean(installedPreviewVersion)
  const installPreviewName = installPreview
    ? pluginNameOf(installPreview.i18n, installPreview.name)
    : ''
  const installPreviewDesc = installPreview
    ? pluginDescOf(installPreview.i18n, installPreview.description) || installPreview.id || ''
    : ''
  const installPreviewFileCount =
    installItem?.kind === 'directory' ? installItem.entries.length : 0
  // `<Dialog>` 根必须常驻、只切 `open`：关闭时立刻卸载根会让退场动画整段消失。
  const installConfirmDialog = installItem ? (
    <Dialog
      open={pendingInstall !== null}
      onOpenChange={(open) => {
        if (!open) dismissPendingInstall()
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {tr(updatingPreview ? '更新插件「{name}」？' : '安装插件「{name}」？', { name: installPreviewName })}
          </DialogTitle>
          <DialogDescription>
            {updatingPreview
              ? tr('更新会替换插件代码并保留设置、密钥、存储数据和启停状态；本地代码修改会被覆盖。失败或取消时恢复原版本。')
              : tr('插件会写入本机插件目录并立即启用；如声明了依赖，还会自动执行 npm install。')}
          </DialogDescription>
        </DialogHeader>
        {installPreview ? (
          <div className="flex items-start gap-2.5 rounded-md border border-border/60 px-3 py-2.5">
            {installPreview.icon ? (
              <img
                src={installPreview.icon}
                alt=""
                aria-hidden
                className="size-8 shrink-0 rounded-md object-contain"
              />
            ) : (
              <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted">
                <Puzzle className="size-4 text-muted-foreground" />
              </span>
            )}
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="flex min-w-0 items-center gap-1.5">
                <span
                  className="min-w-0 truncate text-sm font-medium text-foreground"
                  title={installPreviewName}
                >
                  {installPreviewName}
                </span>
                {installPreview.version && (
                  <span className="shrink-0 text-[0.625rem] text-muted-foreground">
                    {updatingPreview ? `v${installedPreviewVersion} → ` : ''}v{installPreview.version}
                  </span>
                )}
              </div>
              {(installPreviewDesc || installPreviewFileCount > 0) && (
                <p className="line-clamp-2 text-xs text-muted-foreground">
                  {installPreviewDesc ||
                    tr('共 {count} 个文件', { count: installPreviewFileCount })}
                </p>
              )}
            </div>
          </div>
        ) : null}
        {installItem.kind === 'git' && (
          <p className="break-all rounded-md border border-border/60 bg-muted/40 px-2.5 py-2 font-mono text-xs text-muted-foreground">
            {installItem.url}
          </p>
        )}
        <DialogFooter>
          <Button
            type="button"
            variant="ghost"
            data-dialog-dismiss=""
            onClick={dismissPendingInstall}
          >
            {tr('取消')}
          </Button>
          <Button type="button" onClick={confirmPendingInstall}>
            {updatingPreview ? tr('确认更新') : tr('确认安装')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  ) : null

  const availableUpdates = collectPluginUpdates(catalogItems, onlineItems)
  const checkingUpdates = catalogLoading || onlineLoading || onlineRefreshing
  const updateAllAction = (
    <SpinnerButton
      type="button"
      size="xs"
      variant="outline"
      loading={installing && installTask.batch === true}
      spinnerClassName="motion-reduce:animate-none"
      disabled={busy || loading || checkingUpdates || !ready || availableUpdates.length === 0}
      className={mobileHost ? 'h-auto min-h-11 min-w-11 whitespace-normal' : undefined}
      onClick={() => setPendingUpdates(availableUpdates)}
    >
      {installing && installTask.batch ? tr('更新中…') : tr('全部更新（{count}）', { count: availableUpdates.length })}
    </SpinnerButton>
  )
  const updateAllConfirmDialog = (
    <Dialog open={pendingUpdates !== null} onOpenChange={(open) => { if (!open) setPendingUpdates(null) }}>
      <DialogContent className="sm:max-w-md" initialFocus={updateAllCancelRef}>
        <DialogHeader>
          <DialogTitle>{tr('更新全部 {count} 个插件？', { count: pendingUpdates?.length ?? 0 })}</DialogTitle>
          <DialogDescription>
            {tr('更新会替换插件代码并保留设置、密钥、存储数据和启停状态；本地代码修改会被覆盖。')}
          </DialogDescription>
        </DialogHeader>
        <p className="text-xs text-muted-foreground">{tr('统一更新随包与在线插件；同一插件选择较新版本，相同版本优先随包插件。')}</p>
        {(catalogError || onlineError) && (
          <p role="alert" className="text-xs text-muted-foreground">{tr('部分插件库读取失败，更新列表可能不完整。请刷新重试。')}</p>
        )}
        <ul role="list" className="max-h-60 space-y-2 overflow-y-auto text-sm">
          {pendingUpdates?.map(item => (
            <li key={item.id} className="flex items-start justify-between gap-3">
              <span className="min-w-0">
                <span className="block break-words text-foreground">{pluginNameOf(item.i18n, item.name)}</span>
                <span className="block text-xs text-muted-foreground">{tr(item.source === 'online' ? '在线插件' : '随包插件')}</span>
              </span>
              <span className="shrink-0 text-xs text-muted-foreground">v{item.installedVersion} → v{item.version}</span>
            </li>
          ))}
        </ul>
        <p className="text-xs text-muted-foreground">{tr('逐个更新插件；已完成的更新会保留。失败时继续更新其余插件，取消时回滚当前插件并停止后续更新，详细结果见日志。')}</p>
        <DialogFooter>
          <Button ref={updateAllCancelRef} type="button" variant="ghost" onClick={() => setPendingUpdates(null)}>{tr('取消')}</Button>
          <Button type="button" disabled={busy || !ready || !pendingUpdates?.length} onClick={() => {
            if (busy || !pendingUpdates?.length) return
            const targets = pendingUpdates.map(item => ({ source: item.source, pluginId: item.id }))
            setPendingUpdates(null)
            void launchInstallTask(tr('全部待更新插件'), async taskId => ({
              taskId, source: 'plugin-updates', targets, update: true
            }), undefined, true, true)
          }}>{tr('确认更新')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )

  /** 插件库卡片和已安装列表的更新按钮都进入同一个确认流程。 */
  const selectCatalogPlugin = (item: PluginCatalogItem, online = false): void => {
    if (!online) {
      setPendingInstall({ kind: 'catalog', item })
      return
    }
    const preview: PluginGitPreview = { ...item, revision: '', previewId: '' }
    setPendingInstall({ kind: 'git', url: onlinePluginRepoUrl(item.id), preview, revision: '', previewId: '' })
  }

  /** 三端共用同一个版本判定结果和确认/后台任务入口。 */
  const renderUpdateAction = (id: string) => {
    const item = availableUpdates.find(candidate => candidate.id === id)
    if (!item) return null
    return <Button
      type="button"
      size="xs"
      variant="outline"
      disabled={busy || loading || !ready}
      title={tr('从 {current} 更新至 {next}', { current: item.installedVersion ?? '', next: item.version ?? '' })}
      aria-label={tr('更新插件 {name}', { name: pluginNameOf(item.i18n, item.name) })}
      onClick={(event) => {
        event.stopPropagation()
        selectCatalogPlugin(item, item.source === 'online')
      }}
    >{tr('更新')}</Button>
  }

  // 列表与详情两条分支都会触发卸载，弹窗抽出来共用：漏挂任何一条都会「点了没提示」
  const uninstallConfirmDialog = (
    <ConfirmDeleteDialog
      open={uninstallTarget !== null}
      title={tr('卸载插件「{name}」？', {
        name: uninstallTarget
          ? pluginNameOf(uninstallTarget.manifest.i18n, uninstallTarget.name)
          : ''
      })}
      description={tr('它的文件会从磁盘删掉，启停记录也会清除；设置、密钥和存储数据默认保留，重新安装后可继续使用。')}
      confirmLabel={tr('删除')}
      onCancel={() => {
        setPendingUninstall(null)
        setDeletePluginData(false)
      }}
      onConfirm={() => {
        if (uninstallTarget) void uninstall(uninstallTarget.id, uninstallTarget.name, deletePluginData)
      }}
    >
      <label className="flex items-start gap-2 rounded-md border border-border/60 px-3 py-2 text-sm text-foreground">
        <Checkbox
          checked={deletePluginData}
          onCheckedChange={(checked) => setDeletePluginData(checked === true)}
        />
        <span className="space-y-0.5">
          <span className="block">{tr('同时删除插件数据（设置、密钥和存储数据）')}</span>
          <span className="block text-muted-foreground">{tr('不勾选则保留，重新安装同 id 插件后可继续使用。')}</span>
        </span>
      </label>
    </ConfirmDeleteDialog>
  )

  if (configPlugin) {
    const runtime = data?.runtimeStatus?.[configPlugin.id]
    const configDeps = Object.entries(configPlugin.manifest.dependencies ?? {})
    if (sectionView) {
      const sectionItems = configSections.find(([key]) => key === sectionView)?.[1]
      if (sectionItems) {
        return (
          <section className="min-w-0 space-y-4" aria-busy={busy || undefined}>
            <SettingsInlineSubpageHeader
              title={sectionView}
              backLabel={tr('返回 {name}', {
                name: pluginNameOf(configPlugin.manifest.i18n, configPlugin.name)
              })}
              onBack={backFromSection}
            />
            <SettingsGroup footer={tr('保存后立即生效。')}>
              <PluginSettingsForm
                key={`${configPlugin.id}:${sectionView}`}
                settings={configSettings}
                filter={(item) =>
                  !isSettingTakenOver(item.id, settingsReplacement) &&
                  (item.section?.trim() || tr('常规设置')) === sectionView
                }
                onSave={(patch) => saveSettings(configPlugin.id, patch)}
                pluginId={configPlugin.id}
                api={api}
              />
            </SettingsGroup>
          </section>
        )
      }
    }
    return (
      <>
      <section className="min-w-0 space-y-4" aria-busy={busy || undefined}>
        <SettingsInlineSubpageHeader
          title={pluginNameOf(configPlugin.manifest.i18n, configPlugin.name)}
          backLabel={tr('返回插件列表')}
          onBack={backFromDetail}
        />
        <SettingsGroup>
          <SettingsRow
            title={
              <span className="flex flex-wrap items-center gap-1.5">
                <span className="break-words">
                  {pluginNameOf(configPlugin.manifest.i18n, configPlugin.name)}
                </span>
                <span className="shrink-0 font-mono text-xs font-normal text-muted-foreground">
                  v{configPlugin.manifest.version}
                </span>
                {configFromConfig && (
                  <Badge variant="outline" className="h-5 shrink-0 px-1.5 text-[0.625rem] text-muted-foreground">
                    {tr('plugins.yml 停用')}
                  </Badge>
                )}
              </span>
            }
            value={renderUpdateAction(configPlugin.id)}
            description={
              pluginDescOf(configPlugin.manifest.i18n, configPlugin.manifest.description) ??
              configPlugin.file
            }
          />
          {configTags.length > 0 && (
            <SettingsRow
              title={tr('标签')}
              value={
                <span className="flex flex-wrap justify-end gap-1">
                  {configTags.map((tag) => (
                    <Badge
                      key={tag}
                      variant="outline"
                      className="h-4 px-1.5 text-[0.625rem] font-normal text-muted-foreground"
                    >
                      {tag}
                    </Badge>
                  ))}
                </span>
              }
            />
          )}
          <SettingsSwitchRow
            id="plugin-detail-enabled"
            title={tr('启用插件')}
            description={tr('停用后它的工具、提示词与钩子都不再生效。')}
            checked={configEnabled}
            disabled={busyIds.includes(configPlugin.id)}
            onCheckedChange={(next) => void toggle(configPlugin.id, next)}
          />
          {configHasActivity && (
            <SettingsSwitchRow
              id="plugin-detail-activity"
              title={tr('显示在活动栏')}
              checked={configShowInActivityBar}
              disabled={busyIds.includes(configPlugin.id)}
              onCheckedChange={(next) => void toggleActivity(configPlugin.id, next)}
            />
          )}
        </SettingsGroup>

        {runtime && (
          <SettingsGroup title={tr('插件运行状态')}>
            <SettingsRow title={`${configPlugin.manifest.runtime ?? 'process'} · ${runtimeLabel(runtime)}`}
              description={configPlugin.manifest.activationEvents?.join(' · ') || configPlugin.id}
              value={<Button size="xs" variant="outline" disabled={loading || busy} onClick={() => void load()}>{tr('刷新')}</Button>} />
            {runtime.mountMs !== undefined && <SettingsRow title={tr('挂载耗时')} value={`${runtime.mountMs} ms`} />}
            {runtime.started !== undefined && <SettingsRow title={tr('运行时长')} value={`${Math.max(0, Math.floor((Date.now() - runtime.started) / 1000))} s`} />}
            {runtime.rss !== undefined && <SettingsRow title={tr('插件进程内存')} value={`${(runtime.rss / 1048576).toFixed(1)} MiB`} />}
            <SettingsRow title={tr('RPC 调用 / 失败 / 进行中')} value={`${runtime.calls} / ${runtime.failures} / ${runtime.active}`} />
            {runtime.lastMs !== undefined && <SettingsRow title={tr('最近一次 RPC 耗时')} value={`${runtime.lastMs} ms`} />}
            {configPlugin.enabled && <SettingsRow title={tr('重启插件')} description={tr('将中断该插件的任务和连接，不影响其他插件。')}
              value={<Button variant="outline" size="xs" disabled={busy || !!restartingId} onClick={() => void restart(configPlugin.id)}>
                {restartingId === configPlugin.id ? tr('重启中…') : tr('重启插件')}
              </Button>} />}
          </SettingsGroup>
        )}

        {api && <PluginDiagnosticsPanel key={configPlugin.id} api={api} pluginId={configPlugin.id} copy={copyText} />}
        <SpeechProviderTest api={api} pluginId={configPlugin.id} />
        <TtsProviderTest api={api} pluginId={configPlugin.id} />
        {configPlugin.enabled && settingsPanels}

        {configSections.length > 0 && (
          <SettingsGroup title={tr('设置')} footer={tr('每个分组独立一页，避免一屏塞满所有表单项。')}>
            {configSections.map(([key, items]) => (
              <SettingsRow
                key={key}
                title={key}
                value={tr('{count} 项', { count: items.length })}
                onClick={() => openSection(configPlugin, key)}
              />
            ))}
          </SettingsGroup>
        )}

        {configDeps.length > 0 && (
          <SettingsGroup title={tr('npm 依赖')}>
            {configDeps.map(([name, range]) => (
              <SettingsRow
                key={name}
                title={<span className="font-mono text-xs break-all">{name}</span>}
                value={range}
              />
            ))}
          </SettingsGroup>
        )}

        {api && configPlugin.manifest.dataTransfer?.length ? (
          <PluginDataTransferSection
            key={`transfer:${configPlugin.id}`}
            api={api}
            pluginId={configPlugin.id}
            pluginEnabled={configPlugin.enabled}
            declarations={configPlugin.manifest.dataTransfer}
            i18n={configPlugin.manifest.i18n}
          />
        ) : null}

        <SettingsGroup title={tr('存储与卸载')}>
          <SettingsRow
            title={tr('插件目录')}
            description={configPlugin.dir}
            trailing={
              <span className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  aria-label={tr('复制插件目录 {dir}', { dir: configPlugin.dir })}
                  title={tr('复制插件目录路径')}
                  className="rounded p-1 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                  onClick={() => void copyText(configPlugin.dir, tr('插件目录'))}
                >
                  <Copy className="size-3.5" />
                </button>
                {!mobileHost && (
                  <button
                    type="button"
                    aria-label={tr('在文件管理器中打开插件目录 {dir}', { dir: configPlugin.dir })}
                    title={tr('打开插件目录')}
                    className="rounded p-1 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                    onClick={() => openDir(configPlugin.dir)}
                  >
                    <FolderOpen className="size-3.5" />
                  </button>
                )}
              </span>
            }
          />
          <SettingsActionRow
            title={tr('清除数据')}
            description={tr('选择清除插件的设置值、密钥与凭据或存储数据，不卸载插件。')}
            destructive
            disabled={busy || !ready}
            onClick={() => setClearDataOpen(true)}
          />
          <SettingsActionRow
            title={
              uninstallingIds.includes(configPlugin.id) ? (
                <span className="inline-flex items-center gap-1.5">
                  <Loader2 className="size-3.5 animate-spin" />
                  {tr('正在卸载…')}
                </span>
              ) : (
                tr('卸载插件')
              )
            }
            description={tr('删除插件文件和启停记录；设置、密钥及存储数据默认保留。')}
            destructive
            disabled={busyIds.includes(configPlugin.id)}
            onClick={() => {
              setDeletePluginData(false)
              setPendingUninstall(configPlugin.id)
            }}
          />
        </SettingsGroup>
      </section>
      <PluginClearDataDialog
        key={configPlugin.id}
        open={clearDataOpen}
        pluginName={pluginNameOf(configPlugin.manifest.i18n, configPlugin.name)}
        onOpenChange={setClearDataOpen}
        onConfirm={(categories, report) => clearData(configPlugin.id, categories, report)}
      />
      {uninstallConfirmDialog}
      {installConfirmDialog}
      {installTaskDialog}
      </>
    )
  }

  const openInstallDirectory = (): void => {
    installInputRef.current?.click()
  }
  const openInstallZip = (): void => {
    installZipInputRef.current?.click()
  }
  /** 与「已配置 Agents」组名右侧一致的纯图标按钮规格 */
  const iconActionClass =
    'flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-primary-soft hover:text-foreground disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring'
  const refreshPlugins = (): void => {
    // 手放进去的插件也要立刻出现在图标栏：清单和界面清单是两份缓存
    refreshSurfaces()
    void load()
    void loadCatalog()
    void loadOnlineCatalog(true)
  }
  const installDisabled = loading || !ready || installing
  const installMenuContent = (
    <DropdownMenuContent align="end" className="min-w-44">
      <DropdownMenuItem disabled={installDisabled} onClick={openCatalogDialog}>
        <Package />
        {tr('从插件库安装')}
      </DropdownMenuItem>
      <DropdownMenuItem disabled={installDisabled} onClick={() => setGitOpen(true)}>
        <GitBranch />
        {tr('从 Git 仓库安装')}
      </DropdownMenuItem>
      <DropdownMenuItem
        disabled={installDisabled}
        onClick={openInstallDirectory}
      >
        <FolderOpen />
        {tr('从文件夹安装')}
      </DropdownMenuItem>
      <DropdownMenuItem
        disabled={installDisabled}
        onClick={openInstallZip}
      >
        <FileArchive />
        {tr('从压缩包安装')}
      </DropdownMenuItem>
    </DropdownMenuContent>
  )
  const installMenu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={tr('安装插件')}
          title={tr('安装插件')}
          disabled={installDisabled}
          className={iconActionClass}
        >
          {installing ? <Loader2 className="size-3.5 animate-spin" /> : <Upload className="size-3.5" />}
        </button>
      </DropdownMenuTrigger>
      {installMenuContent}
    </DropdownMenu>
  )
  /** 手机公共顶栏右侧操作：刷新在左、安装在右（与顶栏返回键同一颗液态玻璃按钮规格） */
  const headerGlassBtnClass =
    'flex min-h-10 min-w-10 shrink-0 items-center justify-center p-0 text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring'
  // 与 NumberField 的自绘调节按钮保持一致，不使用浏览器主题下的原生搜索清除图标。
  const searchClearClass =
    'absolute inset-y-0.5 right-0.5 flex w-5 items-center justify-center rounded-sm text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring'
  const searchField = (
    <>
      <Input
        ref={pluginSearchRef}
        type="search"
        name="plugin-search"
        variant="muted"
        value={keyword}
        onChange={(e) => setKeyword(e.target.value)}
        placeholder={tr('搜索插件（名字 / 路径）…')}
        aria-label={tr('搜索插件')}
        autoComplete="off"
        data-lpignore="true"
        data-1p-ignore="true"
        data-form-type="other"
        className="h-8 pl-7 pr-7 text-xs [&::-webkit-search-cancel-button]:appearance-none"
      />
      {keyword.length > 0 && (
        <button
          type="button"
          aria-label={tr('清除搜索')}
          title={tr('清除搜索')}
          className={searchClearClass}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            setKeyword('')
            pluginSearchRef.current?.focus()
          }}
        >
          <X className="size-3" strokeWidth={2.5} aria-hidden="true" />
        </button>
      )}
    </>
  )

  /** 标签徽章（列表卡片与详情页共用） */
  const renderTagBadges = (tags: string[]): React.ReactNode => (
    <div className="flex flex-wrap gap-1">
      {tags.map((tag) => (
        <Badge
          key={tag}
          variant="outline"
          className="h-4 px-1.5 text-[0.625rem] font-normal text-muted-foreground"
        >
          {tag}
        </Badge>
      ))}
    </div>
  )

  /** 手机端插件行 */
  const renderMobilePluginRow = (plugin: PluginDescriptor): React.ReactNode => {
    const enabled = !disabled.includes(plugin.id)
    const fromConfig = !plugin.enabled && enabled
    const pluginIcon = plugin.manifest.icon
    const pluginName = pluginNameOf(plugin.manifest.i18n, plugin.name)
    const desc = pluginDescOf(plugin.manifest.i18n, plugin.manifest.description)
    const tags = pluginTagsOf(plugin)
    return (
      <div
        key={plugin.id}
        onClick={() => {
          returnFocusPluginRef.current = plugin.id
          openPlugin(plugin)
        }}
        className="flex min-w-0 cursor-pointer items-center gap-3 px-3.5 py-2.5 transition-colors active:bg-primary-soft"
      >
        {pluginIcon ? (
          <img
            src={pluginIcon}
            alt=""
            aria-hidden
            className="size-10 shrink-0 rounded-lg object-contain"
          />
        ) : (
          <div className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-border/60 bg-muted/40">
            <Puzzle className="size-5 text-muted-foreground" />
          </div>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="min-w-0 truncate text-sm text-foreground" title={pluginName}>
              {pluginName}
            </span>
            {fromConfig && (
              <Badge
                variant="outline"
                className="h-5 shrink-0 px-1.5 text-[0.625rem] text-muted-foreground"
                title={tr('这个插件在 plugins.yml 里被 enabled: false 停用，改这里没用')}
              >
                {tr('plugins.yml 停用')}
              </Badge>
            )}
          </div>
          {desc && (
            <div className="line-clamp-2 text-xs leading-4 text-muted-foreground">{desc}</div>
          )}
          {tags.length > 0 && <div className="mt-1">{renderTagBadges(tags)}</div>}
          <div
            className="truncate text-[0.625rem] text-muted-foreground"
            title={plugin.file}
          >
            {plugin.file}
          </div>
        </div>
        <div
          className="flex shrink-0 items-center gap-1"
          onClick={(event) => event.stopPropagation()}
        >
          {renderUpdateAction(plugin.id)}
          <Switch
            checked={enabled}
            disabled={busyIds.includes(plugin.id)}
            onCheckedChange={(next) => void toggle(plugin.id, next)}
            aria-label={enabled ? tr('停用插件 {name}', { name: pluginName }) : tr('启用插件 {name}', { name: pluginName })}
          />
          <button
            type="button"
            title={uninstallingIds.includes(plugin.id) ? tr('正在卸载…') : tr('卸载（把它的文件从磁盘删掉）')}
            aria-label={
              uninstallingIds.includes(plugin.id)
                ? tr('正在卸载 {name}', { name: pluginName })
                : tr('卸载插件 {name}', { name: pluginName })
            }
            aria-busy={uninstallingIds.includes(plugin.id) || undefined}
            disabled={busyIds.includes(plugin.id)}
            onClick={() => {
              setDeletePluginData(false)
              setPendingUninstall(plugin.id)
            }}
            className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive disabled:cursor-not-allowed disabled:opacity-50"
          >
            {uninstallingIds.includes(plugin.id) ? (
              <Loader2 className="size-3.5 animate-spin text-destructive" />
            ) : (
              <Trash2 className="size-3.5" />
            )}
          </button>
        </div>
      </div>
    )
  }

  /** 桌面端插件卡片 */
  const renderDesktopPluginCard = (plugin: PluginDescriptor): React.ReactNode => {
    const enabled = !disabled.includes(plugin.id)
    // plugins.yml 里写了 enabled:false 的插件：这里管不到它，标出来免得用户
    // 对着一个勾了却又不生效的开关反复点
    const fromConfig = !plugin.enabled && enabled
    // 插件声明的设置项（`plugin.json` 的 `settings`）：可编辑表单（值存服务端、密钥加密）。
    // 插件自定义界面在 `plugin.json` 的 `client` 里声明，由前端 bundle 渲染。
    const decl = data?.ui[plugin.id]
    const declSettings = decl?.settings ?? []
    // 插件图标（data URI）：清单里静态声明的 `plugin.json` `icon`（发现时已转成 data URI）。
    // 只放行 data:image/*，所以这里当图片源用即可（**绝不**把声明内容拼进 DOM）
    const pluginIcon = plugin.manifest.icon
    const pluginName = pluginNameOf(plugin.manifest.i18n, plugin.name)
    const tags = pluginTagsOf(plugin)
    return (
      <div
        key={plugin.id}
        // `min-w-0`：栅格项默认 `min-width:auto`，那条长路径会把格子撑破（两列时尤其明显）。
        // 整张卡片点击进插件设置；开关、配置、卸载、复制路径各自 stopPropagation。
        onClick={() => {
          returnFocusPluginRef.current = plugin.id
          openPlugin(plugin)
        }}
        className="flex min-w-0 cursor-pointer items-center gap-3 rounded-md border border-border/60 bg-card px-3 py-2.5 transition-colors hover:bg-primary-soft/40"
      >
        {/* 40px：24px 时 logo 里的细节根本看不出来（插件作者找的图等于白画）。
            `object-contain` 让非正方形（常见的横版 logo）不被拉变形；
            没声明图标时给**同尺寸**占位，免得有图标与没图标的两行文字左边界错开。 */}
        {pluginIcon ? (
          <img
            src={pluginIcon}
            alt=""
            aria-hidden
            className="size-10 shrink-0 rounded-lg object-contain"
          />
        ) : (
          <div className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-border/60 bg-muted/40">
            <Puzzle className="size-5 text-muted-foreground" />
          </div>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="min-w-0 truncate text-sm text-foreground" title={pluginName}>
                {pluginName}
              </span>
              <span className="shrink-0 font-mono text-[0.625rem] text-muted-foreground">
                v{plugin.manifest.version}
              </span>
              {fromConfig && (
                <Badge
                  variant="outline"
                  className="h-5 shrink-0 px-1.5 text-[0.625rem] text-muted-foreground"
                  title={tr('这个插件在 plugins.yml 里被 enabled: false 停用，改这里没用')}
                >
                  {tr('plugins.yml 停用')}
                </Badge>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-1.5" onClick={(event) => event.stopPropagation()}>
              {renderUpdateAction(plugin.id)}
              <Switch
                checked={enabled}
                disabled={busyIds.includes(plugin.id)}
                onCheckedChange={(next) => void toggle(plugin.id, next)}
                aria-label={enabled ? tr('停用插件 {name}', { name: pluginName }) : tr('启用插件 {name}', { name: pluginName })}
              />
            </div>
          </div>

          {data?.runtimeStatus?.[plugin.id] && (
            <div className="text-xs text-muted-foreground">
              {plugin.manifest.runtime ?? 'process'} · {runtimeLabel(data.runtimeStatus[plugin.id])}
            </div>
          )}
          {tags.length > 0 && <div className="mt-1">{renderTagBadges(tags)}</div>}
          {/* 路径 + 同一行右侧三个同规格图标：复制位置、配置、卸载 */}
          <div className="flex min-w-0 items-center gap-1">
            <span
              className="min-w-0 flex-1 truncate font-mono text-[0.625rem] text-muted-foreground"
              title={plugin.file}
            >
              {plugin.file}
            </span>
            <div
              className="flex shrink-0 items-center gap-0.5"
              onClick={(event) => event.stopPropagation()}
            >
              <button
                type="button"
                aria-label={tr('复制插件路径 {name}', { name: pluginName })}
                title={tr('复制插件目录路径')}
                className="rounded p-1 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                onClick={() => void copyText(plugin.file, tr('插件路径'))}
              >
                <Copy className="size-3.5" />
              </button>
              {declSettings.length > 0 && (
                <button
                  type="button"
                  title={tr('配置')}
                  aria-label={tr('配置')}
                  data-plugin-config={plugin.id}
                  onClick={() => {
                    returnFocusPluginRef.current = plugin.id
                    openPlugin(plugin)
                  }}
                  className="rounded p-1 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                >
                  <SlidersHorizontal className="size-3.5" />
                </button>
              )}
              <button
                type="button"
                title={uninstallingIds.includes(plugin.id) ? tr('正在卸载…') : tr('卸载（把它的文件从磁盘删掉）')}
                aria-label={
                  uninstallingIds.includes(plugin.id)
                    ? tr('正在卸载 {name}', { name: pluginName })
                    : tr('卸载插件 {name}', { name: pluginName })
                }
                aria-busy={uninstallingIds.includes(plugin.id) || undefined}
                disabled={busyIds.includes(plugin.id)}
                onClick={() => {
                  setDeletePluginData(false)
                  setPendingUninstall(plugin.id)
                }}
                className="rounded p-1 text-muted-foreground transition-colors hover:bg-secondary hover:text-destructive disabled:cursor-not-allowed"
              >
                {uninstallingIds.includes(plugin.id) ? (
                  <Loader2 className="size-3.5 animate-spin text-destructive" />
                ) : (
                  <Trash2 className="size-3.5" />
                )}
              </button>
            </div>
          </div>
        </div>
      </div>
    )
  }

  /** 插件库条目卡片（平铺与分组共用）：在线条目复用 Git 安装确认与后台任务 */
  const renderCatalogCard = (item: PluginCatalogItem, online = false): React.ReactNode => (
    <li
      key={item.id}
      className="flex min-w-0 items-start gap-3 rounded-lg border border-border/60 bg-card p-3.5"
    >
      {item.icon ? (
        <img
          src={item.icon}
          alt=""
          className="size-10 shrink-0 rounded-lg object-contain"
        />
      ) : (
        <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted">
          <Puzzle className="size-5 text-muted-foreground" />
        </span>
      )}
      <div className="min-w-0 flex-1 space-y-1">
        {/* 名字不截断：版本标签独占换行也不挤占标题宽度 */}
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
          <span
            className="min-w-0 break-words text-sm font-medium text-foreground"
            title={pluginNameOf(item.i18n, item.name)}
          >
            {pluginNameOf(item.i18n, item.name)}
          </span>
          {item.version && (
            <span className="shrink-0 text-[0.625rem] text-muted-foreground">{item.updateAvailable && item.installedVersion ? `v${item.installedVersion} → ` : ''}v{item.version}</span>
          )}
        </div>
        <p
          className="line-clamp-2 text-xs leading-4 text-muted-foreground"
          title={pluginDescOf(item.i18n, item.description) || item.id}
        >
          {pluginDescOf(item.i18n, item.description) || item.id}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <Button
          size="sm"
          variant={item.installed ? 'outline' : 'secondary'}
          className="shrink-0"
          disabled={(item.installed && !item.updateAvailable) || busy || !ready}
          onClick={() => selectCatalogPlugin(item, online)}
        >
          {item.updateAvailable ? tr('更新') : item.installed ? tr('已安装') : tr('安装')}
        </Button>
      </div>
    </li>
  )

  return (
    /* `@container`：下面插件列表的列数按**这个面板自己的宽度**算，不看视口（理由见列表那段） */
    <div ref={listRef} className={cn('@container space-y-3', className)}>
      {/* 设置页（inlineSettings）里外层已经有分组标题，不再重复一段孤立的说明文字 */}
      {!inlineSettings && (
        <p className="text-xs leading-4 text-muted-foreground">{tr(copy.intro)}</p>
      )}

      {/* 选本地插件目录：隐藏 input 常挂树上、靠 ref 触发（每次新建 input 在 Safari
          上会掉权限，见 FilesPanel 那处的同款注释）。`webkitdirectory` 让浏览器
          只允许选目录，`multiple` 保证整个目录的文件都进 FileList。 */}
      <input
        ref={installInputRef}
        type="file"
        multiple
        {...({ webkitdirectory: '', directory: '' } as InputHTMLAttributes<HTMLInputElement>)}
        className="hidden"
        onChange={(e) => {
          // 先拷成数组再清空 value：`e.target.files` 是 live FileList，清空 value 会把它一起清掉
          const picked = e.target.files ? Array.from(e.target.files) : []
          // 清空 value：同一个目录连选两次也要再触发一次 change
          e.target.value = ''
          if (!picked.length) return
          const prepared = prepareDirectoryEntries(picked)
          if (!prepared) {
            toast.error(tr('这个目录里没有可安装的文件'))
            return
          }
          const rootName = prepared.rootName || tr('插件')
          const entries = prepared.entries
          setPendingInstall({ kind: 'directory', rootName, entries, preview: { name: rootName } })
          // 读完 plugin.json / 图标后补全卡片；期间用户已关掉弹窗或换了目录就丢弃这次结果
          void parseManifestPreview(async (path) => {
            const entry = entries.find((item) => item.path === path)
            return entry ? new Uint8Array(await entry.file.arrayBuffer()) : undefined
          }, rootName)
            .catch(() => ({ name: rootName }))
            .then((preview) => {
              setPendingInstall((current) =>
                current?.kind === 'directory' && current.entries === entries
                  ? { ...current, preview }
                  : current
              )
            })
        }}
      />
      <input
        ref={installZipInputRef}
        type="file"
        accept=".zip,application/zip"
        className="hidden"
        onChange={(e) => {
          const archive = e.target.files?.[0]
          e.target.value = ''
          if (!archive) return
          if (archive.size > MAX_PLUGIN_PACKAGE_BYTES) {
            const maxMb = Math.round(MAX_PLUGIN_PACKAGE_BYTES / 1024 / 1024)
            toast.error(tr('插件包太大：超过 {size}MB 上限', { size: maxMb }))
            return
          }
          const zipName = archive.name.replace(/\.zip$/i, '') || tr('插件')
          setPendingInstall({ kind: 'zip', archive, preview: { name: zipName } })
          void previewZip(archive, zipName).then((preview) => {
            setPendingInstall((current) =>
              current?.kind === 'zip' && current.archive === archive
                ? { ...current, preview }
                : current
            )
          })
        }}
      />

      {mobileHost && (
        <SettingsPageHeaderPortal side="right">
          <LiquidGlassButton
            tone="contrast"
            className={headerGlassBtnClass}
            aria-label={tr('刷新')}
            title={tr('刷新')}
            disabled={loading || checkingUpdates || !ready || installing}
            onClick={refreshPlugins}
          >
            {loading || checkingUpdates ? <Loader2 className="size-5 animate-spin" /> : <RotateCw className="size-5" />}
          </LiquidGlassButton>
          {hasTags && (
            <LiquidGlassButton
              tone="contrast"
              className={headerGlassBtnClass}
              aria-label={tr('按标签分组')}
              title={tr('按标签分组')}
              aria-pressed={groupByTagPref}
              onClick={() => setGroupByTag(!groupByTagPref)}
            >
              <Tags className="size-5" />
            </LiquidGlassButton>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <LiquidGlassButton
                tone="contrast"
                className={headerGlassBtnClass}
                aria-label={tr('安装插件')}
                title={tr('安装插件')}
                disabled={installDisabled}
              >
                {installing ? <Loader2 className="size-5 animate-spin" /> : <Plus className="size-5" />}
              </LiquidGlassButton>
            </DropdownMenuTrigger>
            {installMenuContent}
          </DropdownMenu>
        </SettingsPageHeaderPortal>
      )}

      {!mobileHost && (
        <div className="flex items-center justify-between gap-2 px-1">
          <h3 className="text-xs font-medium text-muted-foreground">
            {tr('已安装插件')} <span className="font-normal">({plugins.length})</span>
          </h3>
          <div className="flex shrink-0 items-center gap-1">
            {updateAllAction}
            {hasTags && (
              <button
                type="button"
                aria-label={tr('按标签分组')}
                title={tr('按标签分组')}
                aria-pressed={groupByTagPref}
                onClick={() => setGroupByTag(!groupByTagPref)}
                className={iconActionClass}
              >
                <Tags className="size-3.5" />
              </button>
            )}
            {installMenu}
            <button
              type="button"
              aria-label={tr('刷新')}
              title={tr('刷新')}
              disabled={loading || checkingUpdates || !ready || installing}
              onClick={refreshPlugins}
              className={iconActionClass}
            >
              {loading || checkingUpdates ? <Loader2 className="size-3.5 animate-spin" /> : <RotateCw className="size-3.5" />}
            </button>
            <button
              type="button"
              aria-label={tr('打开安装位置')}
              title={tr('打开安装位置')}
              disabled={!ready || !installDir}
              onClick={() => {
                if (installDir) openDir(installDir)
              }}
              className={iconActionClass}
            >
              <FolderOpen className="size-3.5" />
            </button>
          </div>
        </div>
      )}

      {(catalogError || onlineError) && (
        <p role="alert" className="text-xs text-muted-foreground">{tr('部分插件库读取失败，更新列表可能不完整。请刷新重试。')}</p>
      )}

      {/* 首屏加载：列表区给一个明确的加载态，别让用户对着一片空白以为「没有插件」 */}
      {pending && roots.length === 0 && (
        <div
          role="status"
          className="flex items-center justify-center gap-2 rounded-md border border-border/60 bg-card px-3 py-10 text-xs text-muted-foreground"
        >
          <Loader2 className="size-3.5 animate-spin" />
          {tr('正在加载插件…')}
        </div>
      )}

      {/* 加载 / 校验失败的插件：**必须显式提示**。写错形状（如把 execute 写成 handler）的
          插件会让模型调用后永远停在「执行中」，只靠日志排查太费劲。 */}
      {errors.length > 0 && (
        <div className="rounded-md border border-destructive/50 bg-destructive/5 px-3 py-2">
          <div className="text-xs font-medium text-destructive">
            {tr('{count} 个插件没通过加载 / 校验，当前不会生效', { count: errors.length })}
          </div>
          <ul className="mt-1 space-y-1">
            {errors.map((err) => (
              <li
                key={err}
                className="text-[0.625rem] leading-4 break-words text-muted-foreground"
                title={err}
              >
                {err}
              </li>
            ))}
          </ul>
        </div>
      )}

      {mobileHost ? (
        plugins.length > 0 && (
          /* 与技能列表一致：分组标题 + 一张圆角卡片，搜索框和列表行都放在卡片里 */
          <SettingsGroup title={`${tr('已安装插件')} (${plugins.length})`} action={updateAllAction}>
            <div className="relative px-3.5 pt-3">
              <Search className="pointer-events-none absolute left-6 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              {searchField}
            </div>

            <div className="pt-1">
              {groupByTag
                ? tagGroups.map((group) => (
                    <div key={group.tag ?? '__untagged__'}>
                      <div className="flex items-center gap-1.5 px-3.5 pb-1 pt-2">
                        <span className="text-[0.625rem] font-medium text-muted-foreground">
                          {group.tag ?? tr('未分组')}
                        </span>
                        <span className="text-[0.625rem] text-muted-foreground">
                          {tr('{count} 个', { count: group.plugins.length })}
                        </span>
                      </div>
                      {group.plugins.map(renderMobilePluginRow)}
                    </div>
                  ))
                : shown.map(renderMobilePluginRow)}
            </div>
            {shown.length === 0 && (
              <p className="px-3.5 py-6 text-center text-xs text-muted-foreground">
                {tr('没有匹配「{keyword}」的插件。', { keyword: keyword.trim() })}
              </p>
            )}
          </SettingsGroup>
        )
      ) : (
        <>
      {plugins.length > 1 && (
        <div className="flex items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            {/* `type="search"`：Chrome 的自动填充/密码管理器只认文本输入框，搜索框用
                search 类型能从源头避免被回填（回填会触发 onChange，把插件列表筛空）。
                `name` + 各类密码管理器的忽略标记再兜一层。 */}
            {searchField}
          </div>
        </div>
      )}

      {/*
        **列数按容器自己的宽度算，不按视口**（`@container` + `auto-fill`）。

        这块面板同时活在两个宽度差很多的地方：设置页（内容区很宽）与项目「更多 → 插件」
        弹窗（`sm:max-w-2xl`，可用宽度只有 ~40rem）；再加上主区域面板本身可以拖宽拖窄。
        用 `sm:grid-cols-2` 那种视口断点，窄面板 + 宽屏幕就会排出两列挤成「Fiz…」的卡片。

        `minmax(min(100%,20rem),1fr)`：一格至少 20rem 才好放下「图标 + 名字/路径 + 开关」；
        外层那个 `min(100%, …)` 是给比 20rem 还窄的容器（手机弹窗）兜底 —— 少了它，轨道
        撑在 20rem 不动，容器一窄就横向溢出。`auto-fill` 按可用宽度自动决定一行几格，
        不必再为「2 格 / 3 格」写死断点。
      */}
      {groupByTag ? (
        <div className="space-y-4">
          {tagGroups.map((group) => (
            <section key={group.tag ?? '__untagged__'} className="space-y-2">
              <div className="flex items-center gap-1.5 px-1">
                <h4 className="text-xs font-medium text-muted-foreground">
                  {group.tag ?? tr('未分组')}
                </h4>
                <span className="text-[0.625rem] text-muted-foreground">
                  {tr('{count} 个', { count: group.plugins.length })}
                </span>
              </div>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,20rem),1fr))] gap-2">
                {group.plugins.map(renderDesktopPluginCard)}
              </div>
            </section>
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,20rem),1fr))] gap-2">
          {shown.map(renderDesktopPluginCard)}
        </div>
      )}

      {plugins.length > 0 && shown.length === 0 && (
        <p className="rounded-md border border-dashed border-border px-3 py-6 text-center text-xs text-muted-foreground">
          {tr('没有匹配「{keyword}」的插件。', { keyword: keyword.trim() })}
        </p>
      )}
        </>
      )}

      {!pending && !loading && !loadError && plugins.length === 0 && (
        <p className="rounded-md border border-dashed border-border px-3 py-6 text-center text-xs text-muted-foreground">
          {tr(copy.empty)}
        </p>
      )}
      {loadError && !data && (
        <p className="rounded-md border border-dashed border-border px-3 py-6 text-center text-xs text-muted-foreground">
          {tr('读取插件失败：{error}', { error: loadError })}
        </p>
      )}

      <Dialog open={gitOpen} onOpenChange={(open) => { if (!open) void closeGitDialog() }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{tr('从 Git 仓库安装')}</DialogTitle>
            <DialogDescription id={`${gitUrlId}-hint`}>
              {tr('使用公开仓库的 HTTPS 地址。默认分支根目录须包含 plugin.json。')}
            </DialogDescription>
          </DialogHeader>
          <form className="space-y-4" method="post" onSubmit={(event) => {
            event.preventDefault()
            const url = (event.currentTarget.elements.namedItem('url') as HTMLInputElement).value.trim()
            void checkGitPlugin(url)
          }}>
            <div className="space-y-2">
              <label className="text-sm font-medium" htmlFor={gitUrlId}>{tr('仓库地址')}</label>
              <Input id={gitUrlId} variant="muted" name="url" type="url" required pattern="https://.+" disabled={gitChecking}
                aria-describedby={`${gitUrlId}-hint`} autoCapitalize="none" autoCorrect="off" spellCheck={false}
                placeholder="https://github.com/owner/plugin.git" />
            </div>
            {gitChecking && <p role="status" className="text-xs text-muted-foreground">{tr('正在克隆仓库并检测插件信息，不会安装或执行插件…')}</p>}
            {gitCheckError && <p role="alert" className="break-words text-xs text-destructive">{gitCheckError}</p>}
            <DialogFooter>
              <SpinnerButton type="button" variant="ghost" loading={gitCancelling} spinnerClassName="motion-reduce:animate-none" onClick={() => void closeGitDialog()}>{gitCancelling ? tr('正在取消…') : tr('取消')}</SpinnerButton>
              <SpinnerButton type="submit" loading={gitChecking} spinnerClassName="motion-reduce:animate-none" disabled={installing}>{gitChecking ? tr('检测中…') : tr('检测插件')}</SpinnerButton>
            </DialogFooter>
          </form>
        </DialogContent>
        {gitOpen ? installConfirmDialog : null}
      </Dialog>

      <Dialog
        open={catalogOpen}
        onOpenChange={(open) => {
          setCatalogOpen(open)
          if (!open) setCatalogError(null)
        }}
      >
        <DialogContent className="flex h-[70vh] w-[calc(100%-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[min(56rem,calc(100%-2rem))]">
          <DialogHeader className="shrink-0 px-4 pt-4 pb-3 pr-12">
            <DialogTitle>{tr('从插件库安装')}</DialogTitle>
            <DialogDescription>
              {catalogTab === 'online'
                ? tr('列出 fizz-plugins 组织分发的插件，选中后从 GitHub 安装到本机并启用。')
                : tr('列出随产品分发的 plugins 目录里的插件，选中后才会安装到本机并启用。')}
            </DialogDescription>
          </DialogHeader>
          <div className="flex shrink-0 flex-wrap items-center gap-2 px-4 py-1.5">
            <SegmentedToggle
              value={catalogTab}
              onChange={setCatalogTab}
              options={[
                { value: 'bundled', label: tr('随包插件') },
                { value: 'online', label: tr('在线插件') }
              ]}
            />
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                ref={catalogSearchRef}
                type="search"
                variant="muted"
                value={catalogKeyword}
                onChange={(e) => setCatalogKeyword(e.target.value)}
                placeholder={tr('搜索插件（名字 / 描述）…')}
                aria-label={tr('搜索插件')}
                autoComplete="off"
                className="h-8 pl-8 pr-7 text-xs [&::-webkit-search-cancel-button]:appearance-none"
              />
              {catalogKeyword.length > 0 && (
                <button
                  type="button"
                  aria-label={tr('清除搜索')}
                  title={tr('清除搜索')}
                  className={searchClearClass}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    setCatalogKeyword('')
                    catalogSearchRef.current?.focus()
                  }}
                >
                  <X className="size-3" strokeWidth={2.5} aria-hidden="true" />
                </button>
              )}
            </div>
            {catalogHasTags && (
              <Button
                type="button"
                size="icon-sm"
                variant="bare"
                aria-pressed={groupByTagPref}
                title={tr('按标签分组')}
                aria-label={tr('按标签分组')}
                onClick={() => setGroupByTag(!groupByTagPref)}
              >
                <Tags className="size-3.5" />
              </Button>
            )}
            {catalogTab === 'online' && (
              <Button
                type="button"
                size="icon-sm"
                variant="bare"
                disabled={onlineLoading || onlineRefreshing}
                title={tr('刷新在线插件列表')}
                aria-label={tr('刷新在线插件列表')}
                onClick={() => void loadOnlineCatalog(true)}
              >
                <RotateCw className={cn('size-3.5', onlineRefreshing && 'animate-spin')} />
              </Button>
            )}
            <Button
              type="button"
              size="icon-sm"
              variant="bare"
              title={tr('获取更多插件')}
              aria-label={tr('获取更多插件')}
              onClick={() => { void openExternal(PLUGIN_ORG_URL) }}
            >
              <ExternalLink className="size-3.5" />
            </Button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-4">
            {(catalogTab === 'online' ? onlineLoading && !onlineItems : catalogLoading && !catalogItems) ? (
              <div className="flex items-center justify-center gap-2 py-10 text-xs text-muted-foreground">
                <Loader2 className="size-3.5 animate-spin" />
                {catalogTab === 'online' ? tr('正在加载在线插件…') : tr('正在加载插件库…')}
              </div>
            ) : (catalogTab === 'online' ? onlineError && !onlineItems : catalogError && !catalogItems) ? (
              <div className="space-y-3 py-8 text-center">
                <p className="text-xs text-muted-foreground">
                  {tr(catalogTab === 'online' ? '读取在线插件列表失败：{error}' : '读取插件失败：{error}', {
                    error: (catalogTab === 'online' ? onlineError : catalogError) ?? ''
                  })}
                </p>
                <Button size="sm" variant="outline" onClick={() => void (catalogTab === 'online' ? loadOnlineCatalog() : loadCatalog())}>
                  {tr('重试')}
                </Button>
              </div>
            ) : !activeCatalogItems?.length ? (
              <p className="py-10 text-center text-xs text-muted-foreground">
                {catalogTab === 'online' ? tr('在线插件列表为空') : tr('插件库中没有可安装的插件')}
              </p>
            ) : catalogFiltered.length === 0 ? (
              <p className="py-10 text-center text-xs text-muted-foreground">
                {tr('没有匹配「{keyword}」的插件。', { keyword: catalogKeyword.trim() })}
              </p>
            ) : catalogGroupByTag ? (
              <div className="space-y-4">
                {catalogTagGroups.map((group) => (
                  <section key={group.tag ?? '__untagged__'} className="space-y-2">
                    <div className="flex items-center gap-1.5 px-1">
                      <h4 className="text-xs font-medium text-muted-foreground">
                        {group.tag ?? tr('未分组')}
                      </h4>
                      <span className="text-[0.625rem] text-muted-foreground">
                        {tr('{count} 个', { count: group.plugins.length })}
                      </span>
                    </div>
                    {/* 列数按弹窗自身宽度算：每格至少 22rem，才放得下图标 + 完整名字/版本 + 安装按钮 */}
                    <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,22rem),1fr))] gap-2.5">
                      {group.plugins.map((item) => renderCatalogCard(item, catalogTab === 'online'))}
                    </ul>
                  </section>
                ))}
              </div>
            ) : (
              <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,22rem),1fr))] gap-2.5">
                {catalogFiltered.map((item) => renderCatalogCard(item, catalogTab === 'online'))}
              </ul>
            )}
          </div>
        </DialogContent>
        {/* 安装确认 / 安装过程弹窗挂在选择弹窗的 Root 里（Base UI 的嵌套弹窗）：Esc / 遮罩只关最上层，
            关掉上层弹窗后回到插件库列表 */}
        {catalogOpen ? installConfirmDialog : null}
        {catalogOpen ? updateAllConfirmDialog : null}
        {catalogOpen ? installTaskDialog : null}
      </Dialog>

      {uninstallConfirmDialog}
      {catalogOpen || gitOpen ? null : installConfirmDialog}
      {catalogOpen ? null : updateAllConfirmDialog}
      {catalogOpen ? null : installTaskDialog}
    </div>
  )
}
