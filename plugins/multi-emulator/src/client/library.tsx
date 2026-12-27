import { useEffect, useRef, useState } from 'react'
import type { PluginClientRenderContext as Context } from '@fizz/plugin-sdk/client'
import { Download, ExternalLink, Play, RefreshCw, Trash2 } from 'lucide-react'
import { Button } from '@fizz/ui/button'
import { openExternal, triggerBlobDownload } from '@fizz/plugin-sdk/utils'
import type { SavedRom, StoredRom } from '../library'
import { getSystem, type SystemId } from '../systems'
import { base64ToBytes } from './rom'
import { downloadSavedRom } from './download'
import type { MessageKey } from './messages'

export function RomLibrary({ ctx, busy, onLoad }: {
  ctx: Context; busy: boolean; onLoad: (rom: { id?: string; name: string; bytes: ArrayBuffer; system: SystemId }) => void
}) {
  const tr = ctx.i18n.t as (key: MessageKey) => string
  const [entries, setEntries] = useState<SavedRom[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [deleting, setDeleting] = useState<string | null>(null)
  const alive = useRef(true)
  const active = useRef(false)
  async function refresh() {
    if (active.current) return
    active.current = true
    setLoading(true)
    setError('')
    try {
      const items = await ctx.rpc<SavedRom[]>('rom.list')
      if (alive.current) setEntries(items)
    } catch {
      if (alive.current) setError(tr('游戏库加载失败，请重试'))
    } finally {
      active.current = false
      if (alive.current) setLoading(false)
    }
  }
  useEffect(() => {
    alive.current = true
    void refresh()
    return () => { alive.current = false }
    // ctx 是渲染快照，不放入依赖。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  async function run(entry: SavedRom, action: 'play' | 'download' | 'remove') {
    if (active.current || busy) return
    active.current = true
    setLoading(true)
    setError('')
    try {
      if (action === 'remove') {
        await ctx.rpc('rom.remove', { id: entry.id })
        if (alive.current) { setEntries(items => items.filter(item => item.id !== entry.id)); setDeleting(null) }
      } else {
        const stored = await ctx.rpc<StoredRom>('rom.load', { id: entry.id })
        if (!alive.current) return
        if (action === 'download') {
          downloadSavedRom(stored, triggerBlobDownload)
          ctx.notify.success(tr('已发起 ROM 下载'))
        } else onLoad({ id: stored.id, name: stored.name, bytes: base64ToBytes(stored.base64), system: stored.system })
      }
    } catch {
      if (alive.current) setError(tr('游戏库操作失败，请刷新后重试'))
    } finally {
      active.current = false
      if (alive.current) setLoading(false)
    }
  }
  async function visit(url: string) {
    try {
      const result = await openExternal(url)
      if (!result.ok) ctx.notify.error(tr('打开链接失败'))
    } catch { ctx.notify.error(tr('打开链接失败')) }
  }
  return <div className="multi-emulator-library">
    <section className="space-y-2 text-left">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{tr('已保存的游戏')}</h3>
        <Button size="sm" variant="ghost" disabled={loading || busy} onClick={() => void refresh()}><RefreshCw aria-hidden="true" />{tr('刷新')}</Button>
      </div>
      <div role="status" className="text-xs text-muted-foreground">{error || (loading ? tr('正在处理…') : entries.length === 0 ? tr('还没有保存的游戏，导入 ROM 后会自动保存。') : '')}</div>
      <div className="multi-emulator-games">
      {entries.map(entry => <div key={entry.id} className="multi-emulator-game">
        <div className="multi-emulator-game-name text-sm font-medium text-foreground">{entry.name}</div>
        <span className="text-xs text-muted-foreground">{tr(getSystem(entry.system).labelKey)} · {(entry.size / 1024 / 1024).toFixed(2)} MiB</span>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="secondary" disabled={loading || busy} aria-label={`${tr('开始游戏')} ${entry.name}`} onClick={() => void run(entry, 'play')}><Play aria-hidden="true" />{tr('开始游戏')}</Button>
          <Button size="sm" variant="outline" disabled={loading || busy} aria-label={`${tr('下载 ROM')} ${entry.name}`} onClick={() => void run(entry, 'download')}><Download aria-hidden="true" />{tr('下载 ROM')}</Button>
          <Button size="sm" variant="ghost" disabled={loading || busy} aria-label={`${tr('删除')} ${entry.name}`} onClick={() => setDeleting(entry.id)}><Trash2 aria-hidden="true" /></Button>
        </div>
        {deleting === entry.id && <>
          <span className="text-xs text-muted-foreground">{tr('仅删除服务端 ROM，不会删除浏览器中的进度存档。确认删除？')}</span>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="destructive" disabled={loading || busy} onClick={() => void run(entry, 'remove')}>{tr('确认删除')}</Button>
            <Button size="sm" variant="ghost" disabled={loading || busy} onClick={() => setDeleting(null)}>{tr('取消')}</Button>
          </div>
        </>}
      </div>)}
      </div>
      <p className="text-xs text-muted-foreground">{tr('ROM 保存在当前 Fizz 服务端，换设备连接同一服务端即可使用。游戏进度存档仍仅保存在当前浏览器。')}</p>
      <p className="text-xs text-muted-foreground">{tr('最多 128 个文件 / 256 MiB；同一服务端的使用者共享此游戏库。')}</p>
    </section>
    <section className="space-y-2 border-t border-border pt-4 text-left">
      <h3 className="text-sm font-semibold">{tr('获取游戏 ROM')}</h3>
      <Button variant="link" className="h-auto px-0" onClick={() => void visit('https://itch.io/games/tag-nes')}>itch.io — {tr('NES 游戏分类')}<ExternalLink aria-hidden="true" /></Button>
      <p className="text-xs text-muted-foreground">{tr('有免费和付费的 NES 自制游戏，选择明确提供 .nes ROM 下载的作品。')}</p>
      <Button variant="link" className="h-auto px-0" onClick={() => void visit('https://morphcatgames.itch.io/')}>{tr('Morphcat Games 官方页面')}<ExternalLink aria-hidden="true" /></Button>
      <p className="text-xs text-muted-foreground">{tr('NES 游戏开发者的发布页面，购买前确认商品包含 NES ROM，而不只是 PC 版。')}</p>
      <p className="text-xs text-muted-foreground">{tr('请遵守作者许可，仅上传和使用你有权使用的 ROM。')}</p>
    </section>
  </div>
}
