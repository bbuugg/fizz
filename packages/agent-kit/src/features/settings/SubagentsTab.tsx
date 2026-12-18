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
 * 两类卡片都直接显示模型与步数上限：
 * - 内置的模型 / 步数走 `models[id]` / `maxSteps[id]`（覆盖表里不放这两项，避免两处真源）；
 * - 自定义的模型 / 步数写回定义本身（`definitions[].modelConfigId/modelId/maxSteps`）。
 *
 * 内置定义的完整视图由服务端合成（渲染端不能 import `@fizz/agent`），见
 * `apps/server/src/api/subagents/route.ts` 的 `builtinViews`。
 */
import { useState } from 'react'
import { toast } from 'sonner'
import { Check, Pencil, Plus, RotateCcw, Timer, Trash2, Users } from 'lucide-react'
import { Button } from '@fizz/ui/button'
import { ConfirmDeleteDialog } from '@fizz/agent-kit/shared/components/ConfirmDeleteDialog'
import { NumberField } from '@fizz/ui/number-field'
import { SettingsSectionGroup } from '@fizz/ui/settings-navigation'
import {
  DEFAULT_SUBAGENT_IDLE_TIMEOUT_SEC,
  MAX_SUBAGENT_IDLE_TIMEOUT_SEC
} from '@fizz/contracts'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@fizz/ui/select'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import {
  BUILTIN_SUBAGENT_IDS,
  SUBAGENT_MAX_STEPS,
  SUBAGENT_META,
  SUBAGENT_MIN_STEPS,
  type BuiltinSubagentView,
  type SubagentDefinition,
  type SubagentId
} from '@fizz/contracts/types'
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

