import { useCallback, useEffect, useRef, useState } from 'react'
import type { PluginClientRenderContext as Context } from '@fizz/plugin-sdk/client'
import { Alert, AlertDescription } from '@fizz/ui/alert'
import { Button } from '@fizz/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@fizz/ui/select'
import { SettingsGroup, SettingsPage } from '@fizz/ui/settings-navigation'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@fizz/ui/table'
import { RotateCcw, X } from 'lucide-react'
import {
  CONTROL_SLOTS,
  PAD_OPTIONS,
  cloneDefaultControls,
  keyboardLabel,
  normalizeDefaultControls,
  type ControlBinding,
  type DefaultControlMap
} from '../controls'
import type { MessageKey } from './messages'

type Translate = (key: MessageKey) => string
type SettingsItem = { id: string; value?: unknown }
const NONE = '__none__'

export function ControlsSettingsView({ ctx }: { ctx: Context }) {
  const tr = ctx.i18n.t as Translate
  const bridge = ctx.pluginSettings
  const [bindings, setBindings] = useState<DefaultControlMap | null>(null)
  const [capturing, setCapturing] = useState<number | null>(null)
  const [saving, setSaving] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)
  const queue = useRef<Promise<void>>(Promise.resolve())
  const pending = useRef(0)

  /** 修改即保存；串行落盘，避免连续改动时后发先至覆盖新值。 */
  const persist = useCallback((next: DefaultControlMap, message?: MessageKey) => {
    if (!bridge) return
    pending.current += 1
    setSaving(true)
    queue.current = queue.current.then(async () => {
      try {
        await bridge.save({ defaultControls: next })
        if (message) ctx.notify.success(tr(message))
      } catch (error) {
        ctx.notify.error(error instanceof Error ? error.message : String(error))
      } finally {
        pending.current -= 1
        if (pending.current === 0) setSaving(false)
      }
    })
  }, [bridge, ctx.notify, tr])

  const load = useCallback(async () => {
    if (!bridge) {
      setLoadFailed(true)
      ctx.notify.error(tr('当前宿主不支持自定义设置界面'))
      return
    }
    setLoadFailed(false)
    try {
      const items = await bridge.load() as SettingsItem[]
      const item = items.find((entry) => entry.id === 'defaultControls')
      setBindings(normalizeDefaultControls(item?.value) ?? cloneDefaultControls())
    } catch (error) {
      setLoadFailed(true)
      ctx.notify.error(error instanceof Error ? error.message : String(error))
    }
  }, [bridge, ctx, tr])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    if (capturing === null || !bindings) return
    const onKey = (event: KeyboardEvent) => {
      event.preventDefault()
      event.stopPropagation()
      if (event.key === 'Escape') {
        setCapturing(null)
        return
      }
      const code = event.keyCode
      if (!code) return
      const next: DefaultControlMap = {
        ...bindings,
        [String(capturing)]: { ...bindings[String(capturing)]!, key: code }
      }
      setBindings(next)
      persist(next)
      setCapturing(null)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [capturing, bindings, persist])

  const updateBinding = (id: number, patch: Partial<ControlBinding>) => {
    if (!bindings) return
    const next: DefaultControlMap = {
      ...bindings,
      [String(id)]: { ...bindings[String(id)]!, ...patch }
    }
    setBindings(next)
    persist(next)
  }

  const reset = () => {
    const next = cloneDefaultControls()
    setBindings(next)
    persist(next, '已恢复默认映射')
  }

  if (!bindings) {
    return (
      <div className="text-sm text-muted-foreground">
        {loadFailed ? tr('加载设置失败') : tr('正在加载…')}
      </div>
    )
  }

  const renderSlots = (hotkey: boolean) => (
    <Table>
      <TableHeader className="bg-muted/40">
        <TableRow className="hover:bg-transparent">
          <TableHead className="w-auto">{tr('功能')}</TableHead>
          <TableHead className="w-36 text-center">{tr('键盘')}</TableHead>
          <TableHead className="w-40 text-center">{tr('手柄')}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {CONTROL_SLOTS.filter((slot) => Boolean(slot.hotkey) === hotkey).map((slot) => {
          const binding = bindings[String(slot.id)] ?? { key: null, pad: null }
          return (
            <TableRow key={slot.id} className="hover:bg-transparent">
              <TableCell className="font-normal text-foreground">{tr(slot.label as MessageKey)}</TableCell>
              <TableCell className="text-right">
                <div className="flex items-center justify-end gap-1">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="min-w-24"
                    onClick={() => setCapturing(capturing === slot.id ? null : slot.id)}
                  >
                    {capturing === slot.id
                      ? tr('按下按键…')
                      : keyboardLabel(binding.key) || tr('未设置')}
                  </Button>
                  {binding.key !== null && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="px-2"
                      aria-label={tr('清除')}
                      onClick={() => updateBinding(slot.id, { key: null })}
                    >
                      <X className="size-3.5" />
                    </Button>
                  )}
                </div>
              </TableCell>
              <TableCell>
                <Select
                  value={binding.pad ?? NONE}
                  onValueChange={(value) => updateBinding(slot.id, { pad: value === NONE ? null : value })}
                >
                  <SelectTrigger variant="muted" className="h-8 w-40 text-sm">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>{tr('未设置')}</SelectItem>
                    {PAD_OPTIONS.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {tr(option.label as MessageKey)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </TableCell>
            </TableRow>
          )
        })}
      </TableBody>
    </Table>
  )

  return (
    <SettingsPage>
      {capturing !== null && (
        <Alert>
          <AlertDescription>{tr('按下要绑定的按键，按 Esc 取消')}</AlertDescription>
        </Alert>
      )}

      <SettingsGroup
        title={tr('游戏按键')}
        description={tr('新游戏在没有单游戏配置时使用这套全局默认键盘 / 手柄映射；在模拟器内修改过的按键会优先保存为该游戏自己的配置。')}
        action={
          <Button type="button" variant="outline" size="sm" disabled={saving} onClick={reset}>
            <RotateCcw className="size-3.5" />
            {tr('恢复默认')}
          </Button>
        }
      >
        {renderSlots(false)}
      </SettingsGroup>

      <SettingsGroup title={tr('系统快捷键')}>
        {renderSlots(true)}
      </SettingsGroup>
    </SettingsPage>
  )
}
