/** 会话内的 Chromium 工作台。标签页、控制权和日志由引擎维护，缩放、截图和录制留在面板。 */
'use client'

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject
} from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  ChartNoAxesCombined,
  ChevronDown,
  ChevronUp,
  Circle,
  ClipboardPaste,
  Code,
  Copy,
  Crop,
  Download,
  Ellipsis,
  Expand,
  ExternalLink,
  FileText,
  FolderOpen,
  Globe,
  Hand,
  History,
  Images,
  Languages,
  Link2,
  Loader2,
  Minus,
  Monitor,
  MonitorSmartphone,
  Moon,
  MousePointerSquareDashed,
  Pipette,
  Play,
  Plus,
  Power,
  Quote,
  RotateCw,
  Scaling,
  Shrink,
  Smartphone,
  Search,
  ScanText,
  Sparkles,
  Square,
  Star,
  Sun,
  SunMoon,
  Trash2,
  UserRound,
  Video,
  type LucideIcon,
  X
} from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@fizz/ui/button'
import { Combobox, ComboboxContent, ComboboxInput, ComboboxItem, ComboboxList } from '@fizz/ui/combobox'
import { Input } from '@fizz/ui/input'
import { Separator } from '@fizz/ui/separator'
import { Textarea } from '@fizz/ui/textarea'
import { IconTip } from '@fizz/agent-kit/shared/components/IconTip'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger
} from '@fizz/ui/dropdown-menu'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@fizz/ui/dialog'
import { openExternal } from '@fizz/agent-client/web-host'
import type { BrowserDisplay, BrowserElement, BrowserFrame, BrowserInputEvent, BrowserLog, BrowserSessionState } from '@fizz/workspace/browser-types'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { useAppContext } from '@fizz/agent-kit/shared/hooks/use-app-context'
import { writeClipboard } from '@fizz/agent-kit/shared/lib/clipboard'
import { useAgentStore } from '@fizz/agent-kit/shared/lib/stores/agent-store'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { useConfirm } from '@fizz/agent-kit/shared/components/ConfirmProvider'
import type { ComposerHandle } from './composer-editor'
import type { BrowserSessionHost, RequestBrowser } from './use-browser-session'
import { nextBrowserThemeIntent, type BrowserThemeIntent } from './browser-display'
import {
  addressTarget,
  dataFile,
  historyUrl,
  recordStep,
  saveBlob,
  serviceUrls,
  testScript,
  type Step
} from './browser-utils'
import { BrowserCanvas, type CanvasMode } from './BrowserCanvas'
import { useBrowserBookmarks, toggleBookmark } from './browser-bookmarks'
import { BrowserStatus, BrowserToolbar, IconAction } from './BrowserToolbar'
import { BrowserStart } from './BrowserStart'
import { BrowserGallery } from './BrowserGallery'
import { BrowserFiles, BrowserLogs, DisplayMenu } from './BrowserTools'
import { FloatBar, FloatBarButton } from '@fizz/agent-kit/shared/components/FloatBar'
import MonacoEditor from '@fizz/agent-kit/features/files/MonacoEditor'

interface Props {
  conversationId: string
  /** 绑定的引擎标签 id；null = 占位（浏览器还没启动 / 尚未对账绑定） */
  engineTabId: number | null
  /** 会话共享的浏览器连接宿主（ConversationTab 持有，所有浏览器标签共用） */
  browser: BrowserSessionHost
  workspaceId?: string
  visible: boolean
  onInsert: () => void
  onNewTab: () => void
  sendToAI?: (text: string, started: () => void) => Promise<boolean>
  toolsEnabled: boolean
  enableTools?: () => void
  composerRef: RefObject<ComposerHandle | null>
  services: string[]
  reloadNonce: number
}

function useUrls(key: string) {
  const [urls, setUrls] = useState<string[]>(() => {
    try {
      return (JSON.parse(sessionStorage.getItem(key) || '[]') as string[])
        .map(historyUrl)
        .filter(Boolean)
        .slice(0, 60)
    } catch {
      return []
    }
  })
  useEffect(() => {
    try {
      sessionStorage.setItem(key, JSON.stringify(urls))
    } catch {
      /* 存储禁用时保留内存记录 */
    }
  }, [key, urls])
  return [urls, setUrls] as const
}

