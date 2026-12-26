/** 数据屏：左列表（SCAN）+ 右详情 */
import * as React from 'react'
import { Button } from '@fizz/ui/button'
import { Input } from '@fizz/ui/input'
import { ScrollArea } from '@fizz/ui/scroll-area'
import { Spinner } from '@fizz/ui/spinner'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { Icon, messageOf } from './shared'
import { KeyDetail } from './key-detail'

  // -------------------------------------------------------------------------
  // 数据屏：左列表 + 右详情
  // -------------------------------------------------------------------------

export function DataMode({ rpc, notify, conn, nonce, onChanged, t }) {
    const [pattern, setPattern] = React.useState(conn.pattern || '*')
    const [keys, setKeys] = React.useState([])
    const [cursor, setCursor] = React.useState(0)
    const [done, setDone] = React.useState(false)
    const [busy, setBusy] = React.useState(false)
    const [scanFailed, setScanFailed] = React.useState(false)
    const [opened, setOpened] = React.useState(null)
    /**
     * 跨页判重：`SCAN` 允许同一个元素被返回多次（它只保证「至少一次」）。
     * 不判重就会出现两条同 key 的项，React 列表直接报重复 key。
     */
    const seen = React.useRef(new Set())

    const scan = React.useCallback(
      async (reset) => {
        setBusy(true)
        setScanFailed(false)
        try {
          const res = await rpc('keys.scan', {
            conn: conn.id,
            pattern,
            cursor: reset ? 0 : cursor
          })
          if (reset) seen.current = new Set()
          const fresh = []
          for (const item of res.keys || []) {
            if (seen.current.has(item.key)) continue
            seen.current.add(item.key)
            fresh.push(item)
          }
          setKeys((prev) => (reset ? fresh : prev.concat(fresh)))
          setCursor(res.cursor || 0)
          setDone(Boolean(res.done))
        } catch (err) {
          setScanFailed(true)
          notify.error(t(messageOf(err)))
        } finally {
          setBusy(false)
        }
      },
      [rpc, conn.id, pattern, cursor]
    )

    // 首次进入 + 外部改动（命令行写入了）→ 重扫
    React.useEffect(() => {
      void scan(true)
      // eslint 不在插件目录生效；这里刻意只认这两个信号
    }, [conn.id, nonce])

    return (
      <div className="flex h-full min-h-0">
        <div className="flex w-64 shrink-0 flex-col border-r">
          <div className="flex shrink-0 items-center gap-1 border-b px-2 py-1.5">
            <Input
              variant="muted"
              value={pattern}
              onChange={(event) => setPattern(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  // 换搜索条件 = 换一批 key：详情跟着关掉（不然会停在一个不在列表里的 key 上）
                  setOpened(null)
                  void scan(true)
                }
              }}
              placeholder={t("MATCH，如 user:*")}
              className="h-7 text-xs"
            />
            <Button
              variant="ghost"
              size="icon-sm"
              title={t("搜索")}
              aria-label={t("搜索")}
              disabled={busy}
              onClick={() => {
                setOpened(null)
                void scan(true)
              }}
            >
              <Icon name="Search" className="size-3.5" />
            </Button>
          </div>
          <ScrollArea className="min-h-0 flex-1">
            {scanFailed && keys.length === 0 ? (
              <Button size="sm" variant="outline" onClick={() => void scan(true)}>{t("重试")}</Button>
            ) : keys.length === 0 && !busy ? (
              <p className="p-2 text-xs text-muted-foreground">
                {done ? t("没有匹配的 key。") : t("点右上角的搜索开始。")}
              </p>
            ) : (
              <ul className="p-1">
                {keys.map((item) => (
                  <li key={item.key}>
                    <button
                      type="button"
                      disabled={item.binary}
                      title={item.binary ? t("二进制 key 名（无法按名访问）") : item.key}
                      className={cn(
                        'flex w-full items-center gap-1.5 rounded px-2 py-1 text-left text-xs',
                        item.binary
                          ? 'cursor-not-allowed opacity-50'
                          : opened === item.key
                            ? 'bg-accent'
                            : 'hover:bg-accent/60'
                      )}
                      onClick={() => setOpened(item.key)}
                    >
                      <span className="truncate">{item.key}</span>
                      <span className="ml-auto shrink-0 text-[10px] text-muted-foreground">
                        {item.type}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {busy ? (
              <div className="flex items-center gap-1.5 p-2 text-[11px] text-muted-foreground">
                <Spinner className="size-3" />{' '}{t("扫描中…")}{' '}</div>
            ) : keys.length > 0 && !done ? (
              <Button
                variant="ghost"
                size="sm"
                className="m-1 h-7 text-xs"
                style={{ width: 'calc(100% - 0.5rem)' }}
                onClick={() => void scan(false)}
              >{' '}{t("继续加载（已 {length} 条）", { length: keys.length })}{' '}</Button>
            ) : keys.length > 0 ? (
              <p className="p-2 text-[11px] text-muted-foreground">{t("已扫完，共 {length} 条。", { length: keys.length })}</p>
            ) : null}
          </ScrollArea>
        </div>

        {/*
          `key` 只认「连接 + key 名」：把 `nonce` 也放进去的话，每次保存都会重建组件、
          输入框丢草稿；`nonce` 通过 prop 传进去，让它自己重拉一次就够了。
        */}
        <div className="min-w-0 flex-1">
          {opened ? (
            <KeyDetail
          t={t}
              key={`${conn.id}:${opened}`}
              rpc={rpc}
              notify={notify}
              conn={conn}
              name={opened}
              nonce={nonce}
              onChanged={onChanged}
              onClosed={() => setOpened(null)}
            />
          ) : (
            <div className="p-3 text-xs text-muted-foreground">{t("左边点一个 key 看内容。")}</div>
          )}
        </div>
      </div>
    )
  }

  /** 新增条目时的表单字段（编辑时用服务端 `entry.get` 回的，那边才是真源） */
