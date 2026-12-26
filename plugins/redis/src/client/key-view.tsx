/** Key 浏览主视图：连接信息与工作区导航共用一条顶栏。 */
import * as React from 'react'
import { Database, ListTree, RefreshCw, Terminal, Activity } from 'lucide-react'
import { Button } from '@fizz/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@fizz/ui/select'
import { Spinner } from '@fizz/ui/spinner'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@fizz/ui/tabs'
import { StatusDot, messageOf } from './shared'
import { ConnectionsView } from './connections-view'
import { DataMode } from './key-data'
import { InfoMode } from './key-info'
import { CliMode } from './key-cli'
import './redis.css'

export function Pane({ rpc, notify, params, openView, t }) {
  if (!params?.conn) {
    return (
      <div className="rd-picker">
        <section className="rd-picker-card">
          <span className="rd-empty-icon"><Database aria-hidden /></span>
          <h2>{t('打开连接')}</h2>
          <p>{t('选择一个连接，开始浏览 Redis 数据。')}</p>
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

  React.useEffect(() => { void load() }, [load])

  async function selectDb(next) {
    try {
      await rpc('db.select', { conn: connId, db: Number(next) })
      await load()
      setNonce(n => n + 1)
    } catch (err) {
      notify.error(t(messageOf(err)))
    }
  }

  if (loadFailed || !conn) {
    return (
      <div className="rd-empty">
        <Database aria-hidden className="size-6" />
        {loadFailed ? <Button variant="outline" size="sm" onClick={() => void load()}>{t('重试')}</Button> :
          <span className="flex items-center gap-2"><Spinner className="size-4" />{t('连接中…')}</span>}
      </div>
    )
  }

  return (
    <div className="rd-workspace">
      <Tabs value={mode} onValueChange={setMode} className="rd-workspace-tabs">
        <header className="rd-topbar">
          <div className="rd-connection">
            <span className="rd-connection-icon"><Database aria-hidden /></span>
            <div className="rd-connection-copy">
              <div className="rd-connection-name"><StatusDot tone={conn.status?.tone} /><h1>{conn.name}</h1></div>
              <span title={`${conn.host}:${conn.port}`}>{conn.host}:{conn.port}</span>
            </div>
          </div>
          <TabsList className="rd-mode-tabs">
            <TabsTrigger value="data"><ListTree aria-hidden />{t('数据')}</TabsTrigger>
            <TabsTrigger value="info"><Activity aria-hidden />{t('信息')}</TabsTrigger>
            <TabsTrigger value="cli"><Terminal aria-hidden />{t('命令行')}</TabsTrigger>
          </TabsList>
          <div className="rd-connection-actions">
            <Select value={String(conn.db)} onValueChange={selectDb}>
              <SelectTrigger variant="muted" className="h-8 w-24 text-xs" aria-label={t('数据库')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Array.from({ length: 16 }, (_, i) => <SelectItem key={i} value={String(i)}>DB {i}</SelectItem>)}
              </SelectContent>
            </Select>
            <Button variant="bare" size="icon-sm" title={t('刷新')} aria-label={t('刷新')}
              onClick={() => { void load(); setNonce(n => n + 1) }}><RefreshCw aria-hidden /></Button>
          </div>
        </header>
        <TabsContent value="data" className="rd-mode-content">
          <DataMode rpc={rpc} notify={notify} conn={conn} nonce={nonce} onChanged={() => setNonce(n => n + 1)} t={t} />
        </TabsContent>
        <TabsContent value="info" className="rd-mode-content">
          <InfoMode rpc={rpc} notify={notify} conn={conn} nonce={nonce} t={t} />
        </TabsContent>
        <TabsContent value="cli" className="rd-mode-content">
          <CliMode rpc={rpc} conn={conn} onChanged={() => setNonce(n => n + 1)} t={t} />
        </TabsContent>
      </Tabs>
    </div>
  )
}
