import { useEffect, useMemo, useRef, useState } from 'react'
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@fizz/ui/tabs'
import MonacoEditor from '@fizz/agent-kit/features/files/MonacoEditor'
import { useDragResize } from '@fizz/agent-kit/shared/components/ResizeHandle'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { buildGroupOptions, errText, HostIcon, useApiData } from './common'
import { KeyValueTable, FormFieldTable } from './KeyValueTable'
import {
  BODY_TYPES,
  bodyLanguageOf,
  buildSendRequest,
  contentTypeForBodyType,
  contentTypeOf,
  emptyFormField,
  emptyHeader,
  formatBody,
  formatBytes,
  isFormContentType,
  METHODS,
  normalizeFormFields,
  normalizeHeaders,
  parseQueryParams,
  requestNameOf,
  serializeParams,
  setContentType,
  tidyHeaderRows,
  withQuery
} from './client-utils'
import type {
  ApiBodyType,
  ApiFormField,
  ApiHeaderPair,
  ApiHttpResponse,
  ApiRequestEntry
} from '../shared/types'

/** 响应面板高度占比的默认值与上下限（拖动分隔条时按此范围夹取） */
const RES_RATIO_DEFAULT = 0.45
const RES_RATIO_MIN = 0.15
const RES_RATIO_MAX = 0.8
/** 请求构造区至少保留的高度（px）：只卡比例的话窗口一矮仍能把请求区压成 0 */
const MIN_REQ_PANE_H = 120

// ---------- HTTP 请求页 ----------

