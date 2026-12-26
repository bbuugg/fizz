/** Key 浏览主视图：连接头 + 数据 / 信息 / 命令行三个标签 */
import * as React from 'react'
import { Button } from '@fizz/ui/button'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue
} from '@fizz/ui/select'
import { Spinner } from '@fizz/ui/spinner'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@fizz/ui/tabs'
import { Icon, StatusDot, messageOf } from './shared'
import { ConnectionsView } from './connections-view'
import { DataMode } from './key-data'
import { InfoMode } from './key-info'
import { CliMode } from './key-cli'

  // -------------------------------------------------------------------------
  // 主视图：一个连接一页
  // -------------------------------------------------------------------------

export function Pane({ rpc, notify, params, openView, t }) {
    if (!params?.conn) {
      return (
        <div className="flex h-full min-h-0 flex-col items-center justify-center p-4">
          <section className="flex min-h-0 w-full max-w-sm flex-col gap-3">
            <h2 className="text-center text-base font-semibold text-foreground">{t("打开连接")}</h2>
            <ConnectionsView rpc={rpc} notify={notify} openView={openView} t={t} picker />
          </section>
        </div>
      )
    }
    return <ConnectedPane key={params.conn} connId={String(params.conn)} rpc={rpc} notify={notify} t={t} />
  }

function ConnectedPane({ rpc, notify, connId, t }) {
    const [conn, setConn] = React.useState(null)
    const [loadFailed, setLoadFailed] = React.useState(false)
    const [mode, setMode] = React.useState('data')
    /** 数据被改过就 +1：让「数据」屏重拉列表（命令行里 SET 了也一样） */
    const [nonce, setNonce] = React.useState(0)

    const load = React.useCallback(async () => {
      try {
        const view = await rpc('conns.get', { id: connId })
        setConn(view)
        setLoadFailed(false)
      } catch (err) {
        setLoadFailed(true)
        notify.error(t(messageOf(err)))
      }
    }, [rpc, connId])

    React.useEffect(() => {
      void load()
    }, [load])

    async function selectDb(next) {
      try {
        await rpc('db.select', { conn: connId, db: Number(next) })
        await load()
        setNonce((n) => n + 1)
      } catch (err) {
        notify.error(t(messageOf(err)))
      }
    }

    if (loadFailed) {
      return (
        <div className="flex flex-col items-start gap-2 p-3">
          <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => void load()}>{' '}{t("重试")}{' '}</Button>
        </div>
      )
    }
    if (!conn) {
      return (
        <div className="flex items-center gap-2 p-3 text-xs text-muted-foreground">
          <Spinner className="size-3.5" />{' '}{t("连接中…")}{' '}</div>
      )
    }

    return (
      <div className="flex h-full min-h-0 flex-col">
        <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b px-3">
          <div className="flex min-w-0 items-center gap-2">
            <StatusDot tone={conn.status && conn.status.tone} />
            <span className="truncate text-xs font-medium">{conn.name}</span>
            <span className="truncate text-[11px] text-muted-foreground">
              {conn.host}:{conn.port}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <Select value={String(conn.db)} onValueChange={selectDb}>
              <SelectTrigger variant="muted" className="h-7 w-20 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Array.from({ length: 16 }, (_, i) => (
                  <SelectItem key={i} value={String(i)} className="text-xs">
                    db{i}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              variant="ghost"
              size="icon-sm"
              title={t("刷新")}
              aria-label={t("刷新")}
              onClick={() => {
                void load()
                setNonce((n) => n + 1)
              }}
            >
              <Icon name="RefreshCw" className="size-3.5" />
            </Button>
          </div>
        </div>

        <Tabs value={mode} onValueChange={setMode} className="flex min-h-0 flex-1 flex-col gap-0">
          <TabsList className="mx-3 mt-2 h-8 w-fit shrink-0">
            <TabsTrigger value="data" className="h-6 px-2 text-xs">{' '}{t("数据")}{' '}</TabsTrigger>
            <TabsTrigger value="info" className="h-6 px-2 text-xs">{' '}{t("信息")}{' '}</TabsTrigger>
            <TabsTrigger value="cli" className="h-6 px-2 text-xs">{' '}{t("命令行")}{' '}</TabsTrigger>
          </TabsList>
          <TabsContent value="data" className="mt-2 min-h-0 flex-1">
            <DataMode rpc={rpc} notify={notify} conn={conn} nonce={nonce} onChanged={() => setNonce((n) => n + 1)} t={t} />
          </TabsContent>
          <TabsContent value="info" className="mt-2 min-h-0 flex-1">
            <InfoMode rpc={rpc} notify={notify} conn={conn} nonce={nonce} t={t} />
          </TabsContent>
          <TabsContent value="cli" className="mt-2 min-h-0 flex-1">
            <CliMode rpc={rpc} conn={conn} onChanged={() => setNonce((n) => n + 1)} t={t} />
          </TabsContent>
        </Tabs>
      </div>
    )
  }