export function BrowserPane({
  conversationId,
  engineTabId,
  browser,
  workspaceId,
  visible,
  services,
  composerRef,
  onInsert,
  onNewTab,
  sendToAI,
  toolsEnabled,
  enableTools,
  reloadNonce
}: Props) {
  const tr = useT()
  const { theme: appTheme } = useAppContext()
  const confirm = useConfirm()
  const {
    state: sessionState,
    starting,
    reason,
    send,
    request: requestFor,
    watch,
    subscribeFrame,
    subscribeLogs,
    start: startSession
  } = browser
  const tabState =
    engineTabId === null ? undefined : sessionState?.tabs.find((tab) => tab.id === engineTabId)
  const state = useMemo<BrowserSessionState | undefined>(() => {
    if (!sessionState || !tabState) return undefined
    return {
      ...sessionState,
      activeTab: tabState.id,
      url: tabState.url,
      title: tabState.title,
      loading: tabState.loading,
      canGoBack: tabState.canGoBack,
      canGoForward: tabState.canGoForward,
      viewport: tabState.viewport,
      viewportMode: tabState.viewportMode,
      display: tabState.display,
      // 上传/下载面板只属于当前这颗浏览器标签：其它标签的下载记录不显示、也不触发弹面板
      downloads: sessionState.downloads.filter((item) => item.tab === tabState.id),
      uploadId: tabState.uploadId
    }
  }, [sessionState, tabState])
  const [frame, setFrame] = useState<BrowserFrame>()
  const [logs, setLogs] = useState<BrowserLog[]>([])
  const [agent, setAgent] = useState<BrowserLog>()
  const request = useCallback<RequestBrowser>(
    (command) => requestFor(engineTabId ?? undefined, command),
    [requestFor, engineTabId]
  )
  const start = () => startSession()
  useEffect(() => {
    if (!visible || engineTabId === null) return
    return subscribeFrame(engineTabId, setFrame)
  }, [visible, engineTabId, subscribeFrame])
  useEffect(() => {
    if (!visible) return
    return subscribeLogs(engineTabId, (snapshot) => {
      setLogs(snapshot.logs)
      setAgent(snapshot.agent)
    })
  }, [visible, engineTabId, subscribeLogs])
  useEffect(() => {
    if (!visible || engineTabId === null) return
    watch(engineTabId, true)
    return () => watch(engineTabId, false)
  }, [visible, engineTabId, watch])
  useEffect(() => {
    if (reloadNonce && engineTabId !== null) send({ type: 'reload', tab: engineTabId })
  }, [reloadNonce, engineTabId, send])
  const focusState = useRef(sessionState)
  focusState.current = sessionState
  const hasSessionState = Boolean(sessionState)
  useEffect(() => {
    if (!visible || engineTabId === null) return
    const current = focusState.current
    if (!current || current.control === 'observe' || current.activeTab === engineTabId) return
    void request({ op: 'tab', action: 'select', id: engineTabId })
  }, [visible, engineTabId, request, hasSessionState])
  const themeIntent = useRef<BrowserThemeIntent | null>(null)
  useEffect(() => {
    const next = nextBrowserThemeIntent(themeIntent.current, {
      scope: `${conversationId}:${engineTabId}`, theme: appTheme, visible,
      readOnly: state?.control === 'observe', display: state?.display
    })
    themeIntent.current = next.intent
    if (next.patch) void request({ op: 'display', display: next.patch })
  }, [state, appTheme, request, visible, conversationId, engineTabId])
  const [address, setAddress] = useState('')
  const addressField = useRef<HTMLInputElement>(null)
  const [zoom, setZoom] = useState(0)
  const [max, setMax] = useState(false)
  const [previewMode, setPreviewMode] = useState<'live' | 'snapshot' | null>(null)
  const [previewImages, setPreviewImages] = useState<string[]>([])
  const previewSeq = useRef(0)
  const [mode, setMode] = useState<CanvasMode>('browse')
  const [side, setSide] = useState('')
  const [debug, setDebug] = useState('')
  const [find, setFind] = useState(false)
  const [query, setQuery] = useState('')
  const [shots, setShots] = useState<string[]>([])
  const [regions, setRegions] = useState<string[]>([])
  const [selected, setSelected] = useState<{ element: BrowserElement; image: string }>()
  const [draft, setDraft] = useState('')
  const [intent, setIntent] = useState<'translate' | 'review' | undefined>()
  const [sending, setSending] = useState(false)
  const [clearing, setClearing] = useState(false)
  const [history, setHistory] = useUrls('browser:history:' + conversationId)
  const stars = useBrowserBookmarks()
  const [projects, setProjects] = useState<string[]>([])
  const [recording, setRecording] = useState(false)
  const [steps, setSteps] = useState<Step[]>([])
  const [playing, setPlaying] = useState(false)
  const playback = useRef(0)
  /** 录制/回放悬浮条是否打开（位置与贴边收起由共享的 FloatBar 记在 localStorage） */
  const [recordOpen, setRecordOpen] = useState(false)
  /** 手动编辑过的测试脚本；null = 跟随已录制步骤自动生成 */
  const [customScript, setCustomScript] = useState<string | null>(null)
  const [scriptOpen, setScriptOpen] = useState(false)
  const [scriptDraft, setScriptDraft] = useState('')
  const generatedScript = useMemo(
    () => (state ? testScript(steps, state.display) : ''),
    [state, steps]
  )
  const scriptText = customScript ?? generatedScript
  const url = state?.url ?? ''
  const tab = engineTabId ?? state?.activeTab
  const readOnly = state?.control === 'observe'
  const clean = historyUrl(url)
  const [clearedThrough, setClearedThrough] = useState<Record<number, number>>({})
  const activeLogs = logs.filter((l) => l.tab === tab && l.time > (clearedThrough[l.tab] ?? 0))
  const errors = activeLogs.filter((l) => l.level === 'error').length
  const warnings = activeLogs.filter((l) => l.level === 'warning').length
  const blank = !url || url === 'about:blank'
  const pendingUrl = useRef('')
  const running = useAgentStore((s) => !!s.runningConversations[conversationId])
  const [autoCompare, setAutoCompare] = useState(false)
  const before = useRef<{ tab: number; image: string } | undefined>(undefined)
  const lastUpload = useRef<number | undefined>(undefined)
  /** 已经见过的下载 id：只有新出现的下载才自动打开「上传与下载」页 */
  const seenDownloads = useRef<Set<number> | null>(null)
  const latestFrame = useRef<string | undefined>(undefined)
  latestFrame.current = frame?.data
  const pendingUploads = state?.uploadId
  /** AI 正在操作浏览器（本会话在跑或引擎在跑工具）：此时上传/下载不自动弹面板 */
  const agentDriving = running || !!state?.agentBusy
  const projectUrls = [...new Set([...services, ...projects])]
  const matches = [...new Set([...projectUrls, ...stars, ...history])]

  useEffect(() => {
    setAddress(url === 'about:blank' ? '' : url)
    setSelected(undefined)
    setMode('browse')
    if (clean) setHistory((old) => [clean, ...old.filter((u) => u !== clean)].slice(0, 60))
  }, [url, tab, clean, setHistory])
  useEffect(() => {
    // 换浏览器标签后重新记录「已见过的下载」：新标签里已有的下载不该被当成新下载弹面板
    seenDownloads.current = null
    if (!tab) {
      setMax(false)
      setSide('')
      setDebug('')
      setFind(false)
      lastUpload.current = undefined
    }
    if (tab && pendingUrl.current) {
      send({ type: 'navigate', tab, url: pendingUrl.current })
      pendingUrl.current = ''
    }
    return () => {
      playback.current++
    }
  }, [tab, send])
  useEffect(() => {
    playback.current++
    setPlaying(false)
    setRecording(false)
  }, [tab, readOnly])
  useEffect(() => {
    // 录到新步骤后脚本重新自动生成，丢掉之前的手动编辑
    setCustomScript(null)
  }, [steps])
  useEffect(() => {
    if (pendingUploads !== undefined && lastUpload.current !== pendingUploads) {
      lastUpload.current = pendingUploads
      // AI 操作期间触发的文件选择器只记录，不抢焦点；用户可点状态栏「文件」手动打开
      if (!agentDriving) setSide('files')
    }
  }, [pendingUploads, agentDriving])
  useEffect(() => {
    const downloads = state?.downloads
    if (!downloads) return
    if (seenDownloads.current === null) {
      // 首次拿到状态只记录已有条目，不因为历史下载记录突然弹面板
      seenDownloads.current = new Set(downloads.map((item) => item.id))
      return
    }
    let fresh = false
    for (const item of downloads) {
      if (!seenDownloads.current.has(item.id)) {
        seenDownloads.current.add(item.id)
        fresh = true
      }
    }
    if (fresh && !agentDriving) setSide('files')
  }, [state?.downloads, agentDriving])
  useEffect(() => {
    if (previewMode !== 'live' || !visible) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout>
    const sample = async () => {
      const result = await request({ op: 'liveDevices', enabled: true })
      if (stopped) return
      if (!result.images?.length) {
        setPreviewMode(null)
        setPreviewImages([])
        return
      }
      setPreviewImages(result.images)
      timer = setTimeout(() => void sample(), 2000)
    }
    void sample()
    return () => {
      stopped = true
      clearTimeout(timer)
      void request({ op: 'liveDevices', enabled: false })
    }
  }, [previewMode, visible, request])
  useEffect(() => {
    previewSeq.current++
    setPreviewMode(null)
    setPreviewImages([])
  }, [tab])
  useEffect(() => {
    if (!visible) {
      setMax(false)
      playback.current++
      setPlaying(false)
    }
    if (!visible || (!blank && side !== 'history')) return
    const api = useAgentStore.getState().getApi()
    if (!api) return
    let current = true
    void (async () => {
      const { tasks } = await api.listBackgroundTasks()
      const found = new Set<string>()
      for (const task of tasks
        .filter((t) => t.sessionId === conversationId && t.kind === 'agent-command')
        .slice(0, 5)) {
        if (!current) return
        const detail = await api.getBackgroundTask(task.id).catch(() => null)
        for (const line of detail?.logs ?? []) for (const link of serviceUrls(line.text)) found.add(link)
      }
      if (current) setProjects([...found].slice(0, 12))
    })().catch(() => {})
    return () => {
      current = false
    }
  }, [visible, blank, side, conversationId])

  useEffect(() => {
    if (!autoCompare || !tab) {
      before.current = undefined
      return
    }
    if (running) {
      const image = latestFrame.current
      if (image) before.current = { tab, image }
    } else if (before.current?.tab === tab) {
      const previous = before.current
      const timer = setTimeout(() => {
        const current = latestFrame.current
        if (current && current !== previous.image)
          setShots((old) => [current, previous.image, ...old].slice(0, 8))
        before.current = undefined
      }, 500)
      return () => clearTimeout(timer)
    }
  }, [running, tab, autoCompare])

  function navigate(value: string) {
    const target = addressTarget(value)
    if (!target) {
      toast.error(tr('网址无效'))
      return
    }
    if (!state) {
      pendingUrl.current = target
      start()
      return
    }
    if (readOnly) return
    if (recording) setSteps((old) => [...old, { url: historyUrl(target) }].slice(0, 400))
    send({ type: 'navigate', tab, url: target })
    setSide('')
  }
  function input(event: BrowserInputEvent) {
    if (readOnly || playing || !visible) return
    if (recording) {
      const step = recordStep(event)
      if (step) setSteps((old) => (old.length < 400 ? [...old, step] : old))
    }
    send({ type: 'input', tab, event })
  }
  async function replay() {
    const version = ++playback.current
    if (
      !(await confirm({
        title: tr('回放操作？'),
        description: tr('会在当前页面真实点击和滚动，可能提交表单。请先检查步骤。')
      }))
    )
      return
    if (version !== playback.current) return
    setPlaying(true)
    for (const step of steps) {
      if (version !== playback.current) return
      if ('url' in step) send({ type: 'navigate', tab, url: step.url })
      else {
        const e = step.event
        if (e.kind === 'mouse') send({ type: 'input', tab, event: { ...e, type: 'mousePressed' } })
        if (e.kind === 'touch') send({ type: 'input', tab, event: { ...e, type: 'touchStart' } })
        send({ type: 'input', tab, event: e })
        if (e.kind === 'key') send({ type: 'input', tab, event: { ...e, type: 'keyUp' } })
      }
      await new Promise((resolve) => setTimeout(resolve, 'url' in step ? 1500 : 450))
    }
    if (version === playback.current) setPlaying(false)
  }
  async function clear() {
    if (
      !(await confirm({
        title: tr('清除这个会话的网站数据？'),
        description: tr(
          '会关掉浏览器，并删除这个会话的 Cookie、登录状态、本地存储与缓存。会话与聊天记录不受影响；下次启动浏览器需要重新登录。'
        ),
        confirmLabel: tr('清除'),
        destructive: true
      }))
    )
      return
    const api = useAgentStore.getState().getApi()
    if (!api) return toast.error(tr('未连接服务端'))
    setClearing(true)
    try {
      await api.clearConversationBrowserData(conversationId)
      setHistory([])
      setShots([])
      setRegions([])
      setSteps([])
      setDraft('')
      before.current = undefined
      toast.success(tr('已清除这个会话的网站数据'))
    } catch (error) {
      toast.error(String(error))
    } finally {
      setClearing(false)
    }
  }
  function insert(text: string, image?: string) {
    const composer = composerRef.current
    if (!composer || (image && !composer.attachFiles([dataFile(image, `browser-${Date.now()}.png`)]))) {
      toast.error(tr('输入框不可用'))
      return
    }
    if (text) composer.insertText(`\n${text}\n`)
    setMax(false)
    setDraft('')
    onInsert()
    toast.success(tr('已添加到草稿'))
  }
  function quote(text: string) {
    setIntent(undefined)
    if (text) setDraft(text)
    else toast.info(tr('暂无内容'))
  }
  async function copy(text: string) {
    if (!text) return toast.info(tr('暂无内容'))
    try {
      await writeClipboard(text)
      toast.success(tr('已复制'))
    } catch {
      toast.error(tr('复制失败'))
    }
  }
  async function paste() {
    try {
      input({ kind: 'text', text: await navigator.clipboard.readText() })
    } catch {
      toast.info(tr('请聚焦网页后按 Ctrl+V'))
    }
  }
  async function extract(op: 'selection' | 'snapshot' | 'markdown' | 'performance', prefix = '') {
    const { text } = await request({ op })
    if (text === undefined) return
    quote(text && prefix + text)
    if (prefix && text) setIntent(op === 'snapshot' ? 'review' : 'translate')
  }
  async function submitPage() {
    if (!sendToAI || sending || !draft.trim()) return
    setSending(true)
    try {
      await sendToAI(draft, () => {
        setMax(false)
        setDraft('')
        onInsert()
      })
    } catch (error) {
      toast.error(String(error))
    } finally {
      setSending(false)
    }
  }
  function addRegion(image: string) {
    setRegions((old) => [...old, image].slice(0, 8))
  }
  function addRegionsToDraft() {
    const files = regions.map((data, i) => dataFile(data, `region-${Date.now()}-${i + 1}.png`))
    if (!composerRef.current?.attachFiles(files)) return toast.error(tr('输入框不可用'))
    setRegions([])
    setMode('browse')
    setMax(false)
    onInsert()
    toast.success(tr('已添加到草稿'))
  }
  function capture(image: string) {
    setShots((old) => [image, ...old].slice(0, 8))
    setSide('gallery')
    setMode('browse')
  }
  async function screenshot(full = false) {
    const { image } = await request({ op: 'capture', full })
    if (image) capture(image)
  }
  const choose = (next: CanvasMode) => {
    setMode(mode === next ? 'browse' : next)
    setSide('')
  }
  const toggle = (name: string) => setSide(side === name ? '' : name)
  const openScriptDialog = () => {
    setScriptDraft(scriptText)
    setScriptOpen(true)
  }
  const search = async (backward = false) => {
    if (!query) return
    const { text } = await request({ op: 'find', text: query, backward })
    if (text === '0') toast.info(tr('未找到'))
  }
  const suggestions = (
    <BrowserStart
      projects={projectUrls}
      stars={stars}
      history={history}
      expanded={side === 'history'}
      disabled={readOnly || starting}
      navigate={navigate}
      clear={() => setHistory([])}
      showAll={() => setSide('history')}
    />
  )
  const field = (
    <form
      className={cn('relative min-w-0 flex-1', state && '@max-xs:order-first @max-xs:basis-full pointer-coarse:@max-md:order-first pointer-coarse:@max-md:basis-full')}
      onSubmit={(e) => {
        e.preventDefault()
        navigate(address)
      }}
    >
      <Combobox
        items={matches}
        inputValue={address}
        value={null}
        disabled={readOnly || starting}
        onInputValueChange={(text, details) => {
          if (details.reason === 'input-change' || details.reason === 'input-clear') setAddress(text)
        }}
        onValueChange={(link) => {
          if (link) {
            setAddress(link)
            navigate(link)
          }
        }}
      >
        <ComboboxInput
          ref={addressField}
          showTrigger={false}
          className="h-7 rounded-md border-transparent bg-secondary/60 pr-7 pl-2.5 shadow-none [&_input]:h-full [&_input]:py-0 [&_input]:text-sm"
          aria-label={tr('地址栏')}
          placeholder={tr('输入网址或搜索')}
          spellCheck={false}
          autoCapitalize="none"
          enterKeyHint="go"
          onFocus={(e) => e.target.select()}
        />
        <ComboboxContent className="min-w-48 data-empty:hidden">
          <ComboboxList>
            {(link: string) => (
              <ComboboxItem value={link} key={link} className="min-h-8 text-xs">
                <Globe className="size-3.5 text-muted-foreground" /><span className="truncate">{link}</span>
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
      <Button
        variant="ghost"
        type="submit"
        size="icon-sm"
        className="absolute top-1/2 right-0 size-7 -translate-y-1/2 text-muted-foreground"
        aria-label={tr('打开')}
        disabled={!address.trim() || readOnly || starting}
      >
        {address ? <ArrowRight /> : <Search className="size-3.5" />}
      </Button>
    </form>
  )
  if (!state) {
    if (starting || sessionState)
      return (
        <div className="@container flex h-full flex-col items-center justify-center gap-2 px-4 py-8 text-center text-sm">
          <Loader2 className="size-5 animate-spin text-muted-foreground" />
          <h3 className="font-medium">{tr('正在启动浏览器…')}</h3>
        </div>
      )
    return (
      <div className="@container flex h-full flex-col overflow-auto px-4 py-8 text-center text-sm">
        <div className="mx-auto mt-auto grid size-12 shrink-0 place-items-center rounded-2xl bg-primary/10 text-primary">
          <Globe className="size-6" />
        </div>
        <h3 className="my-2 font-medium">{tr('浏览器未启动')}</h3>
        {reason && <p className="mb-3 break-all text-xs text-muted-foreground">{reason}</p>}
        <Button
          className="mx-auto"
          size="sm"
          disabled={clearing}
          onClick={() => {
            pendingUrl.current = ''
            start()
          }}
        >
          <Play />
          {tr('启动浏览器')}
        </Button>
        <Button
          className="mx-auto mt-2 mb-auto text-muted-foreground"
          size="sm"
          variant="ghost"
          disabled={clearing}
          onClick={() => void clear()}
        >
          {tr('清除网站数据')}
        </Button>
      </div>
    )
  }

  const { display, activeTab, control } = state
  const setControl = (mode: BrowserSessionState['control']) => void request({ op: 'control', mode })
  const addTab = () => {
    if (readOnly || engineTabId === null) return
    onNewTab()
    void request({ op: 'tab', action: 'new' })
  }
  const updateDisplay = (patch: Partial<BrowserDisplay>) =>
    void request({ op: 'display', display: { ...patch, ...(patch.scheme === null ? { systemScheme: appTheme } : {}) } })
  const toggleLivePreview = () => {
    previewSeq.current++
    setPreviewImages([])
    setPreviewMode((mode) => (mode === 'live' ? null : 'live'))
  }
  const toggleSnapshot = () => {
    if (previewMode === 'snapshot') {
      previewSeq.current++
      setPreviewImages([])
      setPreviewMode(null)
      return
    }
    const seq = ++previewSeq.current
    setPreviewImages([])
    setPreviewMode('snapshot')
    void request({ op: 'devices' }).then((result) => {
      if (previewSeq.current !== seq) return
      if (!result.images?.length) {
        setPreviewMode(null)
        return
      }
      setPreviewImages(result.images)
    })
  }
  const preset = (mobile: boolean) =>
    updateDisplay({
      mode: mobile ? 'mobile' : 'desktop',
      width: mobile ? 390 : 1280,
      height: mobile ? 844 : 800,
      dpr: mobile ? 2 : 1,
      touch: mobile
    })
  const menuItem = (Icon: LucideIcon, label: string, action: () => unknown, disabled = false) => (
    <DropdownMenuItem disabled={disabled} onClick={() => void action()}>
      <Icon />{tr(label)}
    </DropdownMenuItem>
  )
  const menu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" className="size-7 text-muted-foreground" aria-label={tr('更多操作')}>
          <Ellipsis />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-48">
        {menuItem(Plus, '新建标签页', addTab, readOnly)}
        {menuItem(
          ExternalLink, '在外部浏览器打开',
          async () => {
            const result = await openExternal(url)
            if (!result.ok) toast.error(result.error || tr('打开失败'))
          },
          !clean
        )}
        {menuItem(Link2, '复制当前网址', () => copy(url))}
        {menuItem(History, '历史与收藏', () => toggle('history'))}
        {menuItem(Search, '页面内查找', () => setFind(true), readOnly)}
        <DropdownMenuSeparator />
        <DropdownMenuSub>
          <DropdownMenuSubTrigger><Quote />{tr('复制与引用')}</DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            {menuItem(Copy, '复制选中文字', async () => copy((await request({ op: 'selection' })).text ?? ''))}
            {menuItem(ClipboardPaste, '粘贴', paste, readOnly)}
            <DropdownMenuSeparator />
            {menuItem(Link2, '引用网页链接', () => quote(url))}
            {menuItem(Quote, '引用选中文字', () => extract('selection'))}
            {menuItem(FileText, '提取正文 Markdown', () => extract('markdown'))}
            {menuItem(ScanText, '引用页面结构', () => extract('snapshot'))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger><Camera />{tr('截图')}</DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            {menuItem(Camera, '截取当前画面', () => screenshot())}
            {menuItem(Expand, '截取完整网页', () => screenshot(true))}
            {menuItem(Images, autoCompare ? '关闭 AI 修改前后截图' : '开启 AI 修改前后截图', () => setAutoCompare(!autoCompare))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        {menuItem(Languages, '翻译网页', () => extract('markdown', tr('请将下面的网页正文翻译成中文。') + '\n'))}
        {menuItem(Sparkles, 'AI 验收', () =>
          extract(
            'snapshot',
            tr('请按以下步骤使用内置浏览器验收当前页面，逐项报告结果和问题。\n验收步骤：\n\n页面结构：\n')
          )
        )}
        <DropdownMenuSeparator />
        {menuItem(ChartNoAxesCombined, '性能指标', () => extract('performance'))}
        {menuItem(FolderOpen, '上传与下载', () => toggle('files'))}
        <DropdownMenuSeparator />
        {menuItem(Trash2, '清除网站数据', clear, clearing)}
        {menuItem(Power, '停止浏览器', () => request({ op: 'stop' }), readOnly)}
      </DropdownMenuContent>
    </DropdownMenu>
  )
  const body = (
    <div
      className="flex h-full min-h-0 min-w-0 overflow-hidden bg-background text-foreground"
      onKeyDown={(e) => {
        if (e.defaultPrevented || e.nativeEvent.isComposing || e.keyCode === 229) return
        if (e.key === 'Escape') {
          e.stopPropagation()
          if (mode !== 'browse') setMode('browse')
          else if (find) setFind(false)
          else if (side) setSide('')
          else if (max) setMax(false)
          else if (e.target instanceof HTMLTextAreaElement) {
            input({ kind: 'key', type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
            input({ kind: 'key', type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
          }
        }
        if (e.ctrlKey || e.metaKey) {
          const shortcut = e.key.toLowerCase()
          if (!['l', 't', 'f'].includes(shortcut)) return
          e.preventDefault()
          e.stopPropagation()
          if (shortcut === 'l') addressField.current?.select()
          if (shortcut === 't' && !readOnly) addTab()
          if (shortcut === 'f' && !readOnly) setFind(true)
        }
      }}
    >
      <div className="@container relative flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex shrink-0 flex-wrap items-center gap-1 px-2 py-1">
          <IconAction
            title={tr('后退')}
            disabled={readOnly || !state.canGoBack}
            onClick={() => send({ type: 'back', tab })}
          >
            <ArrowLeft />
          </IconAction>
          <IconAction
            title={tr('前进')}
            disabled={readOnly || !state.canGoForward}
            onClick={() => send({ type: 'forward', tab })}
          >
            <ArrowRight />
          </IconAction>
          <IconAction title={tr('刷新')} disabled={readOnly} onClick={() => send({ type: 'reload', tab })}>
            {state.loading ? <Loader2 className="animate-spin" /> : <RotateCw />}
          </IconAction>
          {field}
          <IconAction
            title={tr('收藏')}
            disabled={!clean}
            pressed={stars.includes(clean)}
            onClick={() => toggleBookmark(clean)}
          >
            <Star className={cn(stars.includes(clean) && 'fill-current')} />
          </IconAction>
          <IconAction title={tr('最大化预览')} pressed={max} onClick={() => setMax(!max)}>
            {max ? <Shrink /> : <Expand />}
          </IconAction>
          {menu}
        </div>
        <BrowserToolbar>
          <div role="group" aria-label={tr('选择与截图')} className="flex shrink-0 snap-start gap-0.5">
            <IconAction title={tr('选择元素')} pressed={mode === 'inspect'} onClick={() => choose('inspect')}>
              <MousePointerSquareDashed />
            </IconAction>
            <IconAction title={tr('框选截图')} pressed={mode === 'crop'} onClick={() => choose('crop')}>
              <Crop />
            </IconAction>
            <IconAction title={tr('取色')} pressed={mode === 'color'} onClick={() => choose('color')}>
              <Pipette />
            </IconAction>
            <IconAction title={tr('截取当前画面')} onClick={() => void screenshot()}>
              <Camera />
            </IconAction>
          <IconAction
            title={tr('截图历史')}
            pressed={side === 'gallery'}
            disabled={!shots.length}
            onClick={() => toggle('gallery')}
          >
            <Images />
          </IconAction>
          <IconAction
            title={tr('操作录制与回放')}
            pressed={recordOpen}
            onClick={() => setRecordOpen((open) => !open)}
          >
            <Video />
          </IconAction>
        </div>
          <Separator orientation="vertical" className="h-4!" />
          <div role="group" aria-label={tr('设备模拟')} className="flex shrink-0 snap-start gap-0.5">
            <IconAction
              title={display.mode === 'mobile' ? tr('切换到 PC 视口') : tr('切换到手机视口')}
              disabled={readOnly}
              onClick={() => preset(display.mode !== 'mobile')}
            >
              {display.mode === 'mobile' ? <Monitor /> : <Smartphone />}
            </IconAction>
            <IconAction
              title={previewMode === 'live' ? tr('关闭双屏实时预览') : tr('双屏实时预览')}
              pressed={previewMode === 'live'}
              disabled={readOnly || blank}
              onClick={toggleLivePreview}
            >
              <MonitorSmartphone />
            </IconAction>
            <IconAction
              title={tr('多尺寸快照')}
              pressed={previewMode === 'snapshot'}
              disabled={readOnly}
              onClick={toggleSnapshot}
            >
              <Scaling />
            </IconAction>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="size-7 min-h-6 min-w-6 text-muted-foreground"
                  aria-label={tr('配色')}
                  title={tr('配色')}
                  disabled={readOnly}
                >
                  {display.scheme === 'dark' ? (
                    <Moon />
                  ) : display.scheme === 'light' ? (
                    <Sun />
                  ) : (
                    <SunMoon />
                  )}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="min-w-32">
                {menuItem(Monitor, '跟随系统', () => updateDisplay({ scheme: null }))}
                {menuItem(Sun, '浅色', () => updateDisplay({ scheme: 'light' }))}
                {menuItem(Moon, '深色', () => updateDisplay({ scheme: 'dark' }))}
              </DropdownMenuContent>
            </DropdownMenu>
            <IconAction
              title={tr('触摸模拟')}
              pressed={display.touch}
              disabled={readOnly}
              onClick={() => updateDisplay({ touch: !display.touch })}
            >
              <Hand />
            </IconAction>
            <IconAction
              title={tr('手机 UA')}
              pressed={display.mode === 'mobile'}
              disabled={readOnly}
              onClick={() => updateDisplay({ mode: display.mode === 'mobile' ? 'desktop' : 'mobile' })}
            >
              <UserRound />
            </IconAction>
          </div>
          <Separator orientation="vertical" className="ml-auto h-4!" />
          <div role="group" aria-label={tr('缩放')} className="flex shrink-0 snap-end items-center">
            <IconAction
              title={tr('缩小')}
              disabled={zoom === 0.5}
              onClick={() => setZoom(Math.max(0.5, (zoom || 1) - 0.25))}
            >
              <Minus />
            </IconAction>
            <IconTip label={tr('实际大小 / 适应窗口')} side="bottom">
              <Button size="xs" variant="ghost" className="h-7 min-w-12 tabular-nums"
                onClick={() => setZoom(zoom === 1 ? 0 : 1)}>
                {zoom ? `${zoom * 100}%` : tr('适应')}
              </Button>
            </IconTip>
            <IconAction
              title={tr('放大')}
              disabled={zoom === 2}
              onClick={() => setZoom(Math.min(2, (zoom || 1) + 0.25))}
            >
              <Plus />
            </IconAction>
          </div>
        </BrowserToolbar>
        {(mode === 'crop' || regions.length > 0) && (
          <div className="flex shrink-0 items-center gap-1 overflow-x-auto px-2 py-1 text-xs">
            {!regions.length && <span className="text-muted-foreground">{tr('拖动框选，可选择多个区域')}</span>}
            {regions.map((src, i) => (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                key={i}
                title={tr('标注')}
                onClick={() => {
                  capture(src)
                  setRegions((old) => old.filter((_, j) => j !== i))
                }}
              >
                <img className="size-8 max-w-none rounded border object-cover" alt={tr('标注')} src={src} />
              </Button>
            ))}
            {!!regions.length && (
              <>
                <Button size="sm" variant="ghost" onClick={() => setRegions((old) => old.slice(0, -1))}>
                  {tr('撤销')}
                </Button>
                <Button size="sm" onClick={addRegionsToDraft}>
                  {tr('添加到对话')}
                </Button>
              </>
            )}
            <IconAction
              title={tr('关闭')}
              onClick={() => {
                setMode('browse')
                setRegions([])
              }}
            >
              <X />
            </IconAction>
          </div>
        )}
        {find && (
          <form
            className="flex items-center gap-1 px-2 py-1"
            onSubmit={(e) => {
              e.preventDefault()
              void search()
            }}
          >
            <Input
              autoFocus
              variant="muted"
              placeholder={tr('页面内查找')}
              className="h-7 min-w-0 flex-1 text-xs"
              aria-label={tr('页面内查找')}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <IconAction title={tr('上一个')} onClick={() => void search(true)}>
              <ChevronUp />
            </IconAction>
            <Button size="icon-sm" variant="ghost" type="submit" aria-label={tr('下一个')}>
              <ChevronDown />
            </Button>
            <IconAction title={tr('关闭')} onClick={() => setFind(false)}>
              <X />
            </IconAction>
          </form>
        )}
        {side === 'history' && (
          <div
            className={cn(
              'flex min-h-0 flex-col overflow-auto border-b',
              blank ? 'flex-1' : 'max-h-96'
            )}
          >
            <div className="sticky top-0 z-10 flex shrink-0 items-center justify-between bg-background px-2 py-1 text-xs font-medium">
              {tr('历史与收藏')}
              <IconAction title={tr('关闭')} onClick={() => setSide('')}>
                <X />
              </IconAction>
            </div>
            {suggestions}
          </div>
        )}
        {side === 'gallery' && shots.length > 0 && (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden border-b">
            <BrowserGallery
              shots={shots}
              add={capture}
              attach={(data) => insert('', data)}
              onClose={() => setSide('')}
              remove={(index) => {
                setShots((old) => old.filter((_, i) => i !== index))
                if (shots.length === 1) setSide('')
              }}
            />
          </div>
        )}
        {side !== 'gallery' && !(blank && side === 'history') && (
          <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
            {previewMode ? (
              previewImages.length ? (
                <div className="flex min-h-0 flex-1 items-stretch gap-4 overflow-auto bg-muted p-4">
                  {previewImages.map((src, i) => {
                    const width = (previewMode === 'live' ? [390, 1280] : [390, 768, 1280])[i] ?? 0
                    return (
                      <figure
                        key={i}
                        className="flex min-h-0 min-w-0 basis-0 flex-col items-center gap-2"
                        style={{ flexGrow: width || 1 }}
                      >
                        <div className="flex min-h-0 w-full flex-1 items-center justify-center">
                          <img
                            src={src}
                            alt={previewMode === 'live' ? tr('双屏实时预览') : tr('多尺寸快照')}
                            className="max-h-full max-w-full rounded-md border object-contain shadow-sm"
                          />
                        </div>
                        <figcaption className="shrink-0 text-xs text-muted-foreground">
                          {width} px
                        </figcaption>
                      </figure>
                    )
                  })}
                </div>
              ) : (
                <div className="flex flex-1 items-center justify-center gap-2 text-xs text-muted-foreground">
                  <Loader2 className="size-4 animate-spin" />
                  {tr('等待浏览器画面…')}
                </div>
              )
            ) : blank ? (
              <div className="min-h-0 flex-1 overflow-auto">{suggestions}</div>
            ) : frame ? (
              <BrowserCanvas
                key={activeTab}
                state={state}
                frame={frame}
                mode={mode}
                zoom={zoom}
                input={input}
                request={request}
                agent={agent}
                select={(element, image) => {
                  setSelected({ element, image })
                  setMode('browse')
                  setDebug('Elements')
                }}
                capture={addRegion}
                cancel={() => setMode('browse')}
                copy={() => void request({ op: 'selection' }).then((r) => copy(r.text || ''))}
                paste={() => void paste()}
                quote={() => void extract('selection')}
              />
            ) : (
              <div className="flex flex-1 items-center justify-center gap-2 text-xs text-muted-foreground">
                <Loader2 className="size-4 animate-spin" />
                {tr('等待浏览器画面…')}
              </div>
            )}
            {recordOpen && (
              <FloatBar
                label={tr('操作录制与回放')}
                storageKey="fizz.web.browserRecordFloatBarPos"
                defaultPlacement={{ side: 'top', align: 'center', collapsed: false }}
                expandLabel={tr('展开录制工具条')}
              >
                <FloatBarButton
                  label={recording ? tr('结束录制') : tr('开始录制')}
                  active={recording}
                  disabled={readOnly || playing}
                  onClick={() => {
                    if (!recording) setSteps(clean ? [{ url: clean }] : [])
                    setRecording(!recording)
                  }}
                >
                  {recording ? (
                    <Square className="fill-current text-destructive" />
                  ) : (
                    <Circle className="text-destructive" />
                  )}
                </FloatBarButton>
                <FloatBarButton
                  label={playing ? tr('停止') : tr('回放')}
                  active={playing}
                  disabled={!steps.length || recording || readOnly}
                  onClick={() => {
                    if (playing) {
                      playback.current++
                      setPlaying(false)
                    } else void replay()
                  }}
                >
                  {playing ? <Square className="fill-current" /> : <Play />}
                </FloatBarButton>
                <FloatBarButton
                  label={tr('导出 Playwright 测试')}
                  disabled={!scriptText.trim() || (!steps.length && customScript === null)}
                  onClick={() =>
                    saveBlob(new Blob([scriptText], { type: 'text/plain' }), 'browser.spec.ts')
                  }
                >
                  <Download />
                </FloatBarButton>
                <FloatBarButton label={tr('测试脚本')} onClick={openScriptDialog}>
                  <Code />
                </FloatBarButton>
              </FloatBar>
            )}
          </div>
        )}
        {debug && side !== 'gallery' && (
          <BrowserLogs
            key={`logs-${activeTab}`}
            request={request}
            copy={copy}
            logs={activeLogs}
            clear={() => {
              const last = activeLogs.at(-1)
              if (last) setClearedThrough((old) => ({ ...old, [last.tab]: last.time }))
            }}
            page={debug}
            open={setDebug}
            close={() => setDebug('')}
            quote={quote}
            inspect={() => choose('inspect')}
            element={
              selected && (
                <>
                  <div className="flex flex-wrap gap-1">
                    <Button size="sm" variant="outline" onClick={() => void copy(selected.element.selector)}>
                      {tr('复制选择器')}
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => capture(selected.image)}>
                      {tr('标注')}
                    </Button>
                    <Button
                      size="sm"
                      onClick={() =>
                        insert(
                          `${clean}\n${selected.element.selector}\n${selected.element.details}`,
                          selected.image
                        )
                      }
                    >
                      {tr('添加到对话')}
                    </Button>
                  </div>
                  <img className="my-1 max-h-24 max-w-full" alt={tr('选择元素')} src={selected.image} />
                  <pre className="whitespace-pre-wrap break-all">
                    {selected.element.selector}
                    {'\n'}
                    {selected.element.details}
                  </pre>
                </>
              )
            }
          />
        )}
        <BrowserStatus
          display={display}
          control={control}
          setControl={setControl}
          errors={errors}
          warnings={warnings}
          debug={!!debug}
          activity={agent?.text || (state.agentBusy ? tr('AI 操作中') : undefined)}
          toggleDebug={() => setDebug(debug ? '' : 'Console')}
          showAI={() => setDebug('AI')}
          displayControl={
            <DisplayMenu
              display={display}
              request={request}
              disabled={readOnly || control === 'observe'}
              onOpen={() => side && setSide('')}
            />
          }
        >
          {(!!state.downloads.length || pendingUploads !== undefined) && (
            <Button variant="ghost" size="xs" className="h-7 text-xs" onClick={() => toggle('files')}>
              {tr('文件')} {state.downloads.length}
            </Button>
          )}
          {(playing || recording) && (
            <Button variant="ghost" size="xs" className="h-7 text-xs text-destructive" onClick={() => setRecordOpen(true)}>
              {playing ? tr('回放') : tr('录制中')} {steps.length}
            </Button>
          )}
        </BrowserStatus>
        {side === 'files' && (
          <aside className="absolute inset-y-0 right-0 z-30 flex w-80 max-w-[85%] flex-col border-l bg-background shadow-lg animate-in fade-in-0 slide-in-from-right-4 duration-200">
            <div className="flex shrink-0 items-center justify-between border-b px-3 py-2 text-xs font-medium">
              {tr('上传与下载')}
              <IconAction title={tr('关闭')} onClick={() => setSide('')}>
                <X />
              </IconAction>
            </div>
            <div className="min-h-0 flex-1 overflow-auto">
              <BrowserFiles state={state} workspaceId={workspaceId} request={request} />
            </div>
          </aside>
        )}
      </div>
    </div>
  )
  return (
    <>
      {max && visible ? (
        <Dialog open onOpenChange={(open) => setMax(open)}>
          <DialogContent
            showCloseButton={false}
            className="h-dvh w-screen max-w-none gap-0 rounded-none border-0 p-0 sm:max-w-none"
          >
            <DialogTitle className="sr-only">{tr('浏览器')}</DialogTitle>
            {body}
          </DialogContent>
        </Dialog>
      ) : (
        body
      )}
      <Dialog
        open={!!draft && visible}
        onOpenChange={(open) => {
          if (!open) setDraft('')
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogTitle>{tr('预览网页引用')}</DialogTitle>
          <Textarea
            aria-label={tr('预览网页引用')}
            variant="muted"
            className="h-64 w-full resize-y text-sm"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
          {intent === 'review' &&
            !toolsEnabled &&
            (enableTools ? (
              <Button variant="outline" onClick={enableTools}>
                {tr('开启浏览器工具')}
              </Button>
            ) : (
              <p className="text-xs text-muted-foreground">{tr('远端工作区不支持内置浏览器验收')}</p>
            ))}
          <div className="flex flex-wrap justify-end gap-1">
            <Button variant="outline" onClick={() => void copy(draft)}>
              {tr('复制')}
            </Button>
            <Button onClick={() => insert(draft)}>{tr('添加到对话')}</Button>
            {intent && sendToAI && (
              <Button
                onClick={() => void submitPage()}
                disabled={
                  sending ||
                  running ||
                  !draft.trim() ||
                  (intent === 'review' && (!toolsEnabled || control === 'manual'))
                }
              >
                {tr('发送给 AI')}
              </Button>
            )}
          </div>
        </DialogContent>
      </Dialog>
      <Dialog
        open={scriptOpen && visible}
        onOpenChange={(open) => {
          if (!open) setScriptOpen(false)
        }}
      >
        <DialogContent className="flex max-h-[85vh] flex-col gap-3 overflow-hidden sm:max-w-2xl">
          <DialogTitle>{tr('测试脚本')}</DialogTitle>
          <DialogDescription>
            {tr('可以手动编辑；导出时使用这里的内容，回放仍按已录制的操作步骤执行。')}
          </DialogDescription>
          <div className="h-[56vh] min-h-[240px] overflow-hidden rounded-md border">
            <MonacoEditor
              value={scriptDraft}
              onChange={setScriptDraft}
              language="typescript"
              showHeader={false}
            />
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            {customScript !== null && (
              <Button
                variant="ghost"
                onClick={() => {
                  setCustomScript(null)
                  setScriptDraft(generatedScript)
                }}
              >
                {tr('恢复自动生成')}
              </Button>
            )}
            <Button variant="ghost" onClick={() => setScriptOpen(false)}>
              {tr('取消')}
            </Button>
            <Button
              onClick={() => {
                setCustomScript(scriptDraft === generatedScript ? null : scriptDraft)
                setScriptOpen(false)
              }}
            >
              {tr('保存')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
