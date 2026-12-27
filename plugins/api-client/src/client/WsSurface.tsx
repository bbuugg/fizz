import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Badge } from '@fizz/ui/badge'
import { Button } from '@fizz/ui/button'
import { Input } from '@fizz/ui/input'
import { Label } from '@fizz/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@fizz/ui/select'
import { Spinner } from '@fizz/ui/spinner'
import { Switch } from '@fizz/ui/switch'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@fizz/ui/tabs'
import { Textarea } from '@fizz/ui/textarea'
import { Save } from 'lucide-react'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { errText, HostIcon, requestTabIcon, useApiData } from './common'
import { SaveRequestDialog } from './SaveRequestDialog'
import { KeyValueTable } from './KeyValueTable'
import { emptyHeader, normalizeHeaders, pairsToHeaders } from './client-utils'
import type { ApiHeaderPair, ApiRequestEntry, WsEvent } from '../shared/types'

// ---------- WebSocket 调试页 ----------

interface WsLogEntry {
  id: string
  kind: 'send' | 'recv' | 'system' | 'error'
  text: string
  at: number
}

function formatWsPayload(encoding: 'text' | 'base64', data: string): string {
  if (encoding === 'base64') return `[base64] ${data}`
  const trimmed = data.trim()
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      return JSON.stringify(JSON.parse(data), null, 2)
    } catch {
      return data
    }
  }
  return data
}

