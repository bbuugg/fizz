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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@fizz/ui/select'
import { Spinner } from '@fizz/ui/spinner'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@fizz/ui/tabs'
import { Braces, Copy, Save } from 'lucide-react'
import MonacoEditor from '@fizz/agent-kit/features/files/MonacoEditor'
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@fizz/ui/resizable'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { errText, HostIcon, IconTip, requestTabIcon, useApiData } from './common'
import { useRequestSave } from './use-request-save'
import { SaveRequestDialog } from './SaveRequestDialog'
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
  ApiHttpResponse
} from '../shared/types'

/** 两行工具栏（32 + 8 + 32）之外，给请求构造区至少留 120px。 */
const MIN_REQUEST_HEIGHT = 72 + 120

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
  const { saving, saveOpen, setSaveOpen, save, persist, confirmSaveDialog, isDirty } = useRequestSave(ctx, initialized, {
    id: savedId ?? '', name, method, url: url.trim(), headers, body, bodyType,
    bodyUrlencoded: urlencoded, bodyFormFields: formFields, protocol: 'http'
  }, setName, setSavedId)

  const [response, setResponse] = useState<ApiHttpResponse | null>(null)
  const [sending, setSending] = useState(false)
  const [formatJson, setFormatJson] = useState(true)
  const [respTab, setRespTab] = useState('body')
  const [confirmOpen, setConfirmOpen] = useState(false)
  const confirmResolveRef = useRef<((ok: boolean) => void) | null>(null)
  const sendIdRef = useRef('')
  const cancelledRef = useRef(false)
  const ctxRef = useRef(ctx)
  ctxRef.current = ctx

  // 初始化：只做一次
  useEffect(() => {
    if (!data || initialized) return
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
    const title = name.trim() || requestNameOf(method, url) || t("HTTP 请求")
    ctxRef.current.setTitle(title)
  }, [initialized, name, method, url])

  // 标签栏图标跟随请求方法
  const tabIcon = useMemo(() => requestTabIcon(method, 'http'), [method])
  useEffect(() => {
    ctxRef.current.setTabIcon?.(tabIcon)
  }, [tabIcon])

  // 关闭守卫
  useEffect(() => {
    if (!initialized) return
    ctxRef.current.setCloseGuard(async () => {
      if (!isDirty()) return true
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
  }

  const applyParams = (next: ApiHeaderPair[]) => {
    const tidy = tidyHeaderRows(next)
    setParamsRows(tidy)
    setUrl((prev) => withQuery(prev, serializeParams(tidy)))
  }

  const send = async () => {
    if (sending) return
    const trimmed = url.trim()
    if (!trimmed) {
      ctxRef.current.notify.warning(t("请填写请求地址"))
      return
    }
    setSending(true)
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
      ctxRef.current.notify.error(t("请求失败：") + errText(err))
    } finally {
      setSending(false)
      sendIdRef.current = ''
      if (cancelledRef.current) {
        cancelledRef.current = false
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
      save()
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

  const showResponse = Boolean(response) || sending

  const displayBody = response
    ? formatBody(response.body, respContentType, formatJson)
    : ''

  const bodyLang = bodyLanguageOf(contentTypeOf(headers))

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
    <ResizablePanelGroup orientation="vertical" className="min-h-0 bg-background" onKeyDown={onKeyDown}>
      <ResizablePanel minSize={MIN_REQUEST_HEIGHT} className="flex min-h-0 flex-col">
      <div className="flex flex-col gap-2 px-3">
        <div className="flex items-center gap-2">
          <Input variant="muted"
            className="h-8 min-w-0 flex-1 bg-transparent px-1 text-sm font-semibold"
            value={name}
            placeholder={t("请求名称")}
            onChange={(e) => {
              setName(e.target.value)
            }}
          />
          <Button
            size="sm"
            variant="outline"
            className="h-8 shrink-0 gap-1.5"
            disabled={!initialized || saving}
            onClick={save}
          >
            {saving ? <Spinner className="size-3.5" /> : <Save className="size-3.5" />}
            <span>{t("保存")}</span>
          </Button>
        </div>
        <div className="flex items-center gap-2">
          <Select value={method} onValueChange={setMethod}>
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
              onChange={setHeaders}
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
                  onChange={setBody}
                  showHeader
                />
              </div>
            )}
            {bodyType === 'x-www-form-urlencoded' && (
              <KeyValueTable
                t={t}
                rows={urlencoded}
                onChange={setUrlencoded}
                keyPlaceholder={t("字段名")}
                valuePlaceholder={t("字段值")}
              />
            )}
            {bodyType === 'form-data' && (
              <FormFieldTable
                rows={formFields}
                ctx={ctx}
                onChange={setFormFields}
              />
            )}
          </TabsContent>
        </Tabs>
      </div>
      </ResizablePanel>

      {/* 未发送且没有响应时不占位置；发送中 / 有响应才显示响应面板 */}
      {showResponse && (
        <ResizableHandle
          withHandle
          aria-label={t("调整响应面板高度")}
          title={t("拖动调整响应面板高度")}
        />
      )}
      {showResponse && (
        <ResizablePanel
          defaultSize="45%"
          minSize="15%"
          maxSize="80%"
          className="flex min-h-0 flex-col overflow-hidden bg-background"
        >
          <div className="flex flex-wrap items-center gap-2 px-3">
            {response && (
              <div className="flex items-center gap-3">
                {(['body', 'headers'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    aria-pressed={respTab === tab}
                    onClick={() => setRespTab(tab)}
                    className={cn(
                      'inline-flex h-8 items-center text-sm transition-colors',
                      respTab === tab
                        ? 'font-medium text-foreground'
                        : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    {tab === 'body'
                      ? t("响应体")
                      : t("响应头（{length}）", { length: Object.keys(response.headers).length })}
                  </button>
                ))}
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
                <div className="ml-auto flex items-center gap-1">
                  <IconTip label={t("格式化")}>
                    <Button
                      size="icon-sm"
                      variant="bare"
                      aria-label={t("格式化")}
                      aria-pressed={formatJson}
                      onClick={() => setFormatJson((v) => !v)}
                    >
                      <Braces aria-hidden="true" />
                    </Button>
                  </IconTip>
                  <IconTip label={t("复制")}>
                    <Button size="icon-sm" variant="bare" aria-label={t("复制")} onClick={copyResponse}>
                      <Copy aria-hidden="true" />
                    </Button>
                  </IconTip>
                  <IconTip label={t("保存")}>
                    <Button size="icon-sm" variant="bare" aria-label={t("保存")} onClick={() => void saveResponse()}>
                      <Save aria-hidden="true" />
                    </Button>
                  </IconTip>
                </div>
              </>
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
        </ResizablePanel>
      )}

      <SaveRequestDialog
        ctx={ctx}
        open={saveOpen}
        onOpenChange={setSaveOpen}
        groups={data?.groups ?? []}
        defaultName={name.trim() || requestNameOf(method, url)}
        defaultGroupId={groupId}
        saving={saving}
        onConfirm={confirmSaveDialog}
      />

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
                resolveConfirm(await persist(name, groupId))
              }}
            >{' '}{t("保存并关闭")}{' '}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </ResizablePanelGroup>
  )
}

export { RequestSurface }
