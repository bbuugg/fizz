/** 数据屏：左列表（SCAN）+ 右详情 */
import * as React from 'react'
import { Button } from '@fizz/ui/button'
import { Input } from '@fizz/ui/input'
import { ScrollArea } from '@fizz/ui/scroll-area'
import { Spinner } from '@fizz/ui/spinner'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { ArrowDown, KeyRound, Search, SearchX } from 'lucide-react'
import { messageOf } from './shared'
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
    const searchInput = React.useRef<HTMLInputElement>(null)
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
      <div className="rd-data" data-open={opened !== null}>
        <aside className="rd-key-browser" aria-label={t('键列表')}>
          <div className="rd-browser-heading">
            <h2><KeyRound aria-hidden />{t('键列表')}</h2>
            <span className="rd-count">{keys.length}</span>
          </div>
          <form className="rd-search" onSubmit={event => {
            event.preventDefault()
            if (busy) return
            setOpened(null)
            void scan(true)
          }}>
            <Input
              ref={searchInput}
              variant="muted"
              value={pattern}
              onChange={event => setPattern(event.target.value)}
              onKeyDown={event => {
                if (event.key === 'Enter' && event.nativeEvent.isComposing) event.preventDefault()
              }}
              placeholder={t('MATCH，如 user:*')}
              aria-label={t('MATCH，如 user:*')}
              className="h-8 min-w-0 font-mono text-xs"
            />
            <Button type="submit" variant="bare" size="icon-sm" title={t('搜索')} aria-label={t('搜索')} disabled={busy}>
              <Search aria-hidden />
            </Button>
          </form>
          <div className="rd-search-hint">{t('使用 * 匹配任意字符，回车搜索')}</div>
          <ScrollArea className="min-h-0 flex-1">
            {scanFailed && keys.length === 0 ? (
              <div className="rd-list-empty"><Button size="sm" variant="outline" onClick={() => void scan(true)}>{t('重试')}</Button></div>
            ) : keys.length === 0 && !busy ? (
              <div className="rd-list-empty"><SearchX aria-hidden /><p>{t('没有匹配的 key。')}</p></div>
            ) : (
              <ul className="rd-key-list">
                {keys.map(item => (
                  <li key={item.key}>
                    <button
                      type="button"
                      disabled={item.binary}
                      aria-pressed={opened === item.key}
                      title={item.binary ? t('二进制 key 名（无法按名访问）') : item.key}
                      className={cn('rd-key-row', opened === item.key && 'rd-key-selected')}
                      onClick={() => setOpened(item.key)}
                    >
                      <KeyRound aria-hidden className="rd-key-icon" />
                      <span className="rd-key-name">{item.key}</span>
                      <span className="rd-key-type">{item.type}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </ScrollArea>
          <footer className="rd-browser-footer" role="status">
            {busy ? <span className="flex items-center gap-2"><Spinner className="size-3.5" />{t('扫描中…')}</span> :
              !done && !scanFailed ? (
                <Button variant="outline" size="sm" className="w-full text-xs" onClick={() => void scan(false)}>
                  <ArrowDown aria-hidden />{t('继续加载（已 {length} 条）', { length: keys.length })}
                </Button>
              ) : scanFailed ? (
                <Button variant="outline" size="sm" onClick={() => void scan(false)}>{t('重试')}</Button>
              ) : <span>{t('已扫完，共 {length} 条。', { length: keys.length })}</span>}
          </footer>
        </aside>

        {/* 详情身份不含 nonce，保存时不会重建编辑器。 */}
        <div className="rd-detail-pane">
          {opened !== null ? (
            <KeyDetail
              t={t}
              key={`${conn.id}:${opened}`}
              rpc={rpc}
              notify={notify}
              conn={conn}
              name={opened}
              nonce={nonce}
              onChanged={onChanged}
              onClosed={() => {
                setOpened(null)
                requestAnimationFrame(() => searchInput.current?.focus())
              }}
            />
          ) : (
            <div className="rd-empty">
              <span className="rd-empty-icon"><KeyRound aria-hidden /></span>
              <h2>{t('选择一个键')}</h2>
              <p>{t('从左侧列表选择，查看内容与过期时间。')}</p>
              <span className="rd-empty-caption">{conn.name} · DB {conn.db}</span>
            </div>
          )}
        </div>
      </div>
    )
  }

  /** 新增条目时的表单字段（编辑时用服务端 `entry.get` 回的，那边才是真源） */
