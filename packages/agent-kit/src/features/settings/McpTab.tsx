/**
 * 设置弹窗 →「MCP」标签页：外部工具服务列表（编辑 / 删除 / 看它有哪些工具）+ 新增弹窗。
 * 配置存在服务端，Agent 跑在服务端时直接连这些 server。
 *
 * 三种传输方式：`stdio`（本地子进程，填命令 / 参数 / 环境变量）、`http`（Streamable HTTP，
 * 填地址 / 请求头）、`sse`（旧版 HTTP+SSE，服务端还在用时选它）。表单按方式换字段。
 *
 * 内置会话历史回溯在此全局授权。外部服务由会话工具条（McpSelect）选择。
 *
 * 「看工具」入口只保留每个 server 自己的按钮（扳手图标）：连它一个、列出它提供的工具
 * （服务端列完就断开它），工具清单以 Dialog 呈现。
 *
 * 编辑复用新增那个表单弹窗：同一个 POST 路由，带 id 即更新、不带即新建
 * （服务端 `saveMcpServer` 约定，见 packages/workspace/src/domain.ts）。
 */
import { useEffect, useId, useState } from 'react'
import { toast } from 'sonner'
import type { HistoryMcpSettings } from '@fizz/mcp/history-types'
import { Loader2, Pencil, Plus, RefreshCw, Trash2, Wrench } from 'lucide-react'
import { Badge } from '@fizz/ui/badge'
import { Button } from '@fizz/ui/button'
import { Skeleton } from '@fizz/ui/skeleton'
import { Input } from '@fizz/ui/input'
import { Textarea } from '@fizz/ui/textarea'
import {
  SettingsGroup,
  SettingsPage,
  SettingsRow,
  SettingsSwitchRow
} from '@fizz/ui/settings-navigation'
import {
  SettingsInlineSubpageHeader,
  SettingsPageHeaderPortal,
  useSettingsNavigation
} from '@fizz/agent-kit/features/settings/navigation'
import { BrowserTab } from '@fizz/agent-kit/features/settings/BrowserTab'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@fizz/ui/dialog'
import { formatCommandArgs, parseCommandArgs } from '@fizz/agent-kit/shared/lib/command-args'
import { formatKvLines, parseKvLines } from '@fizz/agent-kit/shared/lib/kv-lines'
import { ConfirmDeleteDialog } from '@fizz/agent-kit/shared/components/ConfirmDeleteDialog'
import { Segmented } from '@fizz/agent-kit/shared/components/Segmented'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { useMcpOAuth } from '@fizz/agent-kit/shared/hooks/useMcpOAuth'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
// 只引 `/types` 子路径：这些是纯函数，`@fizz/mcp` 根入口会把 MCP SDK 拖进浏览器产物
import {
  isStdioMcpServer,
  mcpServerSummary,
  normalizeMcpTransport,
  type McpAuthMode,
  type McpServerInput,
  type McpServerView,
  type McpToolInfo,
  type McpTransport
} from '@fizz/mcp/types'

/** 某个 server 的工具探测状态：还没问 / 正在问 / 结果 */
type ToolsState = { infos: McpToolInfo[]; errors: string[] } | 'loading'

