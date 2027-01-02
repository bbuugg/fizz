/**
 * 子智能体设置（导航上：设置 → AI → 子智能体）。
 *
 * 两类条目在**同一个列表**里（内置在前、自定义在后）：
 * - **系统内置**（`explorer` / `reviewer` / `image_reader`）：名称、用途、指令、工具白名单
 *   都来自 `@fizz/agent` 的规格，但用户可以在本页覆盖（`subagentSettings.overrides`）；
 *   **可以恢复默认，不能删除**。
 * - **自定义**（`custom-*`）：定义随设置落盘（`subagentSettings.definitions`），可新建 /
 *   编辑 / 删除。
 *
 * 列表仅显示条目状态与操作，模型和步数在编辑表单里配置：
 * - 内置的模型 / 步数走 `models[id]` / `maxSteps[id]`（覆盖表里不放这两项，避免两处真源）；
 * - 自定义的模型 / 步数写回定义本身（`definitions[].modelConfigId/modelId/maxSteps`）。
 *
 * 内置定义的完整视图由服务端合成（渲染端不能 import `@fizz/agent`），见
 * `apps/server/src/api/subagents/route.ts` 的 `builtinViews`。
 */
import { useState } from 'react'
import { toast } from 'sonner'
import { Pencil, Plus, RotateCcw, Timer, Trash2 } from 'lucide-react'
import { Button } from '@fizz/ui/button'
import { Switch } from '@fizz/ui/switch'
import { ConfirmDeleteDialog } from '@fizz/agent-kit/shared/components/ConfirmDeleteDialog'
import { NumberField } from '@fizz/ui/number-field'
import {
  SettingsGroup,
  SettingsPage,
  SettingsRow
} from '@fizz/ui/settings-navigation'
import {
  SettingsInlineSubpageHeader,
  useSettingsNavigation
} from '@fizz/agent-kit/features/settings/navigation'
import { SettingsChoicePopover } from '@fizz/agent-kit/features/settings/ChoicePopover'
import { DEFAULT_SUBAGENT_IDLE_TIMEOUT_SEC, MAX_SUBAGENT_IDLE_TIMEOUT_SEC } from '@fizz/workspace/prefs'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { BUILTIN_SUBAGENT_IDS, SUBAGENT_META, type BuiltinSubagentView, type SubagentDefinition, type SubagentId } from '@fizz/workspace/subagent-settings'
import {
  SubagentDialog,
  definitionOf,
  draftOf,
  emptySubagentDraft,
  type SubagentDraft
} from '@fizz/agent-kit/features/settings/SubagentDialog'
import { toolLabel } from '@fizz/agent-kit/shared/lib/parts'
import { useAgentStore } from '@fizz/agent-kit/shared/lib/stores/agent-store'
import { useT } from '@fizz/agent-kit/shared/lib/language'

/** 编辑弹窗的当前目标：内置（带 id）或自定义；新建 = `builtinId` 为空且 id 未定 */
interface DialogState {
  draft: SubagentDraft
  /** 非空 = 正在编辑这个内置子智能体 */
  builtinId?: SubagentId
}

