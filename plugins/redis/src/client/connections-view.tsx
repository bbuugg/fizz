/** 活动栏侧栏里的连接列表（版式与交互对齐主机侧栏） */
import * as React from 'react'
import { Button } from '@fizz/ui/button'
import {
  ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger
} from '@fizz/ui/context-menu'
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle
} from '@fizz/ui/dialog'
import { SearchField } from '@fizz/ui/search-field'
import { Spinner } from '@fizz/ui/spinner'
import { Database, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react'
import redisIcon from '../../icon.svg'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { messageOf } from './shared'
import { ConnDialog } from './conn-dialog'

  // -------------------------------------------------------------------------
  // 面 `connections`：活动栏侧栏里的连接列表
  //
  // 版式与交互对齐主机侧栏（`HostsSidebar`）：顶部 [搜索] [刷新] [新增连接]；
  // 每行用 Redis 自己的图标 + 靠左的名字，地址 / 库 / 状态进悬停提示（出错时名字标红），
  // 编辑 / 删除收在行右缘渐隐浮层（触摸端常显），桌面还有右键菜单。
  // 行容器用 `<div>` 而不是 `<button>`：行尾浮层里还有按钮，button 套 button
  // 会被浏览器拆开、把名字和浮层挤出原来的 flex 行。
  // 点一行 openView 开 `key` 面。
  // -------------------------------------------------------------------------

  /** 搜索行右侧图标钮：与主机侧栏 `HEADER_ICON` 同款 */
  const HEADER_ICON =
    'flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(hover:none)]:size-8'

  /** 行尾动作按钮底板：与 `RowAction` 的 `ROW_ACTION_CLASS` 同款 */
  const ROW_ACTION =
    'rounded p-0.5 text-muted-foreground transition-[background-color,color,opacity] hover:bg-foreground/10 [@media(hover:none)]:p-1.5'

export function ConnectionsView({ rpc, notify, openView, t, picker = false }) {
    const [conns, setConns] = React.useState(null)
    const [error, setError] = React.useState('')
    const [query, setQuery] = React.useState('')
    const [editing, setEditing] = React.useState(null)
    const [dialogOpen, setDialogOpen] = React.useState(false)
    const [removing, setRemoving] = React.useState(null)

    const load = React.useCallback(async () => {
      try {
        const res = await rpc('conns.list')
        setConns(res.conns || [])
        setError('')
      } catch (err) {
        setError(t(messageOf(err)))
      }
    }, [rpc])

    React.useEffect(() => {
      void load()
    }, [load])

    function openNew() {
      setEditing(null)
      setDialogOpen(true)
    }

    function openEdit(conn) {
      setEditing(conn)
      setDialogOpen(true)
    }

    async function remove(conn) {
      try {
        await rpc('conns.remove', { id: conn.id })
        setRemoving(null)
        notify.success(t("已删除「{name}」", { name: conn.name }))
        await load()
      } catch (err) {
        notify.error(t(messageOf(err)))
      }
    }

    const needle = query.trim().toLowerCase()
    const visible = (conns || []).filter(
      (conn) =>
        !needle ||
        conn.name.toLowerCase().includes(needle) ||
        conn.host.toLowerCase().includes(needle) ||
        String(conn.port).includes(needle) ||
        String(conn.db).includes(needle)
    )

    function openConn(conn) {
      // 同一个面 + 不同 params = 另一个标签页；重复点只会聚焦已有的那个
      openView({
        surfaceId: 'key',
        params: { conn: conn.id },
        label: conn.name,
        title: `${conn.name} · Redis`
      })
    }

    return (
      <div className={cn('flex min-h-0 flex-col', !picker && 'h-full')}>
        {/*
          与主机侧栏同构：横向只有这一层 `px-2`（8px），头部和列表都装在里面 ——
          搜索框底色从 8px 起，行自带 `px-2`，图标与文字落在 16px 基准。
        */}
        <div className={cn('flex min-h-0 flex-col px-2 pb-2', !picker && 'flex-1 overflow-auto no-scrollbar')}>
          <div className="mb-1 flex h-9 shrink-0 items-center gap-1.5">
            <div className="min-w-0 flex-1">
              <SearchField size="xs" className="px-0 py-0">
                <input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={t("搜索连接")}
                  aria-label={t("搜索连接")}
                />
              </SearchField>
            </div>
            <button
              type="button"
              title={t("刷新")}
              aria-label={t("刷新")}
              onClick={() => void load()}
              className={HEADER_ICON}
            >
              <RefreshCw className="size-3.5 shrink-0 [@media(hover:none)]:size-4" />
            </button>
            <button
              type="button"
              title={t("新增连接")}
              aria-label={t("新增连接")}
              onClick={openNew}
              className={HEADER_ICON}
            >
              <Plus className="size-3.5 shrink-0 [@media(hover:none)]:size-4" />
            </button>
          </div>

          {error ? (
            <div className="flex flex-col gap-2 px-2 py-3">
              <p className="text-xs text-red-500">{error}</p>
              <Button variant="outline" size="sm" className="h-7 self-start text-xs" onClick={() => void load()}>{' '}{t("重试")}{' '}</Button>
            </div>
          ) : conns === null ? (
            <div className="flex items-center gap-2 px-2 py-3 text-xs text-muted-foreground">
              <Spinner className="size-3.5" />{' '}{t("读取中…")}{' '}</div>
          ) : visible.length === 0 ? (
            <div className="flex flex-col items-center gap-2 px-2 py-6 text-center text-xs leading-5 text-muted-foreground">
              <p>{needle ? t("没有匹配的连接") : t("还没有连接。")}</p>
              {!needle ? (
                <Button variant="outline" size="sm" className="h-7 gap-1 text-xs" onClick={openNew}>
                  <Plus className="size-3.5" />{' '}{t("新增一个")}{' '}</Button>
              ) : null}
            </div>
          ) : picker ? (
            <ul className="flex min-h-0 max-h-80 flex-col gap-1 overflow-y-auto">
              {visible.map((conn) => (
                <li key={conn.id}>
                  <Button type="button" variant="ghost" className="h-auto w-full justify-start gap-3 px-3 py-2 text-left" onClick={() => openConn(conn)}>
                    <img src={redisIcon} alt="" className="size-5 shrink-0" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm text-foreground">{conn.name}</span>
                      <span className="block truncate text-xs font-normal text-muted-foreground">{conn.host}:{conn.port} · db{conn.db}</span>
                    </span>
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <ul className="flex flex-col gap-0.5">
              {visible.map((conn) => {
                // 行里只放「Redis 图标 + 名称」：地址 / 库 / 状态进悬停提示，出错时名字标红
                const detail = [
                  conn.status ? t(conn.status.label) : t("未连接"),
                  `${conn.host}:${conn.port}/db${conn.db}`,
                  conn.tls ? 'TLS' : ''
                ].filter(Boolean).join(' · ')
                return (
                  <li key={conn.id}>
                    <ContextMenu>
                      <ContextMenuTrigger asChild>
                        <div
                          role="button"
                          tabIndex={0}
                          onClick={() => openConn(conn)}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter' || event.key === ' ') {
                              event.preventDefault()
                              openConn(conn)
                            }
                          }}
                          title={t("打开 {name} · {detail}", { name: conn.name, detail })}
                          className={cn(
                            'group/row relative flex cursor-pointer items-center gap-1.5 rounded-md px-2 py-1.5 text-sm transition-colors hover:bg-primary-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                            conn.status?.tone === 'danger' && 'text-red-500'
                          )}
                        >
                          <img src={redisIcon} alt="" aria-hidden className="size-4 shrink-0" />
                          <span className="min-w-0 flex-1 truncate transition-[padding] group-hover/row:pe-16 [@media(hover:none)]:pe-16">
                            {conn.name}
                          </span>
                          {/*
                            编辑 / 删除：绝对定位在行右缘、hover 才浮现（触摸端常显），
                            渐隐底色避免把名字硬截断；`rounded-r-md` 与行圆角重合。
                          */}
                          <span className="pointer-events-none absolute right-0 top-0 flex h-full items-center gap-0.5 rounded-r-md bg-gradient-to-l from-sidebar from-70% to-transparent pl-4 pr-1.5 opacity-0 transition-opacity group-hover/row:pointer-events-auto group-hover/row:opacity-100 [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:opacity-100">
                            <button
                              type="button"
                              title={t("修改")}
                              aria-label={t("修改")}
                              onClick={(event) => {
                                event.stopPropagation()
                                openEdit(conn)
                              }}
                              className={ROW_ACTION}
                            >
                              <Pencil className="size-3.5" />
                            </button>
                            <button
                              type="button"
                              title={t("删除")}
                              aria-label={t("删除")}
                              onClick={(event) => {
                                event.stopPropagation()
                                setRemoving(conn)
                              }}
                              className={cn(ROW_ACTION, 'hover:text-destructive')}
                            >
                              <Trash2 className="size-3.5" />
                            </button>
                          </span>
                        </div>
                      </ContextMenuTrigger>
                      <ContextMenuContent className="w-44">
                        <ContextMenuItem onSelect={() => openConn(conn)}>
                          <Database className="size-3.5" />
                          {t("连接")}
                        </ContextMenuItem>
                        <ContextMenuItem onSelect={() => openEdit(conn)}>
                          <Pencil className="size-3.5" />
                          {t("修改")}
                        </ContextMenuItem>
                        <ContextMenuSeparator />
                        <ContextMenuItem variant="destructive" onSelect={() => setRemoving(conn)}>
                          <Trash2 className="size-3.5" />
                          {t("删除")}
                        </ContextMenuItem>
                      </ContextMenuContent>
                    </ContextMenu>
                  </li>
                )
              })}
            </ul>
          )}
        </div>

        <ConnDialog
          t={t}
          open={dialogOpen}
          initial={editing}
          rpc={rpc}
          notify={notify}
          onClose={() => setDialogOpen(false)}
          onSaved={() => void load()}
        />

        {/* 删除是不可逆的（连接配置一删，密码也跟着没了）—— 必须二次确认 */}
        <Dialog open={Boolean(removing)} onOpenChange={(next) => (next ? undefined : setRemoving(null))}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>{t("删除连接？")}</DialogTitle>
            </DialogHeader>
            <p className="text-sm text-muted-foreground">{' '}{t("「{name}」的地址与密码会一起删掉，取消就什么都没有发生。", { name: removing ? removing.name : '' })}{' '}</p>
            <DialogFooter>
              <Button variant="ghost" size="sm" onClick={() => setRemoving(null)}>{' '}{t("取消")}{' '}</Button>
              <Button variant="destructive" size="sm" onClick={() => removing && remove(removing)}>{' '}{t("删除")}{' '}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    )
  }