function HistoryMcp({ api }: Pick<AgentApp, 'api'>) {
  const tr = useT()
  const id = useId()
  const [settings, setSettings] = useState<HistoryMcpSettings>()
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let active = true
    setSettings(undefined)
    setFailed(false)
    api?.getHistoryMcp().then(value => { if (active) setSettings(value) }, () => { if (active) setFailed(true) })
    return () => { active = false }
  }, [api])
  const update = async (key: keyof HistoryMcpSettings, checked: boolean) => {
    if (!api || !settings || saving) return
    setSaving(true)
    try {
      setSettings(await api.saveHistoryMcp({ [key]: checked }))
    } catch {
      toast.error(tr('保存历史回溯设置失败'))
    } finally {
      setSaving(false)
    }
  }
  return (
    <SettingsGroup
      title={tr('会话历史回溯')}
      footer={tr('内置 MCP · 在当前会话中搜索消息、分页读取工具记录。')}
    >
      {failed && (
        <p role="alert" className="px-3.5 py-3 text-xs text-destructive">
          {tr('无法加载历史回溯设置')}
        </p>
      )}
      <SettingsSwitchRow
        id={`${id}-builtin`}
        title={tr('内置 Agent（含容器）')}
        checked={settings?.builtin ?? false}
        disabled={!settings || saving}
        onCheckedChange={(checked) => void update('builtin', checked)}
      />
      <SettingsSwitchRow
        id={`${id}-acp`}
        title={tr('外部 Agent（ACP）')}
        description={tr('允许支持 HTTP MCP 的外部 Agent 读取本轮之前的对话和工具记录，内容可能发送给其模型服务商。')}
        checked={settings?.acp ?? false}
        disabled={!settings || saving}
        onCheckedChange={(checked) => void update('acp', checked)}
      />
      {settings?.acp && (
        <SettingsSwitchRow
          id={`${id}-scope`}
          title={tr('仅本次交接')}
          description={tr('只允许回查本轮交接区间内的消息。没有新增交接时不可回查。')}
          checked={!!settings.incrementalOnly}
          disabled={saving}
          onCheckedChange={(checked) => void update('incrementalOnly', checked)}
        />
      )}
    </SettingsGroup>
  )
}