export function SubagentsTab({ app }: { app: AgentApp }) {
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

  /** 步数越界不夹边界，直接拒绝并说清范围（两个入口共用） */
  const stepsInvalid = (steps: number | null): boolean =>
    steps !== null &&
    (!Number.isInteger(steps) || steps < SUBAGENT_MIN_STEPS || steps > SUBAGENT_MAX_STEPS)

  const stepsRangeError = (): void => {
    toast.error(
      tr('步数需为 {min}–{max} 的整数', { min: SUBAGENT_MIN_STEPS, max: SUBAGENT_MAX_STEPS })
    )
  }

  /** 提交内置子智能体的步数上限（空 = 回到默认值） */
  const saveSubagentMaxSteps = async (
    id: SubagentId,
    name: string,
    steps: number | null
  ): Promise<void> => {
    if (stepsInvalid(steps)) {
      stepsRangeError()
      return
    }
    const ok = await app.setSubagentMaxSteps(id, steps)
    if (!ok) {
      toast.error(tr('保存失败：{error}', { error: useAgentStore.getState().error ?? tr('未知原因') }))
      return
    }
    toast.success(
      steps === null
        ? tr('「{name}」已恢复默认步数', { name })
        : tr('「{name}」步数上限已设为 {n}', { name, n: steps })
    )
  }

  /** 自定义子智能体：改定义里的一个字段并整份保存 */
  const patchCustomDefinition = async (
    def: SubagentDefinition,
    patch: Partial<SubagentDefinition>,
    success: string
  ): Promise<boolean> => {
    const next = subagentDefinitions.map((item) =>
      item.id === def.id ? { ...item, ...patch } : item
    )
    const failure = await saveSubagentDefinitions(next)
    if (failure) {
      toast.error(failure)
      return false
    }
    toast.success(success)
    return true
  }

  /** 自定义子智能体的模型（写回定义；若曾有 per-id 覆盖，一并清掉让它生效） */
  const saveCustomModelFor = async (def: SubagentDefinition, value: string): Promise<void> => {
    const ref = modelRefOf(value)
    const patched: SubagentDefinition = { ...def }
    delete patched.modelConfigId
    delete patched.modelId
    if (ref) {
      patched.modelConfigId = ref.configId
      patched.modelId = ref.modelId
    }
    const ok = await patchCustomDefinition(
      def,
      {
        modelConfigId: patched.modelConfigId,
        modelId: patched.modelId
      },
      value !== 'inherit'
        ? tr('「{name}」已单独指定模型', { name: def.name })
        : tr('「{name}」已改为沿用兜底模型', { name: def.name })
    )
    // `models[id]` 会盖过定义里的模型：用户刚在卡片上改过，就必须让它生效
    if (ok && subagentSettings?.models?.[def.id]) {
      await app.setSubagentModelFor(def.id, null)
    }
  }

  /** 自定义子智能体的步数（写回定义；同样清掉可能盖住它的 per-id 覆盖） */
  const saveCustomSteps = async (
    def: SubagentDefinition,
    steps: number | null
  ): Promise<void> => {
    if (stepsInvalid(steps)) {
      stepsRangeError()
      return
    }
    const ok = await patchCustomDefinition(
      def,
      { maxSteps: steps ?? undefined },
      steps === null
        ? tr('「{name}」已恢复默认步数', { name: def.name })
        : tr('「{name}」步数上限已设为 {n}', { name: def.name, n: steps })
    )
    if (ok && subagentSettings?.maxSteps?.[def.id] !== undefined) {
      await app.setSubagentMaxSteps(def.id, null)
    }
  }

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

  /** 一个子智能体的启停勾选（内置 / 自定义共用） */
  const toggleButton = (id: SubagentId, name: string) => {
    const enabled = (subagentSettings?.enabled ?? []).includes(id)
    return (
      <button
        type="button"
        aria-label={
          enabled
            ? tr('停用子智能体 {name}', { name })
            : tr('启用子智能体 {name}', { name })
        }
        aria-pressed={enabled}
        onClick={async () => {
          const ok = await app.toggleSubagent(id, !enabled)
          // ⚠️ 必须自己看结果：`withRefresh` 失败只往 store 写 error，而
          // `app.error` **只有登录页会渲染**（ConnectGate）。不在这里
          // 兜一次的话，保存失败的表现就是「点了没反应」。
          if (!ok) {
            toast.error(
              tr('保存失败：{error}', {
                error: useAgentStore.getState().error ?? tr('未知原因')
              })
            )
          } else if (enabled) {
            toast.success(tr('已停用「{name}」子智能体', { name }))
          } else {
            // 开启也要吭一声：开了不等于这一轮就会派活，别让用户盯着
            // 一个没变化的界面猜「到底开没开」
            toast.success(tr('已启用「{name}」子智能体', { name }), {
              description: tr('是否派活由主 Agent 自己判断，简单的活它通常自己干')
            })
          }
        }}
        className={cn(
          'mt-0.5 flex size-4 shrink-0 items-center justify-center rounded border',
          enabled
            ? 'border-primary bg-primary text-primary-foreground'
            : 'border-border text-transparent'
        )}
      >
        <Check className="size-3" />
      </button>
    )
  }

  /** 步数输入框（内置 / 自定义共用一套外观与校验文案） */
  const stepsField = (
    id: SubagentId,
    name: string,
    value: number | null,
    defaultSteps: number,
    onChange: (steps: number | null) => void
  ) => (
    <NumberField
      variant="muted"
      value={value}
      min={SUBAGENT_MIN_STEPS}
      max={SUBAGENT_MAX_STEPS}
      clamp={false}
      commitWhileTyping={false}
      placeholder={tr('默认 {n}', { n: defaultSteps })}
      aria-label={tr('「{name}」步数上限', { name })}
      invalidHint={tr('步数需为 {min}–{max} 的整数', {
        min: SUBAGENT_MIN_STEPS,
        max: SUBAGENT_MAX_STEPS
      })}
      onValueChange={onChange}
      // w-24：占位文案「默认 12」加三位数步数要放得下，w-20 下会顶到边上
      className="h-7 w-24 font-mono text-xs"
    />
  )

  /** 模型下拉（内置 / 自定义共用） */
  const modelSelect = (
    value: string,
    name: string,
    onChange: (value: string) => void
  ) => (
    <Select
      value={value}
      items={{ inherit: tr('沿用兜底模型'), ...subagentModelItems }}
      onValueChange={onChange}
    >
      <SelectTrigger
        variant="muted"
        className="h-7 w-52 max-w-full text-xs"
        aria-label={tr('「{name}」模型', { name })}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="inherit">{tr('沿用兜底模型')}</SelectItem>
        {subagentModelChoices.map((choice) => (
          <SelectItem key={choice.value} value={choice.value}>
            {choice.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )

  return (
    <div className="space-y-6">
      <SettingsSectionGroup title={tr('子智能体列表')}>
      <section className="space-y-2">
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5 text-sm font-medium">
            <Users className="size-3.5 shrink-0" />
            {tr('子智能体（subagent）')}
          </div>
          <Button
            variant="outline"
            size="sm"
            className="h-7 shrink-0 gap-1 px-2 text-xs"
            onClick={() => setDialog({ draft: emptySubagentDraft() })}
          >
            <Plus className="size-3.5" />
            {tr('新建')}
          </Button>
        </div>
        <p className="text-xs leading-4 text-muted-foreground">
          {tr('把长任务交给子智能体，省主对话上下文。可以为每个子智能体单独选择可用工具。')}
          {tr('每项可单独设步数上限，留空用默认。')}
        </p>
        <p className="text-xs leading-4 text-muted-foreground">
          {tr('内置子智能体可以编辑并恢复默认，但不能删除；自定义子智能体可新建、编辑、删除。')}
        </p>

        <div className="space-y-2">
          {builtinViews.map((view) => {
            const id = view.id
            const savedSteps = subagentSettings?.maxSteps?.[id]
            const defaultSteps = SUBAGENT_META[id]?.defaultMaxSteps ?? 80
            return (
              <div
                key={id}
                className="flex items-start gap-2 rounded-md border border-border/60 px-3 py-2"
              >
                {toggleButton(id, view.name)}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-sm">{view.name}</span>
                    <code className="text-[0.625rem] text-muted-foreground">agent-{id}</code>
                    <span className="rounded bg-muted px-1.5 py-0.5 text-[0.625rem] text-muted-foreground">
                      {tr('内置')}
                    </span>
                  </div>
                  <div className="line-clamp-2 text-xs leading-4 text-muted-foreground">
                    {view.description}
                  </div>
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
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    <span className="text-[0.625rem] text-muted-foreground">{tr('步数上限')}</span>
                    {stepsField(id, view.name, savedSteps ?? null, defaultSteps, (next) =>
                      void saveSubagentMaxSteps(id, view.name, next)
                    )}
                    <span className="ml-1 text-[0.625rem] text-muted-foreground">
                      {tr('模型')}
                    </span>
                    {modelSelect(modelValueOf(id), view.name, (value) =>
                      void saveSubagentModelFor(id, view.name, value)
                    )}
                    {id === 'image_reader' && imageReaderHasNoVision && (
                      <span className="text-[0.6875rem] leading-4 text-destructive">
                        {tr('这个模型没有开启图片输入，读图会直接失败。')}
                      </span>
                    )}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-0.5">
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
                </div>
              </div>
            )
          })}

          {subagentDefinitions.map((def) => {
            const defaultSteps = def.maxSteps ?? SUBAGENT_META[def.id]?.defaultMaxSteps ?? 80
            return (
              <div
                key={def.id}
                className="flex items-start gap-2 rounded-md border border-border/60 px-3 py-2"
              >
                {toggleButton(def.id, def.name)}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-sm">{def.name}</span>
                    <code className="shrink-0 text-[0.625rem] text-muted-foreground">
                      agent-{def.id}
                    </code>
                  </div>
                  <div className="line-clamp-2 text-xs leading-4 text-muted-foreground">
                    {def.description}
                  </div>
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
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    <span className="text-[0.625rem] text-muted-foreground">{tr('步数上限')}</span>
                    {stepsField(
                      def.id,
                      def.name,
                      subagentSettings?.maxSteps?.[def.id] ?? def.maxSteps ?? null,
                      defaultSteps,
                      (next) => void saveCustomSteps(def, next)
                    )}
                    <span className="ml-1 text-[0.625rem] text-muted-foreground">
                      {tr('模型')}
                    </span>
                    {modelSelect(customModelValueOf(def), def.name, (value) =>
                      void saveCustomModelFor(def, value)
                    )}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-0.5">
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-7"
                    aria-label={tr('编辑 {name}', { name: def.name })}
                    onClick={() => setDialog({ draft: draftOf(def) })}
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
                </div>
              </div>
            )
          })}
        </div>
        <p className="text-xs leading-4 text-muted-foreground">
          {tr('子智能体默认关闭；是否派活由主 Agent 判断。')}
        </p>
      </section>

      </SettingsSectionGroup>

      <SettingsSectionGroup title={tr('默认行为')}>
      <section className="space-y-1.5">
        <div className="text-xs font-medium">{tr('子智能体兜底模型')}</div>
        {/* 固定宽度、不铺满：这是个下拉选项，不是正文；全宽在宽屏设置页里
            会拉成一条几百像素的空框，和下面那行说明的层次也对不上 */}
        <Select
          value={subagentModelValue}
          items={{ inherit: tr('沿用父会话模型'), ...subagentModelItems }}
          onValueChange={(value) => void saveSubagentModel(value)}
        >
          <SelectTrigger variant="muted" className="h-9 w-64 max-w-full text-sm">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="inherit">{tr('沿用父会话模型')}</SelectItem>
            {subagentModelChoices.map((choice) => (
              <SelectItem key={choice.value} value={choice.value}>
                {choice.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-xs leading-4 text-muted-foreground">
          {tr('模型不可用时自动退回父会话模型')}
          {savedSubagentModelUnavailable ? tr(' 原模型已不可用。') : ''}
        </p>
        <p className="text-xs leading-4 text-muted-foreground">{tr('没指定就用这里的兜底模型')}</p>
      </section>

      <section className="space-y-2">
        <div className="flex items-center gap-1.5 text-sm font-medium">
          <Timer className="size-3.5" />
          {tr('子智能体空闲超时')}
        </div>
        <p className="text-xs leading-4 text-muted-foreground">
          {tr('派活后多久没有任何进展就中止整轮；0 = 关闭。默认 {n} 秒。', {
            n: DEFAULT_SUBAGENT_IDLE_TIMEOUT_SEC
          })}
        </p>
        <div className="flex items-center gap-2">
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
            className="w-28 font-mono"
          />
          <span className="text-xs text-muted-foreground">
            {tr('秒')}{app.subagentIdleTimeoutSec === 0 ? tr('（不限制）') : ''}
          </span>
        </div>
      </section>
      </SettingsSectionGroup>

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
    </div>
  )
}

/** 下拉值 `configId::modelId` → 模型引用（`inherit` / 残缺值 = null） */
function modelRefOf(value: string): { configId: string; modelId: string } | null {
  if (value === 'inherit') return null
  const separator = value.indexOf('::')
  if (separator <= 0) return null
  return { configId: value.slice(0, separator), modelId: value.slice(separator + 2) }
}
