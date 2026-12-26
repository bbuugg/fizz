/** 信息屏：INFO 指标与配置开关 */
import * as React from 'react'
import { Button } from '@fizz/ui/button'
import { Input } from '@fizz/ui/input'
import { Label } from '@fizz/ui/label'
import { ScrollArea } from '@fizz/ui/scroll-area'
import { Activity, Clock3, Database, Gauge, HardDrive, Search, Server, Users } from 'lucide-react'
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
    const rawId = React.useId()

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
        <div className="rd-empty">
          <Activity aria-hidden className="size-6" />
          <Button variant="outline" size="sm" onClick={() => void load()}>{t('重试')}</Button>
        </div>
      )
    }
    if (!data) {
      return (
        <div className="rd-empty" role="status">
          <Spinner className="size-5" />{t('读取 INFO…')}
        </div>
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
      [t('版本'), overview.version, Server],
      [t('运行时长'), formatUptime(overview.uptime, t), Clock3],
      [t('当前键数'), data.dbsize, Database],
      [t('连接数'), overview.clients, Users],
      [t('内存'), formatBytes(overview.memory), HardDrive],
      [t('命中率'), overview.hitRate == null ? '-' : `${overview.hitRate}%`, Gauge],
      [t('已执行命令'), overview.commands, Activity]
    ]

    return (
      <div className="rd-info">
        <div className="rd-info-toolbar">
          <div className="rd-info-search"><Search aria-hidden />
          <Input
            variant="muted"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            placeholder={t("过滤（字段名 / 值）")}
            aria-label={t('过滤（字段名 / 值）')}
            className="h-8 pl-8 text-xs"
          /></div>
          <div className="flex shrink-0 items-center gap-2">
            <Label htmlFor={rawId} className="text-xs text-muted-foreground">{t('原始')}</Label>
            <Switch id={rawId} checked={raw} onCheckedChange={setRaw} />
          </div>
          <Button
            variant="bare"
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
            <pre className="rd-raw-info">
              {rawText}
            </pre>
          ) : (
            <div className="rd-info-content">
              <div className="rd-metrics">
                {cards.map(([label, value, MetricIcon]) => (
                  <div key={label} className="rd-metric">
                    <div className="rd-metric-label"><MetricIcon aria-hidden />{label}</div>
                    <div className="rd-metric-value" title={String(value ?? '-')}>
                      {String(value ?? '-')}
                    </div>
                  </div>
                ))}
              </div>
              {sections.map(section => (
                <section key={section.name} className="rd-info-section">
                  <h2>{section.name}</h2>
                  <dl className="rd-info-fields">
                    {section.rows.map(([key, value]) => (
                      <div key={key}>
                        <dt title={key}>{key}</dt>
                        <dd>{value}</dd>
                      </div>
                    ))}
                  </dl>
                </section>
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