export function SubagentsTab({ app, subpage }: { app: AgentApp; subpage?: string }) {
  const tr = useT()
  const [dialog, setDialog] = useState<DialogState | null>(null)
  /** 待确认删除的自定义子智能体 */
  const [deletingSubagent, setDeletingSubagent] = useState<SubagentDefinition | null>(null)

  const subagentSettings = app.subagentSettings
  const subagentDefinitions = subagentSettings?.definitions ?? []

  /** 服务端还没把内置视图拉回来时，先用展示元数据占位（编辑 / 恢复先禁用） */
  const builtinsLoaded = app.subagentBuiltins.length > 0
  const builtinViews: BuiltinSubagentView[] = builtinsLoaded
    ? app.subagentBuiltins
    : BUILTIN_SUBAGENT_IDS.map((id) => ({
        id,
        name: SUBAGENT_META[id]?.name ?? id,
        description: SUBAGENT_META[id]?.hint ?? '',
        tools: [],
        overridden: false
      }))

  /** 保存整份自定义清单；返回错误文案（null = 成功） */
  const saveSubagentDefinitions = async (next: SubagentDefinition[]): Promise<string | null> => {
    const ok = await app.saveSubagentDefinitions(next)
    if (ok) return null
    return tr('保存失败：{error}', {
      error: useAgentStore.getState().error ?? tr('未知原因')
    })
  }

  /** 保存整份内置覆盖；返回错误文案（null = 成功） */
  const saveSubagentOverrides = async (
    next: Partial<Record<SubagentId, SubagentDefinition>>
  ): Promise<string | null> => {
    const ok = await app.saveSubagentOverrides(next)
    if (ok) return null
    return tr('保存失败：{error}', {
      error: useAgentStore.getState().error ?? tr('未知原因')
    })
  }

  /**
   * 子智能体模型选项：把所有模型配置下的模型摊平成一份清单。
   * 值用 `configId::modelId`（configId 是 UUID，不会含 `::`）。
   */
  const subagentModelChoices = (app.models ?? []).flatMap((config) =>
    (config.models ?? []).map((model) => ({
      value: `${config.id}::${model.id}`,
      label: `${config.name} · ${model.name || model.id}`
    }))
  )
  /**
   * 模型下拉的可见标题（`items` 与选项共用同一份，避免两处字面量漂移）。
   * Base UI 不给 `items` 时触发器里显示的是原始 value（`配置id::模型id`）。
   */
  const subagentModelItems: Record<string, string> = Object.fromEntries(
    subagentModelChoices.map((choice) => [choice.value, choice.label])
  )
  const savedSubagentModel =
    subagentSettings?.modelConfigId && subagentSettings.modelId
      ? `${subagentSettings.modelConfigId}::${subagentSettings.modelId}`
      : 'inherit'
  const subagentModelValue =
    savedSubagentModel === 'inherit' ||
    subagentModelChoices.some((choice) => choice.value === savedSubagentModel)
      ? savedSubagentModel
      : 'inherit'
  const savedSubagentModelUnavailable =
    savedSubagentModel !== 'inherit' && subagentModelValue === 'inherit'

  const saveSubagentModel = async (value: string): Promise<void> => {
    const next = modelRefOf(value)
    const ok = await app.setSubagentModel(next)
    if (!ok) {
      toast.error(tr('保存失败：{error}', { error: useAgentStore.getState().error ?? tr('未知原因') }))
      return
    }
    toast.success(next ? tr('已保存子智能体模型') : tr('子智能体已改为沿用父会话模型'))
  }

  /** 把模型引用折成下拉值；配置已被删掉时回落 `inherit`，不显示成「还配着」 */
  const selectModelValue = (ref: { modelConfigId: string; modelId: string } | null): string => {
    if (!ref) return 'inherit'
    const value = `${ref.modelConfigId}::${ref.modelId}`
    return subagentModelChoices.some((choice) => choice.value === value) ? value : 'inherit'
  }

  /** 内置子智能体自己那份模型的下拉值（`inherit` = 用兜底模型） */
  const modelValueOf = (id: SubagentId): string => selectModelValue(subagentSettings?.models?.[id] ?? null)

  /**
   * 自定义子智能体的模型下拉值：`models[id]`（若有）优先，其次才是定义里那份。
   * 前者是运行时真正的优先级，界面必须显示生效值。
   */
  const customModelValueOf = (def: SubagentDefinition): string =>
    selectModelValue(
      subagentSettings?.models?.[def.id] ??
        (def.modelConfigId && def.modelId
          ? { modelConfigId: def.modelConfigId, modelId: def.modelId }
          : null)
    )

  /** 保存内置子智能体自己的模型（`inherit` = 回兜底模型） */
  const saveSubagentModelFor = async (
    id: SubagentId,
    name: string,
    value: string
  ): Promise<void> => {
    const ok = await app.setSubagentModelFor(id, modelRefOf(value))
    if (!ok) {
      toast.error(tr('保存失败：{error}', { error: useAgentStore.getState().error ?? tr('未知原因') }))
      return
    }
    toast.success(
      value !== 'inherit'
        ? tr('「{name}」已单独指定模型', { name })
        : tr('「{name}」已改为沿用兜底模型', { name })
    )
  }

  /**
   * 读图子智能体选中的模型如果**明确**关了图片输入就当场提醒。
   *
   * 只在这个子智能体自己配了模型时才有结论：没配时它落到的可能是兜底 / 父模型，
   * 设置页此刻算不出来，硬猜会误报。真正的闸在引擎里（起跑前就拒绝）。
   */
  const imageReaderHasNoVision = (() => {
    const ref = subagentSettings?.models?.image_reader
    if (!ref) return false
    const config = (app.models ?? []).find((c) => c.id === ref.modelConfigId)
    const entry = config?.models?.find((m) => m.id === ref.modelId)
    return entry?.settings?.imageInput === false
  })()

  /** 某个内置项是否已经不是系统默认（覆盖 / 专属模型 / 专属步数任一存在） */
  const customized = (view: BuiltinSubagentView): boolean =>
    view.overridden ||
    Boolean(subagentSettings?.models?.[view.id]) ||
    subagentSettings?.maxSteps?.[view.id] !== undefined

  /** 打开内置编辑弹窗：模型 / 步数用 per-id 表里的当前值（覆盖表里没有它们） */
  const editBuiltin = (view: BuiltinSubagentView): void => {
    const steps = subagentSettings?.maxSteps?.[view.id]
    setDialog({
      builtinId: view.id,
      draft: {
        ...draftOf(view),
        model: modelValueOf(view.id),
        maxSteps: steps !== undefined ? String(steps) : ''
      }
    })
  }

  /**
   * 内置编辑提交：覆盖表写名称 / 用途 / 指令 / 工具白名单；模型 / 步数仍写回
   * `models` / `maxSteps`。
   */
  const submitBuiltin = async (id: SubagentId, draft: SubagentDraft): Promise<string | null> => {
    const built = definitionOf(draft)
    if (!built.definition) return tr('填写有误')
    const nextOverrides = { ...(subagentSettings?.overrides ?? {}) }
    nextOverrides[id] = {
      id,
      name: built.definition.name,
      description: built.definition.description,
      ...(built.definition.instructions ? { instructions: built.definition.instructions } : {}),
      tools: [...draft.tools]
    }
    const failure = await saveSubagentOverrides(nextOverrides)
    if (failure) return failure

    // 模型：只有真正变了才写，避免每次编辑都触发一次刷新
    if (draft.model !== modelValueOf(id)) {
      const ok = await app.setSubagentModelFor(id, modelRefOf(draft.model))
      if (!ok) {
        return tr('保存失败：{error}', {
          error: useAgentStore.getState().error ?? tr('未知原因')
        })
      }
    }
    // 步数：同上
    const currentSteps = subagentSettings?.maxSteps?.[id] ?? null
    const nextSteps = built.definition.maxSteps ?? null
    if (nextSteps !== currentSteps) {
      const ok = await app.setSubagentMaxSteps(id, nextSteps)
      if (!ok) {
        return tr('保存失败：{error}', {
          error: useAgentStore.getState().error ?? tr('未知原因')
        })
      }
    }
    toast.success(tr('已保存'))
    return null
  }

  /** 自定义子智能体提交：新建即启用（用户刚建完还要去勾一下，多半会以为没生效） */
  const submitCustom = async (draft: SubagentDraft): Promise<string | null> => {
    const built = definitionOf(draft)
    if (!built.definition) return tr('填写有误')
    // ⚠️ 用「id 是否已存在」判断新建还是编辑：新建时 id 是刚生成的，
    // 拿 `draft.id` 判会把新条目当成「编辑一个不存在的 id」，结果什么都没保存。
    const exists = subagentDefinitions.some((d) => d.id === draft.id)
    const next = exists
      ? subagentDefinitions.map((d) => (d.id === draft.id ? built.definition! : d))
      : [...subagentDefinitions, built.definition]
    const failure = await saveSubagentDefinitions(next)
    if (failure) return failure
    if (exists && subagentSettings?.models?.[built.definition.id]) {
      const ok = await app.setSubagentModelFor(built.definition.id, null)
      if (!ok) {
        return tr('保存失败：{error}', {
          error: useAgentStore.getState().error ?? tr('未知原因')
        })
      }
    }
    if (exists && subagentSettings?.maxSteps?.[built.definition.id] !== undefined) {
      const ok = await app.setSubagentMaxSteps(built.definition.id, null)
      if (!ok) {
        return tr('保存失败：{error}', {
          error: useAgentStore.getState().error ?? tr('未知原因')
        })
      }
    }
    if (!exists) await app.toggleSubagent(built.definition.id, true)
    toast.success(tr('已保存'))
    return null
  }

  /** 恢复某个内置项的全部默认配置（覆盖 + 专属模型 + 专属步数） */
  const restoreBuiltin = async (view: BuiltinSubagentView): Promise<void> => {
    const ok = await app.resetSubagent(view.id)
    if (!ok) {
      toast.error(tr('保存失败：{error}', { error: useAgentStore.getState().error ?? tr('未知原因') }))
      return
    }
    toast.success(tr('「{name}」已恢复默认配置', { name: view.name }))
  }

  /** 内置和自定义子智能体共用的行尾开关。 */
  const enabledSwitch = (id: SubagentId, name: string) => {
    return (
      <Switch
        className="ml-2"
        aria-label={tr('启用子智能体 {name}', { name })}
        checked={subagentSettings?.enabled.includes(id) ?? false}
        disabled={!app.api}
        onCheckedChange={async (enabled) => {
          const ok = await app.toggleSubagent(id, enabled)
          // ⚠️ 必须自己看结果：`withRefresh` 失败只往 store 写 error，而
          // `app.error` **只有登录页会渲染**（ConnectGate）。不在这里
          // 兜一次的话，保存失败的表现就是「点了没反应」。
          if (!ok) {
            toast.error(
              tr('保存失败：{error}', {
                error: useAgentStore.getState().error ?? tr('未知原因')
              })
            )
          } else if (!enabled) {
            toast.success(tr('已停用「{name}」子智能体', { name }))
          } else {
            // 开启也要吭一声：开了不等于这一轮就会派活，别让用户盯着
            // 一个没变化的界面猜「到底开没开」
            toast.success(tr('已启用「{name}」子智能体', { name }), {
              description: tr('是否派活由主 Agent 自己判断，简单的活它通常自己干')
            })
          }
        }}
      />
    )
  }

  const view = subpage === 'defaults' ? 'defaults' : 'root'
  const { openSubpage } = useSettingsNavigation()

  return (
    <SettingsPage>
      {view === 'root' && (
        <SettingsGroup
          title={(
            <span className="flex items-center justify-between gap-2">
              <span>{tr('子智能体（subagent）')}</span>
              <button
                type="button"
                aria-label={tr('新建子智能体')}
                title={tr('新建子智能体')}
                onClick={() => setDialog({ draft: emptySubagentDraft() })}
                className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-primary-soft hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                <Plus aria-hidden className="size-3.5" />
              </button>
            </span>
          )}
          description={
            <>
              {tr('把长任务交给子智能体，省主对话上下文。可以为每个子智能体单独选择可用工具。')}
              {tr('每项可单独设步数上限，留空用默认。')}
            </>
          }
          footer={tr('内置子智能体可以编辑并恢复默认，但不能删除；自定义子智能体可新建、编辑、删除。')}
        >
          <ul className="divide-y divide-border">
            {builtinViews.map((view) => {
              const id = view.id
              return (
                <li key={id} className="flex flex-wrap items-center gap-2 p-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm text-foreground">{view.name}</span>
                      <code className="text-[0.625rem] text-muted-foreground">agent-{id}</code>
                      <span className="text-xs text-muted-foreground">{tr('内置')}</span>
                    </div>
                    <p className="mt-0.5 line-clamp-2 text-xs leading-4 text-muted-foreground">
                      {view.description}
                    </p>
                    {view.tools.length > 0 && (
                      <div className="mt-1 flex flex-wrap gap-1">
                        {view.tools.map((key) => (
                          <span
                            key={key}
                            className="rounded bg-muted px-1.5 py-0.5 text-[0.625rem] text-muted-foreground"
                          >
                            {toolLabel(key)}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="ml-auto flex shrink-0 items-center gap-1">
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-7"
                      aria-label={tr('编辑 {name}', { name: view.name })}
                      disabled={!builtinsLoaded}
                      onClick={() => editBuiltin(view)}
                    >
                      <Pencil className="size-3.5" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-7"
                      aria-label={tr('恢复默认 {name}', { name: view.name })}
                      disabled={!builtinsLoaded || !customized(view)}
                      onClick={() => void restoreBuiltin(view)}
                    >
                      <RotateCcw className="size-3.5" />
                    </Button>
                    {enabledSwitch(id, view.name)}
                  </div>
                  {id === 'image_reader' && imageReaderHasNoVision && (
                    <p className="basis-full text-[0.6875rem] leading-4 text-destructive">
                      {tr('这个模型没有开启图片输入，读图会直接失败。')}
                    </p>
                  )}
                </li>
              )
            })}

            {subagentDefinitions.map((def) => {
              const effectiveSteps = subagentSettings?.maxSteps?.[def.id] ?? def.maxSteps
              return (
                <li key={def.id} className="flex flex-wrap items-center gap-2 p-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-sm text-foreground">{def.name}</span>
                      <code className="wrap-anywhere text-[0.625rem] text-muted-foreground">
                        agent-{def.id}
                      </code>
                    </div>
                    <p className="mt-0.5 line-clamp-2 text-xs leading-4 text-muted-foreground">
                      {def.description}
                    </p>
                    {def.tools.length > 0 && (
                      <div className="mt-1 flex flex-wrap gap-1">
                        {def.tools.map((key) => (
                          <span
                            key={key}
                            className="rounded bg-muted px-1.5 py-0.5 text-[0.625rem] text-muted-foreground"
                          >
                            {toolLabel(key)}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="ml-auto flex shrink-0 items-center gap-1">
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-7"
                      aria-label={tr('编辑 {name}', { name: def.name })}
                      onClick={() =>
                        setDialog({
                          draft: {
                            ...draftOf(def),
                            model: customModelValueOf(def),
                            maxSteps: effectiveSteps !== undefined ? String(effectiveSteps) : ''
                          }
                        })
                      }
                    >
                      <Pencil className="size-3.5" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-7 text-muted-foreground hover:text-destructive"
                      aria-label={tr('删除 {name}', { name: def.name })}
                      onClick={() => setDeletingSubagent(def)}
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                    {enabledSwitch(def.id, def.name)}
                  </div>
                </li>
              )
            })}
          </ul>

        </SettingsGroup>
      )}

      {view === 'root' && (
        <SettingsGroup
          title={tr('子智能体')}
          footer={tr('子智能体默认关闭；是否派活由主 Agent 判断。')}
        >
          <SettingsRow
            title={tr('默认行为')}
            description={tr('兜底模型与空闲超时')}
            onClick={() => openSubpage('defaults', { title: tr('默认行为') })}
          />
        </SettingsGroup>
      )}

      {view === 'defaults' && (
        <>
          <SettingsInlineSubpageHeader
            title={tr('默认行为')}
            backLabel={tr('返回子智能体')}
          />
          <SettingsGroup title={tr('默认行为')}>
            <SettingsChoicePopover
              title={tr('子智能体兜底模型')}
              description={
                savedSubagentModelUnavailable
                  ? tr('原模型已不可用。')
                  : `${tr('没指定就用这里的兜底模型')} ${tr('模型不可用时自动退回父会话模型')}`
              }
              valueLabel={
                subagentModelValue === 'inherit'
                  ? tr('沿用父会话模型')
                  : subagentModelItems[subagentModelValue] ?? tr('沿用父会话模型')
              }
              value={subagentModelValue}
              options={[
                { value: 'inherit', label: tr('沿用父会话模型') },
                ...subagentModelChoices
              ]}
              onSelect={(value) => {
                if (value !== subagentModelValue) void saveSubagentModel(value)
              }}
            />
            <SettingsRow
              icon={<Timer className="size-3.5" />}
              title={tr('子智能体空闲超时')}
              description={tr('派活后多久没有任何进展就中止整轮；0 = 关闭。默认 {n} 秒。', {
                n: DEFAULT_SUBAGENT_IDLE_TIMEOUT_SEC
              })}
              trailing={(
                <span className="flex shrink-0 items-center gap-1.5">
                  <NumberField
                    variant="muted"
                    value={app.subagentIdleTimeoutSec}
                    min={0}
                    max={MAX_SUBAGENT_IDLE_TIMEOUT_SEC}
                    onValueChange={(next) =>
                      app.setSubagentIdleTimeoutSec(next ?? DEFAULT_SUBAGENT_IDLE_TIMEOUT_SEC)
                    }
                    invalidHint={tr('需为 {min}–{max} 的整数，离开输入框会夹到最近的边界', {
                      min: 0,
                      max: MAX_SUBAGENT_IDLE_TIMEOUT_SEC
                    })}
                    aria-label={tr('子智能体空闲超时')}
                    className="w-24 font-mono"
                  />
                  <span className="text-xs text-muted-foreground">{tr('秒')}</span>
                </span>
              )}
            />
            <SettingsRow
              icon={<RotateCcw className="size-3.5" />}
              title={tr('子智能体模型请求重试')}
              description={tr('0 = 不限；已跑完的工具步骤不会重跑')}
              trailing={(
                <span className="flex shrink-0 items-center gap-1.5">
                  <NumberField
                    variant="muted"
                    value={app.subagentMaxRetries}
                    min={0}
                    onValueChange={(next) => app.setSubagentMaxRetries(next ?? 0)}
                    invalidHint={tr('需为不小于 0 的整数（0 = 不限）')}
                    aria-label={tr('子智能体模型请求重试')}
                    className="w-24 font-mono"
                  />
                  <span className="text-xs text-muted-foreground">{tr('次')}</span>
                </span>
              )}
            />
          </SettingsGroup>
        </>
      )}

      <SubagentDialog
        open={dialog !== null}
        initial={dialog?.draft ?? emptySubagentDraft()}
        modelChoices={subagentModelChoices}
        onOpenChange={(open) => {
          if (!open) setDialog(null)
        }}
        onSubmit={async (draft) => {
          const failure = dialog?.builtinId
            ? await submitBuiltin(dialog.builtinId, draft)
            : await submitCustom(draft)
          if (!failure) setDialog(null)
          return failure
        }}
      />

      <ConfirmDeleteDialog
        open={deletingSubagent !== null}
        title={tr('删除子智能体？')}
        description={tr('「{name}」会从设置里移除，并从启用清单里摘掉；历史消息里仍显示它当时的名字。', {
          name: deletingSubagent?.name ?? ''
        })}
        onCancel={() => setDeletingSubagent(null)}
        onConfirm={() => {
          const target = deletingSubagent
          setDeletingSubagent(null)
          if (!target) return
          void (async () => {
            const next = subagentDefinitions.filter((d) => d.id !== target.id)
            const failure = await saveSubagentDefinitions(next)
            if (failure) toast.error(failure)
            else toast.success(tr('已删除'))
          })()
        }}
      />
    </SettingsPage>
  )
}

/** 下拉值 `configId::modelId` → 模型引用（`inherit` / 残缺值 = null） */
function modelRefOf(value: string): { configId: string; modelId: string } | null {
  if (value === 'inherit') return null
  const separator = value.indexOf('::')
  if (separator <= 0) return null
  return { configId: value.slice(0, separator), modelId: value.slice(separator + 2) }
}
