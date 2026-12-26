/** 仅展示用户明确设置过的扩展名，不把插件的全部注册格式摊成设置表。 */
import { Button } from '@fizz/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@fizz/ui/select'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { matchingFileOpeners, useFileOpeners } from '@fizz/agent-kit/shared/lib/file-openers'
import { setDefaultFileOpener, useFileOpenerDefaults } from '@fizz/agent-kit/shared/lib/file-opener-prefs'
import { fileOpenerKey, fileOpenerLabel } from '@fizz/agent-kit/features/files/OpenWithDialog'

export function DefaultFileOpenersTab() {
  const t = useT()
  const defaults = useFileOpenerDefaults()
  const openers = useFileOpeners()
  const entries = Object.entries(defaults).sort(([a], [b]) => a.localeCompare(b))
  return <div className="space-y-4">
    <p className="text-sm text-muted-foreground">{t('仅显示手动设置过的文件类型。清除后按插件优先级打开；插件停用或卸载后自动移除相关默认项。')}</p>
    {!entries.length && <p className="text-sm text-muted-foreground">{t('尚未设置默认打开方式。请在文件菜单的“打开方式”中选择并设为默认。')}</p>}
    {entries.map(([ext, pref]) => {
      const candidates = matchingFileOpeners(`file.${ext}`, openers)
      const selected = candidates.find(o => fileOpenerKey(o) === fileOpenerKey(pref))
      return <div key={ext} className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <span className="w-20 shrink-0 font-mono text-sm text-foreground">.{ext}</span>
        <Select value={selected ? fileOpenerKey(selected) : ''} onValueChange={value => {
          const opener = candidates.find(o => fileOpenerKey(o) === value)
          if (opener) setDefaultFileOpener(ext, opener)
        }}>
          <SelectTrigger variant="muted" className="min-w-0 flex-1" aria-label={t('.{ext} 的默认打开方式', { ext })}><SelectValue placeholder={t('没有可用的打开方式')} /></SelectTrigger>
          <SelectContent>{candidates.map(o => <SelectItem key={fileOpenerKey(o)} value={fileOpenerKey(o)}>{fileOpenerLabel(o)}</SelectItem>)}</SelectContent>
        </Select>
        <Button variant="ghost" onClick={() => setDefaultFileOpener(ext, null)} aria-label={t('清除 .{ext} 的默认打开方式', { ext })}>{t('清除')}</Button>
      </div>
    })}
  </div>
}
