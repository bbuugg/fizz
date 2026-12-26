import { useEffect, useRef, useState } from 'react'
import type { ApiRequestEntry } from '../shared/types'
import { errText } from './common'

type Draft = Omit<ApiRequestEntry, 'createdAt' | 'updatedAt'>

/** 只在保存或关闭时比较内容，避免每次输入都序列化大正文和附件。 */
export function useRequestSave(ctx: any, initialized: boolean, draft: Draft, setName: (name: string) => void, setSavedId: (id: string) => void) {
  const [saving, setSaving] = useState(false)
  const [saveOpen, setSaveOpen] = useState(false)
  const baseline = useRef<Draft | null>(null)
  const latest = useRef(draft)
  latest.current = draft
  const ctxRef = useRef(ctx)
  ctxRef.current = ctx

  useEffect(() => {
    if (initialized) baseline.current = latest.current
  }, [initialized])

  useEffect(() => {
    if (!draft.id) return
    return ctxRef.current.subscribe('data-changed', ({ metadata }: { metadata?: Pick<Draft, 'id' | 'name'> }) => {
      const previous = baseline.current
      if (!previous || metadata?.id !== draft.id) return
      // 仅同步侧栏改名；不丢弃面板里尚未保存的名称和正文。
      if (latest.current.name === previous.name) setName(metadata.name)
      baseline.current = { ...previous, name: metadata.name }
    })
  }, [draft.id, setName])

  const isDirty = () => !!baseline.current && JSON.stringify(latest.current) !== JSON.stringify(baseline.current)

  const persist = async (name: string, groupId?: string) => {
    if (!initialized || saving) return false
    if (draft.id && !isDirty()) return true
    setSaving(true)
    try {
      const request: Partial<Draft> = { ...draft, name: name.trim() }
      // 普通保存不回写旧分组，也不覆盖其他面板改过的名称。
      if (!draft.id) request.groupId = groupId
      else if (draft.name === baseline.current?.name) delete request.name
      const saved = await ctx.rpc('request.save', { request, returnSaved: true }) as ApiRequestEntry
      baseline.current = { ...draft, id: saved.id, name: saved.name }
      setSavedId(saved.id)
      if (latest.current.name === draft.name) setName(saved.name)
      setSaveOpen(false)
      ctx.notify.success(ctx.i18n.t('已保存'))
      return true
    } catch (err) {
      ctx.notify.error(ctx.i18n.t('保存失败：') + errText(err))
      return false
    } finally {
      setSaving(false)
    }
  }

  const save = () => {
    if (!initialized || saving || saveOpen) return
    if (!draft.id) setSaveOpen(true)
    else void persist(draft.name)
  }
  const confirmSaveDialog = async (name: string, groupId?: string) => { await persist(name, groupId) }
  return { saving, saveOpen, setSaveOpen, save, persist, confirmSaveDialog, isDirty }
}