function WsSurface({ ctx }: { ctx: any }) {
  const t = ctx.i18n.t
  const params = ctx.params ?? {}
  const { data } = useApiData(ctx, false)

  const [initialized, setInitialized] = useState(false)
  const [savedId, setSavedId] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [groupId, setGroupId] = useState<string | undefined>(undefined)
  const [url, setUrl] = useState('')
  const [headers, setHeaders] = useState<ApiHeaderPair[]>([emptyHeader()])
  const [subprotocolsText, setSubprotocolsText] = useState('')
  const [rejectUnauthorized, setRejectUnauthorized] = useState(true)
  const [dirty, setDirty] = useState(false)
  const dirtyRef = useRef(false)
  dirtyRef.current = dirty
  const [saving, setSaving] = useState(false)
  const [saveOpen, setSaveOpen] = useState(false)

  const [status, setStatus] = useState<'idle' | 'connecting' | 'open' | 'closed'>('idle')
  const [log, setLog] = useState<WsLogEntry[]>([])
  const [messageText, setMessageText] = useState('')
  const [encoding, setEncoding] = useState<'text' | 'base64'>('text')
  const [tab, setTab] = useState('messages')
  const socketRef = useRef<any>(null)
  const ctxRef = useRef(ctx)
  ctxRef.current = ctx
  const initialIdsRef = useRef<Set<string>>(new Set())

  const appendLog = useCallback((kind: WsLogEntry['kind'], text: string) => {
    setLog((prev) => [...prev.slice(-499), { id: crypto.randomUUID(), kind, text, at: Date.now() }])
  }, [])

  useEffect(() => {
    if (!data || initialized) return
    initialIdsRef.current = new Set(data.requests.map((r) => r.id))
    const requestId = typeof params.requestId === 'string' ? params.requestId : ''
    if (requestId) {
      const req = data.requests.find((r) => r.id === requestId)
      if (req) {
        setSavedId(req.id)
        setName(req.name)
        setGroupId(req.groupId)
        setUrl(req.url)
        setHeaders(normalizeHeaders(req.headers))
        setSubprotocolsText((req.subprotocols ?? []).join(', '))
        setRejectUnauthorized(req.rejectUnauthorized !== false)
      }
    } else if (typeof params.groupId === 'string' && params.groupId) {
      setGroupId(params.groupId)
    }
    setInitialized(true)
  }, [data, initialized, params.requestId, params.groupId])

  useEffect(() => {
    if (!initialized) return
    const title = name.trim() || url.trim() || t("WebSocket")
    ctxRef.current.setTitle(title)
  }, [initialized, name, url])

  // 标签栏图标固定为 WebSocket
  const tabIcon = useMemo(() => requestTabIcon('WS', 'ws'), [])
  useEffect(() => {
    ctxRef.current.setTabIcon?.(tabIcon)
  }, [tabIcon])

  useEffect(() => {
    return () => {
      const socket = socketRef.current
      socketRef.current = null
      if (socket) {
        try {
          socket.send(JSON.stringify({ type: 'close', code: 1000, reason: t("页面关闭") }))
          socket.close()
        } catch {
          // 忽略
        }
      }
    }
  }, [])

  const subprotocols = () =>
    subprotocolsText
      .split(/[,\s]+/)
      .map((s) => s.trim())
      .filter(Boolean)

  const persistRequest = async (nextName: string, nextGroupId: string | undefined) => {
    if (saving) return
    setSaving(true)
    try {
      const list = (await ctxRef.current.rpc('request.save', {
        request: {
          id: savedId ?? '',
          name: nextName.trim(),
          method: 'WS',
          protocol: 'ws',
          url: url.trim(),
          headers,
          body: '',
          bodyType: 'none',
          bodyUrlencoded: [],
          bodyFormFields: [],
          subprotocols: subprotocols(),
          rejectUnauthorized,
          ...(nextGroupId ? { groupId: nextGroupId } : { groupId: '' })
        }
      })) as ApiRequestEntry[]
      const created = savedId
        ? list.find((r) => r.id === savedId)
        : list.find((r) => !initialIdsRef.current.has(r.id))
      if (created) {
        setSavedId(created.id)
        initialIdsRef.current.add(created.id)
      }
      setDirty(false)
      ctxRef.current.notify.success(t("已保存"))
    } catch (err) {
      ctxRef.current.notify.error(t("保存失败：") + errText(err))
    } finally {
      setSaving(false)
    }
  }

  const confirmSaveDialog = async (nextName: string, nextGroupId: string | undefined) => {
    setName(nextName)
    setGroupId(nextGroupId)
    setSaveOpen(false)
    await persistRequest(nextName, nextGroupId)
  }

  const handleEvent = (ev: WsEvent) => {
    if (ev.type === 'open') {
      setStatus('open')
      appendLog('system', t("已连接{proto}{warn}", { proto: ev.protocol ? ` ${t("（子协议：{protocol}）", { protocol: ev.protocol })}` : '', warn: ev.warning ? `；${ev.warning}` : '' }))
    } else if (ev.type === 'message') {
      appendLog('recv', formatWsPayload(ev.encoding, ev.data))
    } else if (ev.type === 'close') {
      setStatus('closed')
      appendLog('system', t("连接已关闭（code {code}{reason}）", { code: ev.code, reason: ev.reason ? `，${ev.reason}` : '' }))
      socketRef.current = null
    } else if (ev.type === 'error') {
      appendLog('error', ev.message)
      ctxRef.current.notify.error(ev.message)
    }
  }

  const connect = () => {
    const target = url.trim()
    if (!target) {
      ctxRef.current.notify.warning(t("请填写 WebSocket 地址"))
      return
    }
    if (!/^wss?:\/\//i.test(target)) {
      ctxRef.current.notify.warning(t("地址需以 ws:// 或 wss:// 开头"))
      return
    }
    if (socketRef.current) {
      try {
        socketRef.current.close()
      } catch {
        // 忽略
      }
      socketRef.current = null
    }
    const connId = crypto.randomUUID()
    const socket = ctxRef.current.openSocket(`connId=${encodeURIComponent(connId)}`)
    socketRef.current = socket
    setStatus('connecting')
    appendLog('system', t("正在连接 {target} …", { target: target }))
    socket.onMessage((raw: any) => {
      const text = typeof raw === 'string' ? raw : new TextDecoder().decode(raw)
      try {
        const ev = JSON.parse(text) as WsEvent
        handleEvent(ev)
      } catch {
        // 非协议帧忽略
      }
    })
    socket.onClose(() => {
      if (socketRef.current === socket) {
        socketRef.current = null
        setStatus('closed')
        appendLog('system', t("中继连接已断开"))
      }
    })
    socket.send(
      JSON.stringify({
        type: 'connect',
        options: {
          url: target,
          headers: pairsToHeaders(headers),
          protocols: subprotocols(),
          rejectUnauthorized
        }
      })
    )
  }

  const disconnect = () => {
    const socket = socketRef.current
    if (!socket) return
    try {
      socket.send(JSON.stringify({ type: 'close', code: 1000, reason: t("用户断开") }))
      socket.close()
    } catch {
      // 忽略
    }
    socketRef.current = null
    setStatus('closed')
    appendLog('system', t("已断开连接"))
  }

  const sendMessage = () => {
    const socket = socketRef.current
    if (!socket || status !== 'open') {
      ctxRef.current.notify.warning(t("连接尚未就绪"))
      return
    }
    if (!messageText) return
    try {
      socket.send(
        JSON.stringify({
          type: 'send',
          data: messageText,
          encoding
        })
      )
      appendLog('send', formatWsPayload(encoding, messageText))
    } catch (err) {
      ctxRef.current.notify.error(t("发送失败：") + errText(err))
    }
  }

  const statusLabel =
    status === 'open' ? t("已连接") : status === 'connecting' ? t("连接中…") : status === 'closed' ? t("已断开") : t("未连接")

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <div className="flex flex-col gap-2 border-b p-3">
        <div className="flex items-center gap-2">
          <Input variant="muted"
            className="h-8 min-w-0 flex-1 bg-transparent px-1 text-sm font-semibold"
            value={name}
            placeholder={t("连接名称")}
            onChange={(e) => {
              setName(e.target.value)
              setDirty(true)
            }}
          />
          <Badge variant={status === 'open' ? 'secondary' : 'outline'} className="shrink-0">{statusLabel}</Badge>
          <Button
            size="sm"
            variant="outline"
            className="h-8 shrink-0 gap-1.5"
            disabled={saving}
            onClick={() => setSaveOpen(true)}
          >
            {saving ? <Spinner className="size-3.5" /> : <Save className="size-3.5" />}
            <span>{t("保存")}</span>
          </Button>
        </div>
        <div className="flex items-center gap-2">
          <Input variant="muted"
            className="h-8 flex-1 font-mono text-xs"
            value={url}
            placeholder="wss://echo.websocket.org"
            onChange={(e) => {
              setUrl(e.target.value)
              setDirty(true)
            }}
          />
          {status === 'open' || status === 'connecting' ? (
            <Button size="sm" variant="destructive" onClick={disconnect}>{' '}{t("断开")}{' '}</Button>
          ) : (
            <Button size="sm" className="gap-1" onClick={connect}>
              <HostIcon name="Play" className="size-3.5" />{' '}{t("连接")}{' '}</Button>
          )}
        </div>
      </div>

      <Tabs value={tab} onValueChange={setTab} className="flex min-h-0 flex-1 flex-col">
        <div className="flex items-center gap-2 border-b px-3 py-1.5">
          <TabsList className="h-7">
            <TabsTrigger value="messages">{t("消息")}</TabsTrigger>
            <TabsTrigger value="settings">{t("连接设置")}</TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="settings" className="min-h-0 flex-1 overflow-auto p-3">
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-2">
              <span className="text-xs font-medium text-muted-foreground">{t("握手请求头")}</span>
              <KeyValueTable
                t={t}
                rows={headers}
                onChange={(next) => {
                  setHeaders(next)
                  setDirty(true)
                }}
                keyPlaceholder={t("Header 名称")}
                valuePlaceholder={t("Header 值")}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="api-ws-protocols">{t("子协议（逗号分隔）")}</Label>
              <Input variant="muted"
                id="api-ws-protocols"
                className="h-8 font-mono text-xs"
                value={subprotocolsText}
                placeholder={t("例如：graphql-ws, graphql-transport-ws")}
                onChange={(e) => {
                  setSubprotocolsText(e.target.value)
                  setDirty(true)
                }}
              />
            </div>
            <div className="flex items-center gap-2">
              <Switch
                id="api-ws-tls"
                checked={rejectUnauthorized}
                onCheckedChange={(checked: boolean) => {
                  setRejectUnauthorized(checked)
                  setDirty(true)
                }}
              />
              <Label htmlFor="api-ws-tls">{t("校验 TLS 证书（关闭后可连接 wss 自签证书）")}</Label>
            </div>
          </div>
        </TabsContent>
        <TabsContent value="messages" className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 overflow-auto p-3">
            {!log.length ? (
              <div className="flex h-full items-center justify-center text-xs text-muted-foreground">{' '}{t("连接后这里显示收发的消息")}{' '}</div>
            ) : (
              <div className="flex flex-col gap-2">
                {log.map((entry) => (
                  <div
                    key={entry.id}
                    className={cn(
                      'rounded-md border px-2 py-1.5 text-xs',
                      entry.kind === 'error' && 'border-destructive/40'
                    )}
                  >
                    <div className="mb-1 flex items-center gap-2 text-[10px] text-muted-foreground">
                      <span
                        className={cn(
                          'font-medium',
                          entry.kind === 'send' && 'text-blue-500',
                          entry.kind === 'recv' && 'text-emerald-500',
                          entry.kind === 'error' && 'text-destructive'
                        )}
                      >
                        {entry.kind === 'send'
                          ? t("↑ 发送")
                          : entry.kind === 'recv'
                            ? t("↓ 接收")
                            : entry.kind === 'error'
                              ? t("错误")
                              : t("系统")}
                      </span>
                      <span>{new Date(entry.at).toLocaleTimeString()}</span>
                    </div>
                    <pre className="whitespace-pre-wrap break-all font-mono text-xs text-foreground">
                      {entry.text}
                    </pre>
                  </div>
                ))}
              </div>
            )}
          </div>
          <div className="flex flex-col gap-2 border-t p-3">
            <div className="flex items-center gap-2">
              <Select value={encoding} onValueChange={(v: string) => setEncoding(v as 'text' | 'base64')}>
                <SelectTrigger variant="muted" className="h-8 w-28">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="text">{t("文本")}</SelectItem>
                  <SelectItem value="base64">Base64</SelectItem>
                </SelectContent>
              </Select>
              <div className="flex-1" />
              <Button
                size="xs"
                variant="outline"
                disabled={!log.length}
                onClick={() => setLog([])}
              >{' '}{t("清空日志")}{' '}</Button>
            </div>
            <Textarea variant="muted"
              className="min-h-20 font-mono text-xs"
              value={messageText}
              placeholder={encoding === 'base64' ? t("输入 Base64 内容") : t("输入要发送的消息")}
              onChange={(e) => setMessageText(e.target.value)}
              onKeyDown={(e: any) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                  e.preventDefault()
                  sendMessage()
                }
              }}
            />
            <div className="flex justify-end">
              <Button size="sm" disabled={status !== 'open' || !messageText} onClick={sendMessage}>{' '}{t("发送")}{' '}</Button>
            </div>
          </div>
        </TabsContent>
      </Tabs>

      <SaveRequestDialog
        ctx={ctx}
        open={saveOpen}
        onOpenChange={setSaveOpen}
        groups={data?.groups ?? []}
        defaultName={name.trim() || url.trim()}
        defaultGroupId={groupId}
        saving={saving}
        onConfirm={confirmSaveDialog}
      />
    </div>
  )
}

export { WsSurface }
