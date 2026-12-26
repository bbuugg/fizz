/** 命令行屏：直接敲 Redis 命令 */
import * as React from 'react'
import { Button } from '@fizz/ui/button'
import { Input } from '@fizz/ui/input'
import { ScrollArea } from '@fizz/ui/scroll-area'
import { Spinner } from '@fizz/ui/spinner'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { messageOf } from './shared'

  // -------------------------------------------------------------------------
  // 命令行
  // -------------------------------------------------------------------------

export function CliMode({ rpc, conn, onChanged, t }) {
    const [log, setLog] = React.useState([])
    const [line, setLine] = React.useState('')
    const [busy, setBusy] = React.useState(false)
    /** 上一条命令（↑ 回填）：命令行没有这个就不像命令行 */
    const history = React.useRef([])
    const [historyAt, setHistoryAt] = React.useState(-1)

    async function run() {
      const text = line.trim()
      if (!text || busy) return
      setBusy(true)
      try {
        const res = await rpc('command', { conn: conn.id, line: text })
        setLog((prev) => [{ ok: res.ok, text: res.text }, ...prev].slice(0, 50))
        history.current = [text, ...history.current].slice(0, 50)
        setHistoryAt(-1)
        setLine('')
        // 写命令之后列表已经变了：让数据屏重拉（这里不自己改别人的 state）
        if (res.wrote) onChanged()
      } catch (err) {
        setLog((prev) => [{ ok: false, text: `$ ${text}\n(error) ${messageOf(err)}` }, ...prev].slice(0, 50))
      } finally {
        setBusy(false)
      }
    }

    return (
      <div className="flex h-full min-h-0 flex-col">
        <div className="flex shrink-0 items-center justify-between border-b px-3 py-1">
          <span className="text-[11px] text-muted-foreground">
            {log.length ? t("{length} 条输出（最新在上）", { length: log.length }) : t("直接敲 Redis 命令，如 GET foo")}
          </span>
          {log.length ? (
            <Button variant="ghost" size="sm" className="h-6 px-1.5 text-[11px]" onClick={() => setLog([])}>{' '}{t("清空")}{' '}</Button>
          ) : null}
        </div>

        <ScrollArea className="min-h-0 flex-1">
          <div className="flex flex-col gap-1.5 p-3">
            {log.map((item, index) => (
              <pre
                key={`${index}-${item.text.slice(0, 16)}`}
                className={cn(
                  'whitespace-pre-wrap break-all rounded border px-2 py-1 font-mono text-[11px]',
                  item.ok ? '' : 'border-destructive/40 text-destructive'
                )}
              >
                {item.text}
              </pre>
            ))}
            {log.length === 0 ? (
              <p className="text-xs text-muted-foreground">{' '}{t("输出只留最近 50 条；写命令（SET / DEL / HSET…）会自动刷新左边的 key 列表。")}{' '}</p>
            ) : null}
          </div>
        </ScrollArea>

        <div className="flex shrink-0 items-center gap-1 border-t px-2 py-1.5">
          <span className="shrink-0 font-mono text-xs text-muted-foreground">&gt;</span>
          <Input
            variant="muted"
            value={line}
            disabled={busy}
            className="h-7 flex-1 font-mono text-xs"
            placeholder="GET foo"
            onChange={(event) => setLine(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') void run()
              // ↑ 往回翻历史：翻到头就停在第一条，别绕圈（绕圈会让人以为丢命令了）
              if (event.key === 'ArrowUp' && history.current.length) {
                event.preventDefault()
                const next = Math.min(historyAt + 1, history.current.length - 1)
                setHistoryAt(next)
                setLine(history.current[next])
              }
              if (event.key === 'ArrowDown' && historyAt >= 0) {
                event.preventDefault()
                const next = historyAt - 1
                setHistoryAt(next)
                setLine(next < 0 ? '' : history.current[next])
              }
            }}
          />
          <Button size="sm" className="h-7 text-xs" disabled={busy || !line.trim()} onClick={() => void run()}>
            {busy ? <Spinner className="size-3.5" /> : null}{' '}{t("执行")}{' '}</Button>
        </div>
      </div>
    )
  }