function RequestSurface({ ctx }: { ctx: any }) {
  const t = ctx.i18n.t
  const params = ctx.params ?? {}
  const { data } = useApiData(ctx, false)

  const [initialized, setInitialized] = useState(false)
  const [savedId, setSavedId] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [groupId, setGroupId] = useState<string | undefined>(undefined)
  const [method, setMethod] = useState('GET')
  const [url, setUrl] = useState('')
  const [headers, setHeaders] = useState<ApiHeaderPair[]>([emptyHeader()])
  const [paramsRows, setParamsRows] = useState<ApiHeaderPair[]>([emptyHeader()])
  const [bodyType, setBodyType] = useState<ApiBodyType>('raw')
  const [body, setBody] = useState('')
  const [urlencoded, setUrlencoded] = useState<ApiHeaderPair[]>([emptyHeader()])
  const [formFields, setFormFields] = useState<ApiFormField[]>([emptyFormField()])
  const [dirty, setDirty] = useState(false)
  const dirtyRef = useRef(false)
  dirtyRef.current = dirty

  const [response, setResponse] = useState<ApiHttpResponse | null>(null)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [formatJson, setFormatJson] = useState(true)
  const [respTab, setRespTab] = useState('body')
  const [saving, setSaving] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const confirmResolveRef = useRef<((ok: boolean) => void) | null>(null)
  const [saveOpen, setSaveOpen] = useState(false)
  const [saveGroupId, setSaveGroupId] = useState<string | undefined>(undefined)
  const [saveName, setSaveName] = useState('')
  const [resRatio, setResRatio] = useState(RES_RATIO_DEFAULT)

  const rootRef = useRef<HTMLDivElement | null>(null)
  const reqRowRef = useRef<HTMLDivElement | null>(null)
  const sendIdRef = useRef('')
  const cancelledRef = useRef(false)
  const ctxRef = useRef(ctx)
  ctxRef.current = ctx
  const initialIdsRef = useRef<Set<string>>(new Set())

  const markDirty = () => setDirty(true)

  // 初始化：只做一次
  useEffect(() => {
    if (!data || initialized) return
    initialIdsRef.current = new Set(data.requests.map((r) => r.id))
    const requestId = typeof params.requestId === 'string' ? params.requestId : ''
    const historyId = typeof params.historyId === 'string' ? params.historyId : ''
    if (requestId) {
      const req = data.requests.find((r) => r.id === requestId)
      if (req) {
        setSavedId(req.id)
        setName(req.name)
        setGroupId(req.groupId)
        setMethod(req.method || 'GET')
        setUrl(req.url)
        setHeaders(normalizeHeaders(req.headers))
        setParamsRows(tidyHeaderRows(parseQueryParams(req.url).length ? parseQueryParams(req.url) : [emptyHeader()]))
        setBodyType(req.bodyType ?? 'raw')
        setBody(req.body ?? '')
        setUrlencoded(normalizeHeaders(req.bodyUrlencoded))
        setFormFields(normalizeFormFields(req.bodyFormFields))
      }
    } else if (historyId) {
      const entry = data.history.find((h) => h.id === historyId)
      if (entry) {
        setMethod(entry.method || 'GET')
        setUrl(entry.url)
        setHeaders(normalizeHeaders(entry.headers))
        setParamsRows(tidyHeaderRows(parseQueryParams(entry.url).length ? parseQueryParams(entry.url) : [emptyHeader()]))
        setBodyType(entry.bodyType ?? 'raw')
        setBody(entry.body ?? '')
        setUrlencoded(normalizeHeaders(entry.bodyUrlencoded))
        setFormFields(normalizeFormFields(entry.bodyFormFields))
      }
    } else if (typeof params.groupId === 'string' && params.groupId) {
      setGroupId(params.groupId)
    }
    setInitialized(true)
  }, [data, initialized, params.requestId, params.historyId, params.groupId])

  // 标题
  useEffect(() => {
    if (!initialized) return
    const title = name.trim() || requestNameOf(method, url) || t("接口调试")
    ctxRef.current.setTitle(title)
  }, [initialized, name, method, url])

  // 关闭守卫
  useEffect(() => {
    if (!initialized) return
    ctxRef.current.setCloseGuard(async () => {
      if (!dirtyRef.current) return true
      return await new Promise<boolean>((resolve) => {
        confirmResolveRef.current = resolve
        setConfirmOpen(true)
      })
    })
    return () => ctxRef.current.setCloseGuard(null)
  }, [initialized])

  const resolveConfirm = (ok: boolean) => {
    setConfirmOpen(false)
    const resolve = confirmResolveRef.current
    confirmResolveRef.current = null
    resolve?.(ok)
  }

  const changeBodyType = (next: ApiBodyType) => {
    setBodyType(next)
    markDirty()
    if (next === 'none') return
    const canonical = contentTypeForBodyType(next)
    const current = contentTypeOf(headers)
    if (canonical && (!current.trim() || isFormContentType(current))) {
      setHeaders((prev) => setContentType(prev, canonical))
    } else if (!canonical && isFormContentType(current)) {
      setHeaders((prev) => setContentType(prev, 'application/json'))
    }
  }

  const onUrlChange = (next: string) => {
    setUrl(next)
    const parsed = parseQueryParams(next)
    setParamsRows(tidyHeaderRows(parsed.length ? parsed : [emptyHeader()]))
    markDirty()
  }

  const applyParams = (next: ApiHeaderPair[]) => {
    const tidy = tidyHeaderRows(next)
    setParamsRows(tidy)
    setUrl((prev) => withQuery(prev, serializeParams(tidy)))
    markDirty()
  }

  const saveRequest = async () => {
    if (saving) return
    setSaving(true)
    try {
      const list = (await ctxRef.current.rpc('request.save', {
        request: {
          id: savedId ?? '',
          name: name.trim(),
          method,
          url: url.trim(),
          headers,
          body,
          bodyType,
          bodyUrlencoded: urlencoded,
          bodyFormFields: formFields,
          protocol: 'http',
          ...(groupId ? { groupId } : { groupId: '' })
        }
      })) as ApiRequestEntry[]
      let created: ApiRequestEntry | undefined
      if (savedId) created = list.find((r) => r.id === savedId)
      else created = list.find((r) => !initialIdsRef.current.has(r.id))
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

  const openSaveDialog = () => {
    setSaveName(name.trim() || requestNameOf(method, url))
    setSaveGroupId(groupId)
    setSaveOpen(true)
  }

  const confirmSaveDialog = async () => {
    setName(saveName)
    setGroupId(saveGroupId)
    setSaveOpen(false)
    // 让 state 先落到闭包里再保存：直接传值更稳
    setSaving(true)
    try {
      const list = (await ctxRef.current.rpc('request.save', {
        request: {
          id: savedId ?? '',
          name: saveName.trim(),
          method,
          url: url.trim(),
          headers,
          body,
          bodyType,
          bodyUrlencoded: urlencoded,
          bodyFormFields: formFields,
          protocol: 'http',
          ...(saveGroupId ? { groupId: saveGroupId } : { groupId: '' })
        }
      })) as ApiRequestEntry[]
      let created: ApiRequestEntry | undefined
      if (savedId) created = list.find((r) => r.id === savedId)
      else created = list.find((r) => !initialIdsRef.current.has(r.id))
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

  const send = async () => {
    if (sending) return
    const trimmed = url.trim()
    if (!trimmed) {
      setError(t("请填写请求地址"))
      return
    }
    setSending(true)
    setError(null)
    setResponse(null)
    const sendId = crypto.randomUUID()
    sendIdRef.current = sendId
    cancelledRef.current = false
    let res: ApiHttpResponse | null = null
    try {
      res = (await ctxRef.current.rpc('http.send', {
        sendId,
        request: buildSendRequest({
          method,
          url: trimmed,
          headers,
          bodyType,
          body,
          urlencoded,
          formFields
        })
      })) as ApiHttpResponse
    } catch (err) {
      setError(errText(err))
      ctxRef.current.notify.error(t("请求失败：") + errText(err))
    } finally {
      setSending(false)
      sendIdRef.current = ''
      if (cancelledRef.current) {
        cancelledRef.current = false
        setError(t("请求已取消"))
        ctxRef.current.notify.info(t("请求已取消"))
      } else if (res) {
        setResponse(res)
        if (res.error) ctxRef.current.notify.error(t("请求失败：") + res.error)
        void ctxRef.current
          .rpc('history.add', {
            entry: {
              id: crypto.randomUUID(),
              method,
              url: trimmed,
              headers,
              body,
              bodyType,
              bodyUrlencoded: urlencoded,
              bodyFormFields: formFields,
              status: res.status,
              statusText: res.statusText,
              timeMs: res.timeMs,
              at: Date.now()
            }
          })
          .catch(() => undefined)
      }
    }
  }

  const cancelSend = () => {
    const id = sendIdRef.current
    if (!id) return
    cancelledRef.current = true
    void ctxRef.current.rpc('http.abort', { sendId: id }).catch(() => undefined)
  }

  const onKeyDown = (e: any) => {
    const mod = e.ctrlKey || e.metaKey
    if (!mod) return
    if (e.key.toLowerCase() === 's') {
      e.preventDefault()
      if (sending || saving) return
      void saveRequest()
    } else if (e.key === 'Enter') {
      e.preventDefault()
      if (sending) cancelSend()
      else void send()
    }
  }

  const respContentType = useMemo(() => {
    if (!response) return ''
    const key = Object.keys(response.headers).find((k) => k.toLowerCase() === 'content-type')
    return key ? response.headers[key] : ''
  }, [response])

  /**
   * 拖动分隔条调整响应面板高度。
   *
   * 高度按页面根容器高度换算成比例（窗口缩放后仍正确）；上限由「请求构造区至少留
   * MIN_REQ_PANE_H」反推，避免把请求区压成 0。指针管线复用宿主的 `useDragResize`
   * （touch-action + 幂等收尾），手机上也能拖。
   */
  const startResize = useDragResize<{ total: number; startRatio: number; maxRatio: number }>({
    axis: 'y',
    onStart: () => {
      const rootRect = rootRef.current?.getBoundingClientRect()
      const rowRect = reqRowRef.current?.getBoundingClientRect()
      if (!rootRect || !rowRect || rootRect.height <= 0) return null
      const total = rootRect.height
      const fixedAbove = rowRect.bottom - rootRect.top
      return {
        total,
        startRatio: resRatio,
        maxRatio: Math.min(
          RES_RATIO_MAX,
          Math.max(RES_RATIO_MIN, (total - fixedAbove - MIN_REQ_PANE_H) / total)
        )
      }
    },
    // 向上拖（deltaY 为负）= 响应区变高
    onMove: (deltaY, drag) =>
      setResRatio(
        Math.min(drag.maxRatio, Math.max(RES_RATIO_MIN, drag.startRatio - deltaY / drag.total))
      )
  })

  const showResponse = Boolean(response) || sending

  const displayBody = response
    ? formatBody(response.body, respContentType, formatJson)
    : ''

  const bodyLang = bodyLanguageOf(contentTypeOf(headers))
  const groupOptions = buildGroupOptions(data?.groups ?? [])

  const copyResponse = () => {
    if (!response) return
    void navigator.clipboard?.writeText(response.body)
    ctxRef.current.notify.success(t("已复制响应体"))
  }

  const saveResponse = async () => {
    if (!response) return
    try {
      const saved = await ctxRef.current.saveFile(
        'response.txt',
        new TextEncoder().encode(response.body)
      )
      if (saved) ctxRef.current.notify.success(t("响应已保存"))
    } catch (err) {
      ctxRef.current.notify.error(t("保存失败：") + errText(err))
    }
  }

  return (
    <div ref={rootRef} className="flex h-full min-h-0 flex-col bg-background" onKeyDown={onKeyDown}>
      <div className="flex flex-col gap-2 border-b p-3">
        <div className="flex flex-wrap items-center gap-2">
          <Input variant="muted"
            className="h-8 w-40 text-sm"
            value={name}
            placeholder={t("请求名称")}
            onChange={(e) => {
              setName(e.target.value)
              markDirty()
            }}
          />
          <Select
            value={groupId || '__none__'}
            onValueChange={(value: string) => {
              setGroupId(value === '__none__' ? undefined : value)
              markDirty()
            }}
          >
            <SelectTrigger variant="muted" className="h-8 w-40">
              <SelectValue placeholder={t("未分组")} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__none__">{t("未分组")}</SelectItem>
              {groupOptions.map((opt) => (
                <SelectItem key={opt.id} value={opt.id}>
                  {opt.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button size="sm" variant="outline" disabled={saving} onClick={() => void saveRequest()}>
            {saving ? <Spinner className="size-3.5" /> : t("保存")}
          </Button>
          {dirty && <span className="text-xs text-muted-foreground">{t("未保存")}</span>}
          <div className="flex-1" />
          {savedId && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() =>
                ctxRef.current.openView({
                  surfaceId: 'ws',
                  params: { draft: Date.now() },
                  label: t("WebSocket 调试"),
                  title: t("WebSocket 调试")
                })
              }
            >{' '}{t("WebSocket 调试")}{' '}</Button>
          )}
        </div>
        <div ref={reqRowRef} className="flex items-center gap-2">
          <Select value={method} onValueChange={(v: string) => { setMethod(v); markDirty() }}>
            <SelectTrigger variant="muted" className="h-8 w-24 font-mono">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {METHODS.map((m) => (
                <SelectItem key={m} value={m}>
                  {m}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Input variant="muted"
            className="h-8 flex-1 font-mono text-xs"
            value={url}
            placeholder="https://api.example.com/users?id=1"
            onChange={(e) => onUrlChange(e.target.value)}
          />
          {sending ? (
            <Button size="sm" variant="destructive" className="gap-1" onClick={cancelSend}>
              <HostIcon name="Square" className="size-3.5" />{' '}{t("取消")}{' '}</Button>
          ) : (
            <Button size="sm" className="gap-1" onClick={() => void send()}>
              <HostIcon name="Play" className="size-3.5" />{' '}{t("发送")}{' '}</Button>
          )}
        </div>
        {error && <div className="text-xs text-destructive">{error}</div>}
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden p-3">
        <Tabs defaultValue="params" className="flex min-h-0 flex-1 flex-col gap-2">
          <TabsList className="w-fit shrink-0">
            <TabsTrigger value="params">Params</TabsTrigger>
            <TabsTrigger value="headers">Headers</TabsTrigger>
            <TabsTrigger value="body">Body</TabsTrigger>
          </TabsList>
          <TabsContent value="params" className="min-h-0 flex-1 overflow-auto">
            <KeyValueTable
              t={t}
              rows={paramsRows}
              onChange={applyParams}
              keyPlaceholder={t("参数名")}
              valuePlaceholder={t("参数值")}
            />
          </TabsContent>
          <TabsContent value="headers" className="min-h-0 flex-1 overflow-auto">
            <KeyValueTable
              t={t}
              rows={headers}
              onChange={(next) => {
                setHeaders(next)
                markDirty()
              }}
              keyPlaceholder={t("Header 名称")}
              valuePlaceholder={t("Header 值")}
            />
          </TabsContent>
          <TabsContent value="body" className="flex min-h-0 flex-1 flex-col gap-2 overflow-auto">
            <div className="flex shrink-0 flex-wrap gap-1.5">
              {BODY_TYPES.map((item) => (
                <Button
                  key={item.value}
                  size="xs"
                  variant={bodyType === item.value ? 'default' : 'outline'}
                  onClick={() => changeBodyType(item.value)}
                >
                  {item.label}
                </Button>
              ))}
            </div>
            {bodyType === 'none' && (
              <div className="py-6 text-center text-xs text-muted-foreground">{t("该请求不发送请求体")}</div>
            )}
            {bodyType === 'raw' && (
              <div className="min-h-0 flex-1 overflow-hidden rounded-md border">
                <MonacoEditor
                  value={body}
                  language={bodyLang}
                  onChange={(value: string) => {
                    setBody(value)
                    markDirty()
                  }}
                  showHeader
                />
              </div>
            )}
            {bodyType === 'x-www-form-urlencoded' && (
              <KeyValueTable
                t={t}
                rows={urlencoded}
                onChange={(next) => {
                  setUrlencoded(next)
                  markDirty()
                }}
                keyPlaceholder={t("字段名")}
                valuePlaceholder={t("字段值")}
              />
            )}
            {bodyType === 'form-data' && (
              <FormFieldTable
                rows={formFields}
                ctx={ctx}
                onChange={(next) => {
                  setFormFields(next)
                  markDirty()
                }}
              />
            )}
          </TabsContent>
        </Tabs>
      </div>

      {/* 未发送且没有响应时不占位置；发送中 / 有响应才显示响应面板 */}
      {showResponse && (
        <>
        {/* 拖拽条：调整响应面板高度（触摸安全指针管线走宿主 useDragResize） */}
        <div
          role="separator"
          aria-orientation="horizontal"
          aria-label={t("调整响应面板高度")}
          className="group/resize relative z-20 -my-2 h-4 shrink-0 cursor-row-resize touch-none select-none [-webkit-touch-callout:none] sm:-my-1 sm:h-2"
          title={t("拖动调整响应面板高度")}
          onPointerDown={startResize}
        >
          <div className="pointer-events-none absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-border transition-colors group-hover/resize:bg-primary/40" />
        </div>

        <div
          className="flex shrink-0 flex-col overflow-hidden border-t bg-background"
          style={{ height: `${Math.round(resRatio * 100)}%` }}
        >
          <div className="flex flex-wrap items-center gap-2 px-3 py-2">
            {response && (
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setRespTab('body')}
                  className={cn(
                    'flex flex-col items-center gap-1.5 text-sm transition-colors',
                    respTab === 'body'
                      ? 'font-medium text-foreground'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  <span>{t("响应体")}</span>
                  <span
                    aria-hidden
                    style={{
                      width: 16,
                      height: 2,
                      borderRadius: 9999,
                      background: respTab === 'body' ? 'var(--primary)' : 'transparent'
                    }}
                  />
                </button>
                <button
                  type="button"
                  onClick={() => setRespTab('headers')}
                  className={cn(
                    'flex flex-col items-center gap-1.5 text-sm transition-colors',
                    respTab === 'headers'
                      ? 'font-medium text-foreground'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  <span>{t("响应头（{length}）", { length: Object.keys(response.headers).length })}</span>
                  <span
                    aria-hidden
                    style={{
                      width: 16,
                      height: 2,
                      borderRadius: 9999,
                      background: respTab === 'headers' ? 'var(--primary)' : 'transparent'
                    }}
                  />
                </button>
              </div>
            )}
            {sending && <Spinner className="size-3.5 text-muted-foreground" />}
            {response && (
              <>
                <Badge
                  variant={response.ok ? 'secondary' : 'destructive'}
                  className="font-mono"
                >
                  {response.status || 'ERR'} {response.statusText}
                </Badge>
                <span className="text-xs text-muted-foreground">{response.timeMs} ms</span>
                <span className="text-xs text-muted-foreground">
                  {formatBytes(new TextEncoder().encode(response.body).length)}
                </span>
                <div className="flex-1" />
                <Button
                  size="xs"
                  variant={formatJson ? 'default' : 'outline'}
                  onClick={() => setFormatJson((v) => !v)}
                >{' '}{t("格式化")}{' '}</Button>
                <Button size="xs" variant="outline" onClick={copyResponse}>{' '}{t("复制")}{' '}</Button>
                <Button size="xs" variant="outline" onClick={() => void saveResponse()}>{' '}{t("保存")}{' '}</Button>
              </>
            )}
            {response?.error && (
              <span className="w-full truncate text-xs text-destructive" title={response.error}>
                {response.error}
              </span>
            )}
          </div>
          {!response ? (
            <div className="flex flex-1 items-center justify-center text-xs text-muted-foreground">
              {t("请求中…")}
            </div>
          ) : respTab === 'headers' ? (
            <div className="min-h-0 flex-1 overflow-auto p-3">
              <div className="flex flex-col gap-1 font-mono text-xs">
                {Object.entries(response.headers).map(([k, v]) => (
                  <div key={k} className="flex gap-2">
                    <span className="w-48 shrink-0 text-muted-foreground">{k}</span>
                    <span className="min-w-0 flex-1 break-all text-foreground">{v}</span>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="min-h-0 flex-1 overflow-hidden">
              <MonacoEditor
                value={displayBody}
                language={bodyLanguageOf(respContentType)}
                readOnly
                showHeader={false}
              />
            </div>
          )}
        </div>
        </>
      )}

      <Dialog open={saveOpen} onOpenChange={setSaveOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("保存请求")}</DialogTitle>
            <DialogDescription>{t("保存到分组后可在侧边栏里再次打开。")}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="api-request-save-name">{t("请求名称")}</Label>
              <Input variant="muted"
                id="api-request-save-name"
                value={saveName}
                placeholder={t("留空则显示为「方法 + 地址」")}
                onChange={(e) => setSaveName(e.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label>{t("分组")}</Label>
              <Select
                value={saveGroupId || '__none__'}
                onValueChange={(value: string) =>
                  setSaveGroupId(value === '__none__' ? undefined : value)
                }
              >
                <SelectTrigger variant="muted" className="w-full">
                  <SelectValue placeholder={t("未分组")} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">{t("未分组")}</SelectItem>
                  {groupOptions.map((opt) => (
                    <SelectItem key={opt.id} value={opt.id}>
                      {opt.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSaveOpen(false)}>{' '}{t("取消")}{' '}</Button>
            <Button disabled={saving} onClick={() => void confirmSaveDialog()}>{' '}{t("保存")}{' '}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={confirmOpen}
        onOpenChange={(open: boolean) => {
          if (!open) resolveConfirm(false)
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("有未保存的修改")}</DialogTitle>
            <DialogDescription>{t("关闭后未保存的修改会丢失。")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => resolveConfirm(false)}>{' '}{t("继续编辑")}{' '}</Button>
            <Button
              variant="destructive"
              onClick={() => {
                resolveConfirm(true)
              }}
            >{' '}{t("不保存关闭")}{' '}</Button>
            <Button
              onClick={async () => {
                await saveRequest()
                resolveConfirm(true)
              }}
            >{' '}{t("保存并关闭")}{' '}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

export { RequestSurface }
