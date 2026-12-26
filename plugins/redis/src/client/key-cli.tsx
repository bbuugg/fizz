/** 命令行屏：直接敲 Redis 命令 */
import * as React from 'react'
import { Button } from '@fizz/ui/button'
import { Input } from '@fizz/ui/input'
import { ScrollArea } from '@fizz/ui/scroll-area'
import { Spinner } from '@fizz/ui/spinner'
import { ArrowUp, CornerDownLeft, Terminal, Trash2 } from 'lucide-react'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { messageOf } from './shared'

  // -------------------------------------------------------------------------
  // 命令行
  // -------------------------------------------------------------------------

export function CliMode({ rpc, conn, onChanged, t }) {
    const [log, setLog] = React.useState([])
    const [line, setLine] = React.useState('')
    const [busy, setBusy] = React.useState(false)
    const input = React.useRef<HTMLInputElement>(null)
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
        input.current?.focus({ preventScroll: true })
      }
    }

    return (
      <div className="rd-cli">
        <div className="rd-cli-toolbar">
          <span><Terminal aria-hidden />{log.length ? t('{length} 条输出（最新在上）', { length: log.length }) : t('命令行')}</span>
          <Button variant="bare" size="icon-sm" disabled={!log.length} title={t('清空')} aria-label={t('清空')} onClick={() => setLog([])}>
            <Trash2 aria-hidden />
          </Button>
        </div>

        <ScrollArea className="min-h-0 flex-1">
          <div className="rd-cli-output">
            {log.map((item, index) => (
              <pre
                key={`${index}-${item.text.slice(0, 16)}`}
                className={cn(
                  'rd-cli-result',
                  !item.ok && 'rd-cli-error'
                )}
              >
                {item.text}
              </pre>
            ))}
            {log.length === 0 ? (
              <div className="rd-cli-empty">
                <span className="rd-empty-icon"><Terminal aria-hidden /></span>
                <h2>{t('直接与 Redis 对话')}</h2>
                <p>{t('直接敲 Redis 命令，如 GET foo')}</p>
                <div className="rd-command-examples">
                  {['PING', 'DBSIZE', 'INFO'].map(command => (
                    <Button key={command} type="button" variant="outline" size="sm" onClick={() => setLine(command)}>{command}</Button>
                  ))}
                </div>
                <p>{t('输出只留最近 50 条；写命令（SET / DEL / HSET…）会自动刷新左边的 key 列表。')}</p>
              </div>
            ) : null}
          </div>
        </ScrollArea>

        <div className="rd-cli-composer">
          <div className="rd-cli-prompt"><span>DB {conn.db}</span><span><ArrowUp aria-hidden />{t('历史命令')}</span></div>
          <form onSubmit={event => { event.preventDefault(); void run() }}>
          <span className="rd-prompt-symbol" aria-hidden>&gt;</span>
          <Input
            ref={input}
            variant="muted"
            value={line}
            // 请求期间只读而非禁用，避免回车提交时把焦点从输入框移走。
            readOnly={busy}
            className="h-9 min-w-0 flex-1 font-mono text-xs"
            aria-label={t('命令行')}
            autoComplete="off"
            spellCheck={false}
            placeholder="GET foo"
            onChange={(event) => setLine(event.target.value)}
            onKeyDown={(event) => {
              if (busy) {
                if (event.key === 'Enter') event.preventDefault()
                return
              }
              if (event.nativeEvent.isComposing) {
                if (event.key === 'Enter') event.preventDefault()
                return
              }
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
          <Button type="submit" size="sm" disabled={busy || !line.trim()}>
            {busy ? <Spinner className="size-3.5" /> : <CornerDownLeft aria-hidden />}{t('执行')}
          </Button>
          </form>
        </div>
      </div>
    )
  }

