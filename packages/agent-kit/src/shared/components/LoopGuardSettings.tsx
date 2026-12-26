import { useEffect, useId, useState } from 'react'
import { DEFAULT_LOOP_GUARD, MAX_LOOP_STOP, MIN_LOOP_WARN, readLoopGuard, type LoopGuardSettings } from '@fizz/contracts'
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
  const threshold = (field: 'warn' | 'stop', title: string, min: number, max: number) => (
    <SettingsRow title={title} trailing={
      <NumberField variant="muted" className="w-24 font-mono" aria-label={title}
        value={settings[field]} min={min} max={max}
        invalidHint={tr('需为 {min}–{max} 的整数，离开输入框会夹到最近的边界', { min, max })}
        onValueChange={value => save({ [field]: value ?? Math.max(min, Math.min(max, DEFAULT_LOOP_GUARD[field])) })} />
    } />
  )
  return (
    <SettingsGroup title={tr('防循环')}>
      <SettingsSwitchRow id={id} title={tr('停止循环的回复')}
        description={tr('工具、参数和结果连续相同时，先提醒模型换方法，再停止本轮。仅错误相同只提醒。')}
        checked={settings.enabled} onCheckedChange={enabled => save({ enabled })} />
      {settings.enabled && <>
        {threshold('warn', tr('重复提醒次数'), MIN_LOOP_WARN, settings.stop - 1)}
        {threshold('stop', tr('重复停止次数'), settings.warn + 1, MAX_LOOP_STOP)}
        <SettingsSwitchRow id={`${id}-cycles`} title={tr('检测多步骤循环')}
          description={tr('相同的 2–4 个工具调用及结果连续重复 4 轮时停止。')}
          checked={settings.cycles} onCheckedChange={cycles => save({ cycles })} />
        <SettingsSwitchRow id={`${id}-text`} title={tr('检测重复文本')}
          description={tr('正文连续重复相同片段且没有新内容时，停止生成。')}
          checked={settings.text} onCheckedChange={text => save({ text })} />
      </>}
    </SettingsGroup>
  )
}
