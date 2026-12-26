/** 信息屏：INFO 指标与配置开关 */
import * as React from 'react'
import { Button } from '@fizz/ui/button'
import { Input } from '@fizz/ui/input'
import { Label } from '@fizz/ui/label'
import { ScrollArea } from '@fizz/ui/scroll-area'
import { Separator } from '@fizz/ui/separator'
import { Spinner } from '@fizz/ui/spinner'
import { Switch } from '@fizz/ui/switch'
import { Icon, messageOf } from './shared'

  // -------------------------------------------------------------------------
  // 信息屏
  // -------------------------------------------------------------------------

export function formatUptime(seconds, t) {
    const total = Number(seconds)
    if (!Number.isFinite(total) || total <= 0) return String(seconds || '-')
    const days = Math.floor(total / 86400)
    const hours = Math.floor((total % 86400) / 3600)
    if (days > 0) return t("{days} 天 {hours} 小时", { days: days, hours: hours })
    const minutes = Math.floor((total % 3600) / 60)
    return hours > 0 ? t("{hours} 小时 {minutes} 分", { hours: hours, minutes: minutes }) : t("{minutes} 分", { minutes: minutes })
  }

export function formatBytes(value) {
    const bytes = Number(value)
    if (!Number.isFinite(bytes) || bytes <= 0) return String(value || '-')
    if (bytes >= 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`
    if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
    if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`
    return `${bytes} B`
  }

export function InfoMode({ rpc, notify, conn, nonce, t }) {
    const [data, setData] = React.useState(null)
    const [loadFailed, setLoadFailed] = React.useState(false)
    const [busy, setBusy] = React.useState(false)
    const [filter, setFilter] = React.useState('')
    const [raw, setRaw] = React.useState(false)

    const load = React.useCallback(async () => {
      setBusy(true)
      try {
        const res = await rpc('info', { conn: conn.id })
        setData(res)
        setLoadFailed(false)
      } catch (err) {
        setLoadFailed(true)
        notify.error(t(messageOf(err)))
      } finally {
        setBusy(false)
      }
    }, [rpc, conn.id])

    React.useEffect(() => {
      void load()
    }, [load, nonce])

    if (loadFailed) {
      return (
        <div className="flex flex-col items-start gap-2 p-3">
          <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => void load()}>{' '}{t("重试")}{' '}</Button>
        </div>
      )
    }
    if (!data) {
      return (
        <div className="flex items-center gap-2 p-3 text-xs text-muted-foreground">
          <Spinner className="size-3.5" />{' '}{t("读取 INFO…")}{' '}</div>
      )
    }

    const overview = data.overview || {}
    const needle = filter.trim().toLowerCase()
    const sections = (data.sections || [])
      .map((section) => ({
        ...section,
        rows: (section.rows || []).filter(
          ([key, value]) =>
            !needle ||
            String(key).toLowerCase().includes(needle) ||
            String(value).toLowerCase().includes(needle) ||
            String(section.name).toLowerCase().includes(needle)
        )
      }))
      .filter((section) => section.rows.length > 0 || (!needle && section.name))
    const rawText = needle
      ? String(data.raw || '')
          .split('\n')
          .filter((line) => line.toLowerCase().includes(needle))
          .join('\n')
      : String(data.raw || '')

    const cards = [
      [t("版本"), overview.version],
      [t("运行时长"), formatUptime(overview.uptime, t)],
      [t("当前键数"), data.dbsize],
      [t("连接数"), overview.clients],
      [t("内存"), formatBytes(overview.memory)],
      [t("命中率"), overview.hitRate === null ? '-' : `${overview.hitRate}%`],
      [t("已执行命令"), overview.commands]
    ]

    return (
      <div className="flex h-full min-h-0 flex-col">
        <div className="flex shrink-0 items-center gap-2 border-b px-3 py-1.5">
          <Input
            variant="muted"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            placeholder={t("过滤（字段名 / 值）")}
            className="h-7 text-xs"
          />
          <div className="flex shrink-0 items-center gap-1.5">
            <Label htmlFor="redis-info-raw" className="text-xs text-muted-foreground">{' '}{t("原始")}{' '}</Label>
            <Switch id="redis-info-raw" checked={raw} onCheckedChange={setRaw} />
          </div>
          <Button
            variant="ghost"
            size="icon-sm"
            title={t("刷新")}
            aria-label={t("刷新")}
            disabled={busy}
            onClick={() => void load()}
          >
            {busy ? <Spinner className="size-3.5" /> : <Icon name="RefreshCw" className="size-3.5" />}
          </Button>
        </div>

        <ScrollArea className="min-h-0 flex-1">
          {raw ? (
            <pre className="whitespace-pre-wrap break-all p-3 font-mono text-[11px] leading-relaxed">
              {rawText}
            </pre>
          ) : (
            <div className="flex flex-col gap-4 p-3">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {cards.map(([label, value]) => (
                  <div key={label} className="rounded border px-2 py-1.5">
                    <div className="text-[10px] text-muted-foreground">{label}</div>
                    <div className="truncate text-xs font-medium" title={String(value)}>
                      {String(value)}
                    </div>
                  </div>
                ))}
              </div>
              {sections.map((section) => (
                <div key={section.name} className="flex flex-col gap-1">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] font-medium uppercase text-muted-foreground">
                      {section.name}
                    </span>
                    <Separator className="flex-1" />
                  </div>
                  <ul className="flex flex-col">
                    {section.rows.map(([key, value]) => (
                      <li key={key} className="flex gap-2 py-0.5 text-[11px]">
                        <span className="w-48 shrink-0 truncate font-mono text-muted-foreground" title={key}>
                          {key}
                        </span>
                        <span className="min-w-0 flex-1 break-all font-mono" title={value}>
                          {value}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
              {sections.length === 0 ? (
                <p className="text-xs text-muted-foreground">{t("没有匹配「{filter}」的字段。", { filter: filter })}</p>
              ) : null}
            </div>
          )}
        </ScrollArea>
      </div>
    )
  }

