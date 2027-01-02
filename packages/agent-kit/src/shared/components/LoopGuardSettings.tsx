import { useEffect, useId, useState, type ReactNode } from 'react'
import { Layers, OctagonX, Repeat, TriangleAlert, Type } from 'lucide-react'
import { DEFAULT_LOOP_GUARD, MAX_LOOP_STOP, MIN_LOOP_WARN, readLoopGuard, type LoopGuardSettings } from '@fizz/workspace/prefs'
import { NumberField } from '@fizz/ui/number-field'
import { SettingsGroup, SettingsRow, SettingsSwitchRow } from '@fizz/ui/settings-navigation'
import { readPref, subscribePrefs, writePref } from '@fizz/agent-kit/shared/lib/prefs-sync'
import { useT } from '@fizz/agent-kit/shared/lib/language'

// Web 与手机各自解析 @fizz/ui，偏好读写和阈值校验共用。
const key = 'fizz.web.loopGuard'
const load = () => readLoopGuard(readPref(key))

export function LoopGuardSettingsGroup() {
  const tr = useT()
  const id = useId()
  const [settings, setSettings] = useState(load)
  useEffect(() => subscribePrefs(key, () => setSettings(load())), [])
  const save = (patch: Partial<LoopGuardSettings>) => {
    const next = { ...settings, ...patch }
    setSettings(next)
    writePref(key, JSON.stringify(next))
  }
  const threshold = (
    field: 'warn' | 'stop',
    title: string,
    description: string,
    icon: ReactNode,
    min: number,
    max: number
  ) => (
    <SettingsRow icon={icon} title={title} description={description} trailing={
      <NumberField variant="muted" className="w-24 font-mono" aria-label={title}
        value={settings[field]} min={min} max={max}
        invalidHint={tr('需为 {min}–{max} 的整数，离开输入框会夹到最近的边界', { min, max })}
        onValueChange={value => save({ [field]: value ?? Math.max(min, Math.min(max, DEFAULT_LOOP_GUARD[field])) })} />
    } />
  )
  return (
    <SettingsGroup title={tr('防循环')}>
      <SettingsSwitchRow id={id} icon={<Repeat className="size-3.5" />} title={tr('停止循环的回复')}
        description={tr('连续重复工具调用时先提醒，再停止本轮')}
        checked={settings.enabled} onCheckedChange={enabled => save({ enabled })} />
      {settings.enabled && <>
        {threshold('warn', tr('重复提醒次数'), tr('重复达到该次数时提醒模型换方法'),
          <TriangleAlert className="size-3.5" />, MIN_LOOP_WARN, settings.stop - 1)}
        {threshold('stop', tr('重复停止次数'), tr('重复达到该次数时强制结束本轮'),
          <OctagonX className="size-3.5" />, settings.warn + 1, MAX_LOOP_STOP)}
        <SettingsSwitchRow id={`${id}-cycles`} icon={<Layers className="size-3.5" />} title={tr('检测多步骤循环')}
          description={tr('相同的多步工具序列连续重复时停止')}
          checked={settings.cycles} onCheckedChange={cycles => save({ cycles })} />
        <SettingsSwitchRow id={`${id}-text`} icon={<Type className="size-3.5" />} title={tr('检测重复文本')}
          description={tr('正文反复输出相同片段时停止生成')}
          checked={settings.text} onCheckedChange={text => save({ text })} />
      </>}
    </SettingsGroup>
  )
}
