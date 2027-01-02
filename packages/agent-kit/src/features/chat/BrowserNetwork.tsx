import { useEffect, useMemo, useState } from 'react'
import { ArrowLeft, Copy, RotateCw } from 'lucide-react'
import type { BrowserLog, BrowserNetworkBody, BrowserNetworkDetail, BrowserNetworkEntry } from '@fizz/workspace/browser-types'
import { Button } from '@fizz/ui/button'
import { Input } from '@fizz/ui/input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@fizz/ui/tabs'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { IconAction } from './BrowserToolbar'
import type { RequestBrowser } from './use-browser-session'

type Props = {
  request: RequestBrowser
  copy: (text: string) => void
  quote: (text: string) => void
}

const groups = ['全部', 'Fetch/XHR', 'JS', 'CSS', '图片', '文档', '其他']
function group(resource: string) {
  switch (resource) {
    case 'fetch':
    case 'xhr':
      return 'Fetch/XHR'
    case 'script':
      return 'JS'
    case 'stylesheet':
      return 'CSS'
    case 'image':
      return '图片'
    case 'document':
      return '文档'
    default:
      return '其他'
  }
}

export function BrowserNetwork({
  logs,
  clear,
  ...actions
}: Props & { logs: BrowserLog[]; clear: () => void }) {
  const tr = useT()
  const [filter, setFilter] = useState('')
  const [kind, setKind] = useState('全部')
  const [failed, setFailed] = useState(false)
  const [selected, select] = useState<BrowserNetworkEntry>()
  if (selected) return <NetworkDetail entry={selected} back={() => select(undefined)} {...actions} />
  const search = filter.trim().toLowerCase()
  const rows = logs
    .filter(
      (l) =>
        l.network &&
        (!failed || l.level === 'error') &&
        (kind === '全部' || group(l.network.resource) === kind) &&
        l.text.toLowerCase().includes(search)
    )
    .reverse()
  return (
    <>
      <div className="flex shrink-0 items-center gap-1 overflow-x-auto px-2 py-1">
        <Input
          variant="muted"
          className="h-7 min-w-20 flex-1 text-xs"
          placeholder={tr('过滤')}
          aria-label={tr('过滤')}
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <Button
          size="sm"
          className="h-7 text-xs"
          aria-pressed={failed}
          variant={failed ? 'secondary' : 'ghost'}
          onClick={() => setFailed(!failed)}
        >
          {tr('仅失败')}
        </Button>
        <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={clear}>
          {tr('清空')}
        </Button>
        <Button
          size="sm"
          variant="outline"
          className="h-7 text-xs"
          disabled={!rows.length}
          onClick={() =>
            actions.quote(
              rows
                .map((l) => l.text)
                .join('\n')
                .slice(0, 16000)
            )
          }
        >
          {tr('添加到对话')}
        </Button>
      </div>
      <div className="flex shrink-0 items-center overflow-x-auto px-2 py-1">
        {groups.map((g) => (
          <Button
            key={g}
            size="sm"
            className="h-6 px-2 text-xs"
            aria-pressed={kind === g}
            variant={kind === g ? 'secondary' : 'ghost'}
            onClick={() => setKind(g)}
          >
            {tr(g)}
          </Button>
        ))}
        <span className="ml-auto px-2 text-muted-foreground">{rows.length}</span>
      </div>
      <div role="region" aria-label={tr('网络请求')} tabIndex={0} className="min-h-0 flex-1 overflow-auto">
        <table className="w-full border-separate border-spacing-0 text-left whitespace-nowrap tabular-nums">
          <thead className="sticky top-0 z-10 bg-muted text-muted-foreground">
            <tr>
              {['名称', '方法', '状态', '类型', '大小', '耗时'].map((label) => (
                <th
                  scope="col"
                  key={label}
                  className="px-2 py-1 font-medium first:sticky first:left-0 first:bg-muted"
                  title={
                    label === '耗时'
                      ? tr('收到响应头前的耗时')
                      : label === '大小'
                        ? 'Content-Length'
                        : undefined
                  }
                >
                  {tr(label)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((l) => {
              const n = l.network!
              return (
                <tr key={n.id} onClick={() => select(n)} className="group cursor-pointer hover:bg-muted">
                  <th
                    scope="row"
                    className="sticky left-0 max-w-48 border-b bg-background text-left font-normal group-hover:bg-muted"
                  >
                    <button
                      type="button"
                      className="block w-full truncate px-2 py-1 text-left hover:underline"
                      title={n.url}
                      aria-label={n.url}
                    >
                      {n.url.split('/').pop() || n.url}
                    </button>
                  </th>
                  <td className="border-b px-2">{n.method}</td>
                  <td className="border-b px-2">
                    <span className={l.level === 'error' ? 'text-destructive' : undefined}>
                      {n.status ?? tr('失败')}
                    </span>
                  </td>
                  <td className="border-b px-2">{n.resource}</td>
                  <td className="border-b px-2">
                    {n.length === undefined
                      ? '—'
                      : n.length < 1024
                        ? `${n.length} B`
                        : `${(n.length / 1024).toFixed(1)} KiB`}
                  </td>
                  <td className="border-b px-2">{n.elapsed} ms</td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {!rows.length && <p className="p-4 text-center text-muted-foreground">{tr('暂无记录')}</p>}
      </div>
    </>
  )
}

function pretty(text: string) {
  try {
    return JSON.stringify(JSON.parse(text), null, 2)
  } catch {
    return text
  }
}

function JsonNode({ name, value, depth = 0 }: { name: string; value: unknown; depth?: number }) {
  const [open, setOpen] = useState(depth === 0)
  const [count, setCount] = useState(50)
  const tr = useT()
  if (!value || typeof value !== 'object' || depth >= 32)
    return (
      <div>
        {name} {JSON.stringify(value)}
      </div>
    )
  const keys = Object.keys(value)
  return (
    <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="cursor-pointer">
        {name} {Array.isArray(value) ? `[${keys.length}]` : `{${keys.length}}`}
      </summary>
      {open && (
        <div className="ml-2 border-l pl-2">
          {keys.slice(0, count).map((key) => (
            <JsonNode
              key={key}
              name={`${key}:`}
              value={(value as Record<string, unknown>)[key]}
              depth={depth + 1}
            />
          ))}
          {keys.length > count && (
            <Button size="sm" variant="ghost" onClick={() => setCount(count + 50)}>
              {tr('加载更多')}
            </Button>
          )}
        </div>
      )}
    </details>
  )
}

function NetworkDetail({
  entry,
  request,
  copy,
  quote,
  back
}: Props & { entry: BrowserNetworkEntry; back: () => void }) {
  const tr = useT()
  const [section, setSection] = useState('标头')
  const [detail, setDetail] = useState<BrowserNetworkDetail | null>()
  const [body, setBody] = useState<BrowserNetworkBody>()
  const [revision, refresh] = useState(0)
  const [search, setSearch] = useState('')
  const showBody = section === '预览' || section === '响应'
  const id = entry.id
  useEffect(() => {
    let current = true
    void request({ op: 'networkDetail', id }).then((r) => {
      if (current) setDetail(r.networkDetail ?? null)
    })
    return () => {
      current = false
    }
  }, [id, request, revision])
  useEffect(() => {
    if (!showBody || body) return
    let current = true
    void request({ op: 'networkBody', id }).then((r) => {
      if (current) setBody(r.networkBody ?? { reason: 'unavailable' })
    })
    return () => {
      current = false
    }
  }, [id, request, showBody, body])
  const preview = useMemo(() => pretty(body?.text ?? ''), [body])
  const tree = useMemo(() => {
    if (!body?.text || !/^\s*[[{]/.test(body.text)) return
    try {
      return JSON.parse(body.text)
    } catch {
      return
    }
  }, [body])
  const matches = useMemo(() => {
    if (!search || !body?.text) return
    const needle = search.toLowerCase()
    return body.text
      .split('\n')
      .filter((line) => line.toLowerCase().includes(needle))
      .join('\n')
  }, [search, body])
  const summary = `${entry.method} ${entry.url} · ${entry.status ?? entry.error} · ${entry.elapsed} ms`
  const reasons = {
    large: '正文超过 512 KiB',
    binary: '暂不支持此二进制格式',
    pending: '响应接收中，请稍后刷新',
    unavailable: '响应内容不可用'
  }
  const content = useMemo(() => {
    if (showBody) return section === '预览' ? preview : (body?.text ?? '')
    if (!detail) return ''
    if (section === '耗时') {
      const names = {
        dns: 'DNS',
        connect: tr('连接'),
        tls: 'TLS',
        wait: tr('等待响应'),
        download: tr('下载')
      }
      return Object.entries(detail.timing)
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => `${names[k as keyof typeof names]}: ${v} ms`)
        .join('\n')
    }
    const blocks =
      section === '载荷'
        ? [
            ['查询参数', detail.query],
            ['请求体', pretty(detail.payload)]
          ]
        : [
            ['响应头', detail.responseHeaders],
            ['请求头', detail.requestHeaders]
          ]
    return blocks
      .filter(([, value]) => value)
      .map(([name, value]) => `${tr(name)}\n${value}`)
      .join('\n\n')
  }, [section, showBody, detail, body, preview, tr])
  const message = showBody
    ? !body
      ? '加载中…'
      : body.reason
        ? reasons[body.reason]
        : ''
    : detail === undefined
      ? '加载中…'
      : !detail
        ? '请求详情不可用'
        : ''
  return (
    <>
      <div className="flex shrink-0 items-center gap-1 px-1 py-1">
        <IconAction title={tr('返回')} onClick={back}>
          <ArrowLeft />
        </IconAction>
        <span className="min-w-0 flex-1 truncate font-mono" title={summary}>
          {summary}
        </span>
        <IconAction
          title={tr('刷新')}
          onClick={() => {
            setBody(undefined)
            setDetail(undefined)
            refresh((v) => v + 1)
          }}
        >
          <RotateCw />
        </IconAction>
        <IconAction title={tr('复制')} onClick={() => copy(content || summary)}>
          <Copy />
        </IconAction>
        <Button size="xs" className="h-7 text-xs" variant="outline" onClick={() => quote(`${summary}\n${content}`.slice(0, 16000))}>
          {tr('添加到对话')}
        </Button>
      </div>
      <Tabs value={section} onValueChange={(v) => setSection(String(v))} className="min-h-0 flex-1 gap-1">
        <div className="shrink-0 overflow-x-auto">
          <TabsList aria-label={tr('请求详情')}>
            {['标头', '载荷', '预览', '响应', '耗时'].map((s) => (
              <TabsTrigger key={s} value={s} className="text-xs">
                {tr(s)}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        {section === '响应' && body?.text && (
          <Input
            variant="muted"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-7 shrink-0 text-xs"
            aria-label={tr('过滤响应行')}
            placeholder={tr('过滤响应行')}
          />
        )}
        <TabsContent key={section} value={section} className="min-h-0 overflow-auto px-2 pb-2 text-xs">
          {section === '标头' && <p className="mb-2 break-all">{summary}</p>}
          {section === '预览' && tree ? (
            <div className="font-mono break-all select-text">
              <JsonNode name="" value={tree} />
            </div>
          ) : showBody && body?.image ? (
            <img className="max-w-full" src={body.image} alt={entry.url} />
          ) : (
            <pre className="whitespace-pre-wrap break-all select-text">
              {(section === '响应' ? (matches ?? content) : content) || tr(message || '暂无内容')}
            </pre>
          )}
        </TabsContent>
      </Tabs>
    </>
  )
}