export function McpTab({
  app,
  subpage,
  params
}: {
  app: AgentApp
  subpage?: string
  params?: Record<string, string>
}) {
  const tr = useT()
  const [adding, setAdding] = useState(false)
  /** 正在编辑的配置 id；null = 新增模式 */
  const [editingId, setEditingId] = useState<string | null>(null)
  const [mcpName, setMcpName] = useState('')
  /** 当前选的传输方式（决定表单显示命令组还是地址组）；存量配置没有这一项 = stdio */
  const [mcpTransport, setMcpTransport] = useState<McpTransport>('stdio')
  /** `http` / `sse` 的鉴权方式：无鉴权（静态请求头）或 OAuth */
  const [mcpAuth, setMcpAuth] = useState<McpAuthMode>('none')
  const [mcpCommand, setMcpCommand] = useState('')
  const [mcpArgs, setMcpArgs] = useState('')
  const [mcpEnv, setMcpEnv] = useState('')
  const [mcpUrl, setMcpUrl] = useState('')
  const [mcpHeaders, setMcpHeaders] = useState('')
  /** 正在发起授权 / 注销（按钮防连点） */
  const oauth = useMcpOAuth(app)
  const { busy: oauthBusy, pendingId: oauthPendingId } = oauth
  /** 正在展示工具清单的 server id（Dialog，同时只开一个） */
  const [toolsServerId, setToolsServerId] = useState<string | null>(null)
  /** server id → 它自己的工具（按需拉，拉过就留着） */
  const [tools, setTools] = useState<Record<string, ToolsState>>({})
  /** 待确认删除的 MCP server（二次确认弹窗；null = 关着） */
  const [deleteTarget, setDeleteTarget] = useState<McpServerView | null>(null)
  const view = subpage === 'history' || subpage === 'detail'
    ? subpage
    : subpage === 'browser' || subpage === 'runtime' || subpage === 'data'
      ? 'browser'
      : 'root'
  const selectedServerId = subpage === 'detail' ? (params?.serverId ?? null) : null
  const { openSubpage, back } = useSettingsNavigation()

  /** 连一个 server 列它的工具（服务端连上、列完、断开） */
  const loadTools = async (id: string): Promise<void> => {
    setTools((prev) => ({ ...prev, [id]: 'loading' }))
    try {
      const res = await app.probeMcpServerTools(id)
      setTools((prev) => ({ ...prev, [id]: res }))
    } catch (err) {
      // 连不上是 200 + errors（服务端如实回），走到这里说明请求本身没成（404 / 网络）
      setTools((prev) => ({
        ...prev,
        [id]: { infos: [], errors: [err instanceof Error ? err.message : String(err)] }
      }))
    }
  }

  /** 点 server 的「工具」：打开 Dialog 并拉它的工具清单 */
  const openTools = (id: string): void => {
    setToolsServerId(id)
    void loadTools(id)
  }

  /** 打开 server 详情页；工具探测由详情页挂载后的 effect 负责。 */
  const openServerDetail = (server: McpServerView): void => {
    openSubpage('detail', { title: server.name, params: { serverId: server.id } })
  }

  // 详情页是独立栈页（每次进入都会新建实例）：挂载时自己探测该 server 的工具。
  useEffect(() => {
    if (view !== 'detail' || !selectedServerId) return
    void loadTools(selectedServerId)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, selectedServerId])

  /** 清空表单草稿（只有保存成功、或重新打开表单时才动它） */
  const resetMcpDraft = (): void => {
    setMcpName('')
    setMcpTransport('stdio')
    setMcpAuth('none')
    setMcpCommand('')
    setMcpArgs('')
    setMcpEnv('')
    setMcpUrl('')
    setMcpHeaders('')
  }

  /**
   * 把表单当前内容组装成保存入参（非法时返回 null）。
   * 保存与「未保存直接点去授权」共用同一份，避免两条路字段拼装跑偏。
   */
  const buildMcpInput = (): McpServerInput | null => {
    const stdio = mcpTransport === 'stdio'
    const env = parseKvLines(mcpEnv)
    const headers = parseKvLines(mcpHeaders)
    // 两条校验各管各的：stdio 缺命令 / http·sse 缺地址，其余字段一概不发过去
    if (stdio ? !mcpCommand.trim() : !mcpUrl.trim()) return null
    const editing = editingId ? app.mcpServers.find((s) => s.id === editingId) : undefined
    return {
      ...(editing ? { id: editing.id } : {}),
      // 名称留空就拿「命令 / 地址」顶上，总得有个能认出来的标题
      name: mcpName.trim() || (stdio ? mcpCommand.trim() : mcpUrl.trim()),
      transport: mcpTransport,
      ...(stdio
        ? {
            command: mcpCommand.trim(),
            args: parseCommandArgs(mcpArgs),
            ...(Object.keys(env).length ? { env } : {})
          }
        : {
            url: mcpUrl.trim(),
            ...(mcpAuth === 'none' && Object.keys(headers).length ? { headers } : {}),
            ...(mcpAuth === 'oauth' ? { auth: 'oauth' as const } : {})
          })
    }
  }

  /** 丢掉某个 server 的工具清单缓存（目标改了 / 重新保存后） */
  const dropToolsCache = (serverId: string): void => {
    setTools((prev) => {
      if (!(serverId in prev)) return prev
      const next = { ...prev }
      delete next[serverId]
      return next
    })
  }

  /**
   * 自动保存表单（发起 OAuth 前用）：新建时拿到 id 并切到编辑态，保持弹窗打开。
   * 失败时返回 null（错误由 store 统一记录）。
   */
  const persistMcpDraft = async (): Promise<McpServerView | null> => {
    const input = buildMcpInput()
    if (!input) return null
    const saved = await app.saveMcpServer(input)
    if (!saved) return null
    setEditingId(saved.id)
    dropToolsCache(saved.id)
    return saved
  }

  /** 发起 OAuth：表单还没保存过就先自动保存；拿到授权链接后打开系统浏览器并等待回调 */
  const authorize = async (): Promise<void> => {
    if (oauthBusy) return
    if (!mcpUrl.trim()) {
      toast.error(tr('请先填写服务地址'))
      return
    }
    let target = oauthTarget
    let force = !!target?.oauth?.authorized || !!target?.oauth?.needsReauth
    if (!target) {
      const saved = await persistMcpDraft()
      if (!saved) {
        toast.error(tr('保存 MCP 设置失败'))
        return
      }
      target = saved
      // 刚自动保存：新配置没有旧 token（换了地址时服务端也已清掉旧授权）
      force = false
    }
    await oauth.authorize(target.id, force)
  }

  /** 注销 OAuth：清掉 token 与客户端注册信息 */
  const revokeOAuth = async (serverId: string): Promise<void> => {
    if (oauthBusy) return
    if (await app.revokeMcpOAuth(serverId)) {
      oauth.cancel(serverId)
      toast.success(tr('已注销 OAuth 授权'))
    }
  }

  /** 打开表单弹窗：给了 `server` 就是编辑（预填它当前的配置），不给就是新增（空表单） */
  const openMcpForm = (server?: McpServerView): void => {
    setEditingId(server?.id ?? null)
    setMcpName(server?.name ?? '')
    setMcpTransport(normalizeMcpTransport(server?.transport))
    setMcpAuth(server?.auth === 'oauth' ? 'oauth' : 'none')
    setMcpCommand(server?.command ?? '')
    setMcpArgs(formatCommandArgs(server?.args ?? []))
    setMcpEnv(formatKvLines(server?.env))
    setMcpUrl(server?.url ?? '')
    setMcpHeaders(formatKvLines(server?.headers))
    setAdding(true)
  }

  /** 关表单：只收起，不清草稿（误点遮罩 / Esc 不该把刚填的一串参数弄丢） */
  const closeMcpForm = (): void => {
    setAdding(false)
    setEditingId(null)
  }

  /**
   * 保存表单：带 id 走更新、不带 id 走新建（同一个 POST 路由）。
   *
   * 这里**不传任何启用状态** —— MCP 的启停已上移到**会话级**（在会话里选哪些 MCP 可用），
   * 配置本身只有「配了什么」这一层含义。
   */
  const saveMcpServer = async (): Promise<void> => {
    const input = buildMcpInput()
    if (!input) return
    const saved = await app.saveMcpServer(input)
    if (!saved) return
    closeMcpForm()
    resetMcpDraft()
    // 目标改了（命令 / 地址），之前探到的工具清单就作废了：丢掉缓存，下次点「工具」重新拉
    dropToolsCache(saved.id)
    if (editingId) dropToolsCache(editingId)
  }

  const toolsServer = app.mcpServers.find((s) => s.id === toolsServerId) ?? null
  const toolsProbe = toolsServerId ? tools[toolsServerId] : undefined
  /** 表单里当前指向的、已保存且可发起 OAuth 的 server（改了地址 / 方式就等保存后再授权） */
  const editingServer = editingId ? app.mcpServers.find((s) => s.id === editingId) : undefined
  const oauthTarget =
    editingServer &&
    editingServer.auth === 'oauth' &&
    mcpAuth === 'oauth' &&
    mcpTransport !== 'stdio' &&
    normalizeMcpTransport(editingServer.transport) === mcpTransport &&
    (editingServer.url ?? '').trim() === mcpUrl.trim()
      ? editingServer
      : null
  const oauthStatusText = (server: McpServerView): string =>
    oauthPendingId === server.id
      ? tr('正在等待浏览器授权…')
      : server.oauth?.authorized
        ? tr('OAuth 已授权')
        : server.oauth?.needsReauth
          ? tr('OAuth 需重新授权')
          : tr('OAuth 未授权')
  /** 当前表单正在等待回调的 server id（自动保存后 editingId 已指向新 server） */
  const waitingOAuthId =
    oauthPendingId && (oauthPendingId === oauthTarget?.id || oauthPendingId === editingId)
      ? oauthPendingId
      : null

  const selectedServer =
    selectedServerId ? app.mcpServers.find((server) => server.id === selectedServerId) ?? null : null
  const selectedTools = selectedServerId ? tools[selectedServerId] : undefined
  const detailActions = selectedServer ? (
    <>
      <button
        type="button"
        aria-label={tr('编辑 MCP server')}
        title={tr('编辑 MCP server')}
        onClick={() => openMcpForm(selectedServer)}
        className="flex min-h-8 min-w-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-primary-soft hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        <Pencil aria-hidden className="size-4" />
      </button>
      <button
        type="button"
        aria-label={tr('删除 MCP server')}
        title={tr('删除 MCP server')}
        onClick={() => setDeleteTarget(selectedServer)}
        className="flex min-h-8 min-w-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-destructive/5 hover:text-destructive focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        <Trash2 aria-hidden className="size-4" />
      </button>
    </>
  ) : null

  return (
    <SettingsPage>
      {view === 'root' && (
        <>
          <SettingsGroup
            title={(
              <span className="flex items-center justify-between gap-2">
                <span>{tr('外部 MCP Server')}</span>
                <button
                  type="button"
                  aria-label={tr('添加 MCP server')}
                  title={tr('添加 MCP server')}
                  onClick={() => openMcpForm()}
                  className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-primary-soft hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  <Plus aria-hidden className="size-3.5" />
                </button>
              </span>
            )}
          >
            {app.mcpServers.map((server) => (
              <SettingsRow
                key={server.id}
                title={server.name}
                description={mcpServerSummary(server)}
                value={
                  server.auth === 'oauth'
                    ? server.oauth?.authorized
                      ? tr('OAuth 已授权')
                      : server.oauth?.needsReauth
                        ? tr('OAuth 需重新授权')
                        : tr('OAuth 未授权')
                    : !isStdioMcpServer(server)
                      ? server.transport
                      : undefined
                }
                onClick={() => openServerDetail(server)}
              />
            ))}
            {app.mcpServers.length === 0 && (
              <SettingsRow
                title={tr('还没有外部 MCP server')}
                description={tr('点右上角加号添加一个 stdio / http / sse 服务')}
              />
            )}
          </SettingsGroup>
          <SettingsGroup
            title={tr('MCP')}
            footer={tr('外部 MCP Server 在输入框上方工具条里按会话启用。')}
          >
            <SettingsRow
              title={tr('历史回溯')}
              description={tr('内置 MCP：在当前会话中搜索消息、分页读取工具记录')}
              onClick={() => openSubpage('history', { title: tr('历史回溯') })}
            />
            <SettingsRow
              title={tr('浏览器')}
              description={tr('内置 MCP：检测、安装或卸载内置浏览器运行时')}
              onClick={() => openSubpage('browser', { title: tr('浏览器') })}
            />
          </SettingsGroup>
        </>
      )}

      {view === 'history' && (
        <>
          <SettingsInlineSubpageHeader
            title={tr('历史回溯')}
            backLabel={tr('返回 MCP')}
          />
          <HistoryMcp api={app.api} />
        </>
      )}

      {view === 'browser' && <BrowserTab app={app} subpage={subpage} />}

      {view === 'detail' && selectedServer && (
        <>
          <SettingsInlineSubpageHeader
            title={selectedServer.name}
            backLabel={tr('返回 MCP 列表')}
            right={detailActions}
          />
          <SettingsPageHeaderPortal side="right">{detailActions}</SettingsPageHeaderPortal>
          <SettingsGroup title={tr('连接')}>
            <SettingsRow
              title={tr('传输方式')}
              value={!isStdioMcpServer(selectedServer) ? selectedServer.transport : 'stdio'}
              description={mcpServerSummary(selectedServer)}
            />
            {selectedServer.auth === 'oauth' && (
              <SettingsRow
                title={tr('OAuth')}
                description={oauthStatusText(selectedServer)}
                trailing={
                  oauthBusy ? (
                    <Loader2 className="size-3.5 animate-spin text-muted-foreground" />
                  ) : (
                    <div className="flex items-center gap-1">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          void oauth.authorize(
                            selectedServer.id,
                            !!selectedServer.oauth?.authorized || !!selectedServer.oauth?.needsReauth
                          )
                        }
                      >
                        {selectedServer.oauth?.authorized || selectedServer.oauth?.needsReauth
                          ? tr('重新授权')
                          : tr('去授权')}
                      </Button>
                      {selectedServer.oauth?.authorized && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-muted-foreground hover:text-destructive"
                          onClick={() => void revokeOAuth(selectedServer.id)}
                        >
                          {tr('注销')}
                        </Button>
                      )}
                    </div>
                  )
                }
              />
            )}
          </SettingsGroup>

          <SettingsGroup
            title={(
              <span className="flex items-center justify-between gap-2">
                <span>{tr('工具')}</span>
                <button
                  type="button"
                  aria-label={tr('重新读取工具')}
                  title={tr('重新读取工具')}
                  disabled={selectedTools === 'loading'}
                  onClick={() => void loadTools(selectedServer.id)}
                  className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-primary-soft hover:text-foreground disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  <RefreshCw className={cn('size-3.5', selectedTools === 'loading' && 'animate-spin')} />
                </button>
              </span>
            )}
            footer={tr('连上该 server，列出它提供的工具（列完服务端就断开它）。')}
          >
            {selectedTools === 'loading' && (
              <div
                role="status"
                aria-label={tr('正在读取工具…')}
                className="space-y-3 px-3.5 py-3"
              >
                {[0, 1, 2].map((i) => (
                  <div key={i} className="space-y-1.5">
                    <Skeleton className={cn('h-3.5', i === 1 ? 'w-24' : 'w-32')} />
                    <Skeleton className={cn('h-3', i === 1 ? 'w-2/3' : 'w-4/5')} />
                  </div>
                ))}
              </div>
            )}
            {selectedTools && selectedTools !== 'loading' && (
              <>
                {selectedTools.errors.map((err, i) => (
                  <SettingsRow key={i} title={tr('读取失败')} description={err} />
                ))}
                {selectedTools.infos.length === 0 && selectedTools.errors.length === 0 && (
                  <SettingsRow title={tr('它没有提供任何工具。')} />
                )}
                {selectedTools.infos.map((tool) => (
                  <SettingsRow
                    key={tool.name}
                    title={tool.name}
                    description={tool.description ? tool.description.slice(0, 120) : undefined}
                  />
                ))}
              </>
            )}
            {!selectedTools && <SettingsRow title={tr('还没有读取工具')} />}
          </SettingsGroup>
        </>
      )}

      {view === 'detail' && !selectedServer && (
        <>
          <SettingsInlineSubpageHeader
            title={tr('MCP server')}
            backLabel={tr('返回 MCP 列表')}
          />
          <SettingsGroup>
            <SettingsRow
              title={tr('这条 MCP server 已不存在')}
              description={tr('可能刚被删除；返回列表查看当前配置。')}
              onClick={back}
            />
          </SettingsGroup>
        </>
      )}

      {/* 关掉只收起、不清空：误点遮罩 / Esc 不该把刚填的一串参数弄丢（只有保存成功才清） */}
      <Dialog
        open={adding}
        onOpenChange={(open) => {
          if (!open) closeMcpForm()
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editingId ? tr('编辑 MCP server') : tr('添加 MCP server')}</DialogTitle>
            <DialogDescription>
              {/* 标签页上只有 stdio / http / sse 三个短名，完整含义放这儿说 */}
              {mcpTransport === 'stdio'
                ? tr('stdio（本地子进程）：命令在服务端执行，填服务端上跑得起来的 stdio 服务（npx / uvx / 绝对路径都行）。')
                : mcpTransport === 'http'
                  ? tr('http（Streamable HTTP）：由服务端发起 HTTP 请求，填远端 MCP 的地址，需要鉴权就把请求头也带上。')
                  : tr('sse（旧版 HTTP + SSE）：同上，只是走旧版 SSE 端点，地址与请求头填法一样。')}
              {editingId ? tr('改完保存即生效，启停状态保持原样。') : ''}
            </DialogDescription>
          </DialogHeader>

          {/* min-w-0 别删：DialogContent 是 grid，grid 子项默认 `min-width: auto`，
              而 Textarea 带 `field-sizing-content`（按内容定尺寸）—— 往「请求头 / 环境变量」里
              敲一个长无空格的 key，它的 min-content 就把这一列顶得比弹窗还宽，输入框直接溢出去 */}
          <form
            className="min-w-0 space-y-3"
            onSubmit={(e) => {
              e.preventDefault()
              void saveMcpServer()
            }}
          >
            {/*
              三种传输方式用分段控件 —— 有哪几种、当前是哪种都是一眼的事，比下拉少一次点击。
              标签只放短名（弹窗才 24rem 宽，带全称会挤成一团），完整含义见上面的说明文案。
              切方式不清草稿：用户多半是在几种写法间来回试，填一半的东西不该被抹掉。

              这里**只做取值选择，没有面板**：`http` / `sse` 共用同一组字段（地址 + 请求头），
              字段仍由 `mcpTransport` 条件渲染（见下面那段）。按面板拆就得把同一份 JSX 抄两遍，
              改一处忘一处；而且面板是惰性挂载的，切走再切回来输入框会重挂一次 —— 值在 state
              里不丢，但光标位置和滚动位置会掉。
            */}
            <Segmented
              ariaLabel={tr('传输方式')}
              fullWidth
              value={mcpTransport}
              onChange={(value) => setMcpTransport(value as McpTransport)}
              options={[
                { value: 'stdio', label: 'stdio' },
                { value: 'http', label: 'http' },
                { value: 'sse', label: 'sse' }
              ]}
            />

            <Input
              variant="muted"
              placeholder={tr('名称，如 filesystem')}
              value={mcpName}
              onChange={(e) => setMcpName(e.target.value)}
            />

            {mcpTransport === 'stdio' ? (
              <>
                <Input
                  variant="muted"
                  placeholder={tr('启动命令，如 npx')}
                  value={mcpCommand}
                  onChange={(e) => setMcpCommand(e.target.value)}
                />
                <Input
                  variant="muted"
                  placeholder={tr('启动参数（空格分隔，可留空）')}
                  value={mcpArgs}
                  onChange={(e) => setMcpArgs(e.target.value)}
                />
                <Textarea
                  variant="muted"
                  rows={3}
                  placeholder={tr('环境变量（K=V 每行一个，可留空）') + '\nAPI_KEY=...'}
                  value={mcpEnv}
                  onChange={(e) => setMcpEnv(e.target.value)}
                  style={{ fieldSizing: 'fixed' }}
                  className="h-32 min-h-24 w-full resize-y overflow-y-auto text-sm"
                />
              </>
            ) : (
              <>
                <Input
                  variant="muted"
                  placeholder={tr('服务地址，如 https://example.com/mcp')}
                  value={mcpUrl}
                  onChange={(e) => setMcpUrl(e.target.value)}
                />
                <div className="min-w-0 space-y-2">
                  <Segmented
                    ariaLabel={tr('授权方式')}
                    fullWidth
                    value={mcpAuth}
                    onChange={(value) => setMcpAuth(value as McpAuthMode)}
                    options={[
                      { value: 'none', label: tr('无鉴权') },
                      { value: 'oauth', label: 'OAuth' }
                    ]}
                  />
                  {mcpAuth === 'oauth' && (
                    <div className="flex min-w-0 items-center justify-between gap-2 rounded-md border border-border/60 px-2.5 py-2">
                      <span className="min-w-0 text-xs text-muted-foreground">
                        {waitingOAuthId
                          ? tr('正在等待浏览器授权…')
                          : oauthTarget
                            ? oauthStatusText(oauthTarget)
                            : tr('OAuth 未授权')}
                      </span>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {waitingOAuthId ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => oauth.cancel(waitingOAuthId)}
                          >
                            {tr('取消')}
                          </Button>
                        ) : (
                          <>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={oauthBusy || !mcpUrl.trim()}
                              onClick={() => void authorize()}
                            >
                              {oauthTarget?.oauth?.authorized || oauthTarget?.oauth?.needsReauth
                                ? tr('重新授权')
                                : tr('去授权')}
                            </Button>
                            {oauthTarget?.oauth?.authorized && (
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="text-muted-foreground hover:text-destructive"
                                disabled={oauthBusy}
                                onClick={() => void revokeOAuth(oauthTarget.id)}
                              >
                                {tr('注销')}
                              </Button>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  )}
                </div>
                {mcpAuth === 'none' && (
                  <Textarea
                    variant="muted"
                    rows={3}
                    placeholder={tr('请求头（K=V 每行一个，可留空）') + '\nAuthorization=Bearer ...'}
                    value={mcpHeaders}
                    onChange={(e) => setMcpHeaders(e.target.value)}
                    style={{ fieldSizing: 'fixed' }}
                    className="h-32 min-h-24 w-full resize-y overflow-y-auto text-sm"
                  />
                )}
              </>
            )}

            <DialogFooter className="pt-1">
              <Button data-dialog-dismiss="" type="button" size="sm" variant="ghost" onClick={closeMcpForm}>
                {tr('取消')}
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={mcpTransport === 'stdio' ? !mcpCommand.trim() : !mcpUrl.trim()}
              >
                {editingId ? tr('保存') : tr('添加')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* 单个 server 的工具清单：Dialog 呈现 */}
      <Dialog
        open={toolsServerId !== null}
        onOpenChange={(open) => {
          if (!open) setToolsServerId(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{tr('{name} 的工具', { name: toolsServer?.name ?? '' })}</DialogTitle>
            <DialogDescription>
              {tr('连上该 server，列出它提供的工具（列完服务端就断开它）。')}
            </DialogDescription>
          </DialogHeader>

          <div className="max-h-72 space-y-1 overflow-y-auto pr-1">
            {toolsProbe === 'loading' && (
              <div
                role="status"
                aria-label={tr('正在读取工具…')}
                className="space-y-2.5 py-1"
              >
                {[0, 1, 2].map((i) => (
                  <div key={i} className="space-y-1.5">
                    <Skeleton className={cn('h-3', i === 1 ? 'w-20' : 'w-28')} />
                    <Skeleton className={cn('h-2.5', i === 1 ? 'w-3/5' : 'w-4/5')} />
                  </div>
                ))}
              </div>
            )}

            {toolsProbe && toolsProbe !== 'loading' && (
              <>
                {/* 报错可能是多行（主消息 + 子进程 stderr 尾巴），保留换行才看得懂 */}
                {toolsProbe.errors.map((err, i) => (
                  <div
                    key={i}
                    className="whitespace-pre-wrap break-words text-xs text-amber-600 dark:text-amber-500"
                  >
                    ⚠ {err}
                  </div>
                ))}
                {toolsProbe.infos.length === 0 && toolsProbe.errors.length === 0 && (
                  <div className="text-xs text-muted-foreground">{tr('它没有提供任何工具。')}</div>
                )}
                {toolsProbe.infos.map((tool) => (
                  <div key={tool.name} className="text-xs text-muted-foreground">
                    <span className="font-mono text-foreground">{tool.name}</span>
                    {tool.description ? ` — ${tool.description.slice(0, 80)}` : ''}
                  </div>
                ))}
              </>
            )}
          </div>

          <DialogFooter className="pt-1">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => toolsServerId && void loadTools(toolsServerId)}
            >
              {tr('重新读取')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 删除 MCP server：二次确认（写清删的是哪一条 + 连带影响） */}
      <ConfirmDeleteDialog
        open={deleteTarget !== null}
        title={tr('删除 MCP server？')}
        description={
          deleteTarget
            ? tr('「{name}」（{summary}）会从列表里移除，它的工具从下一轮对话起不再注入。删掉就得重新添加。', { name: deleteTarget.name, summary: mcpServerSummary(deleteTarget) })
            : ''
        }
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          const target = deleteTarget
          setDeleteTarget(null)
          if (target) {
            void app.deleteMcpServer(target.id)
            if (target.id === selectedServerId) back()
          }
        }}
      />
    </SettingsPage>
  )
}
