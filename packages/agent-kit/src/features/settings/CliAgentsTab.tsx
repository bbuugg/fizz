/** 终端 CLI 配置与 ACP 分开；路径浏览、探测和版本测试都在运行 Fizz 的主机进行。 */
import { useId, useState } from 'react'
import { CheckCircle2, CircleDashed, FolderOpen, Pencil, Plus, RefreshCw, RotateCcw, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import type { CliAgentAction, CliAgentConfig, CliAgentView } from '@fizz/workspace/terminal-agent'
import { Button } from '@fizz/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@fizz/ui/dialog'
import { Input } from '@fizz/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@fizz/ui/select'
import { SettingsGroup, SettingsPage } from '@fizz/ui/settings-navigation'
import { Switch } from '@fizz/ui/switch'
import { Textarea } from '@fizz/ui/textarea'
import { CliAgentIcon } from '@fizz/agent-kit/shared/components/AcpAgentIcon'
import { AgentEnvFields } from '@fizz/agent-kit/shared/components/AgentEnvFields'
import { ConfirmDeleteDialog } from '@fizz/agent-kit/shared/components/ConfirmDeleteDialog'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { useDirectoryPicker } from '@fizz/agent-kit/shared/hooks/use-directory-picker'
import { cliEnvChanges, savedEnvRows } from '@fizz/agent-kit/shared/lib/agent-env'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { useStateSnapshot } from '@fizz/agent-kit/shared/lib/state-ws'

const groupActionClass = 'flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-primary-soft hover:text-foreground disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring'

const blank: CliAgentConfig = {
  id: '',
  name: '',
  enabled: true,
  allowDelegation: true,
  command: '',
  args: [],
  launchMode: 'custom',
  promptMode: 'arg',
  completionMode: 'auto'
}

export function CliAgentsTab({ app }: { app: AgentApp }) {
  const t = useT()
  const agents = useStateSnapshot<CliAgentView[]>('cliAgents')
  const [edit, setEdit] = useState<CliAgentView | 'new'>()
  const [remove, setRemove] = useState<CliAgentView>()
  const [busy, setBusy] = useState(false)

  async function update(action: CliAgentAction) {
    if (!app.api) return
    setBusy(true)
    try {
      await app.api.configureCliAgent(action)
      if (action.action === 'refresh') toast.success(t('已重新检测 CLI 智能体'))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  const actions = (
    <span className="flex shrink-0 items-center gap-1">
      <button
        type="button"
        className={groupActionClass}
        aria-label={t('重新检测')}
        title={t('重新检测')}
        disabled={busy || !app.api}
        onClick={() => void update({ action: 'refresh' })}
      >
        <RefreshCw aria-hidden className="size-3.5" />
      </button>
      <button
        type="button"
        className={groupActionClass}
        aria-label={t('添加 CLI 智能体')}
        title={t('添加 CLI 智能体')}
        disabled={!agents || !app.api}
        onClick={() => setEdit('new')}
      >
        <Plus aria-hidden className="size-3.5" />
      </button>
    </span>
  )
  const groups = [
    { builtin: false, title: t('自定义配置'), rows: agents?.filter((a) => !a.builtin) ?? [] },
    { builtin: true, title: t('内置预设'), rows: agents?.filter((a) => a.builtin) ?? [] }
  ].filter(({ builtin, rows }) => rows.length || (!builtin && !agents?.length))

  return (
    <SettingsPage>
      {groups.map(({ builtin, title, rows }, index) => {
        const heading = index === 0 ? (
          <span className="flex items-center justify-between gap-2">
            <span>{title}</span>
            {actions}
          </span>
        ) : title
        return (
          <SettingsGroup key={String(builtin)} title={heading}>
            {!rows.length && (
              <p role="status" className="p-3 text-sm text-muted-foreground">
                {!app.api ? t('尚未连接到服务端') : agents ? t('暂无自定义配置') : t('加载中…')}
              </p>
            )}
            <ul className="divide-y divide-border">
              {rows.map((agent) => (
                <li key={agent.id} className="flex flex-wrap items-center gap-2 p-3">
                  <div className="flex min-w-0 flex-1 basis-44 items-center gap-3">
                    <span aria-hidden className="flex shrink-0">
                      <CliAgentIcon presetId={agent.preset} command={agent.command} className="size-9" />
                    </span>
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="wrap-anywhere text-sm font-medium text-foreground">{agent.name}</span>
                        <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                          {agent.installed ? (
                            <CheckCircle2 className="size-3.5 text-primary" />
                          ) : (
                            <CircleDashed className="size-3.5" />
                          )}
                          {!agent.enabled
                            ? t('已停用')
                            : !agent.installed
                              ? t('未检测到')
                              : agent.launchMode === 'auto'
                                ? t('自动检测')
                                : t('手动指定')}
                          {!agent.allowDelegation && ` · ${t('仅手动')}`}
                        </span>
                      </div>
                      {agent.description && (
                        <p className="wrap-anywhere text-xs text-muted-foreground">{agent.description}</p>
                      )}
                      <code className="block wrap-anywhere text-xs text-muted-foreground">
                        {agent.path ?? agent.command}
                      </code>
                    </div>
                  </div>
                  <div className="ml-auto flex items-center gap-1">
                    <Button
                      variant="ghost"
                      size="sm"
                      className="size-7 p-0 text-muted-foreground"
                      aria-label={`${agent.installed ? t('编辑') : t('指定路径')} ${agent.name}`}
                      title={agent.installed ? t('编辑') : t('指定路径')}
                      onClick={() => setEdit(agent)}
                    >
                      <Pencil aria-hidden className="size-3.5" />
                    </Button>
                    {agent.overridden && (
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={busy}
                        onClick={() => setRemove(agent)}
                        aria-label={`${builtin ? t('恢复默认') : t('删除')} ${agent.name}`}
                      >
                        {builtin ? <RotateCcw /> : <Trash2 />}
                      </Button>
                    )}
                    <Switch
                      checked={agent.enabled}
                      disabled={busy || !app.api}
                      aria-label={`${t('启用')} ${agent.name}`}
                      onCheckedChange={(enabled) => void update({ action: 'toggle', id: agent.id, enabled })}
                    />
                  </div>
                </li>
              ))}
            </ul>
          </SettingsGroup>
        )
      })}
      {edit && (
        <CliEditor
          app={app}
          initial={edit === 'new' ? undefined : edit}
          presets={agents?.filter((a) => a.builtin) ?? []}
          close={() => setEdit(undefined)}
        />
      )}
      <ConfirmDeleteDialog
        open={!!remove}
        title={remove?.builtin ? t('恢复默认') : t('删除 CLI 智能体？')}
        description={t('将移除「{name}」的自定义配置和环境变量。', { name: remove?.name ?? '' })}
        confirmLabel={remove?.builtin ? t('恢复默认') : t('删除')}
        onCancel={() => setRemove(undefined)}
        onConfirm={() => {
          if (remove) void update({ action: 'remove', id: remove.id })
          setRemove(undefined)
        }}
      />
    </SettingsPage>
  )
}

function CliEditor({
  app,
  initial,
  presets,
  close
}: {
  app: AgentApp
  initial?: CliAgentView
  presets: CliAgentView[]
  close(): void
}) {
  const t = useT()
  const uid = useId()
  const [config, setConfig] = useState<CliAgentConfig>(() =>
    initial && !initial.installed && initial.launchMode === 'auto'
      ? { ...initial, launchMode: 'path', command: '' }
      : (initial ?? blank)
  )
  const [args, setArgs] = useState(initial?.args.join('\n') ?? '')
  const [dirs, setDirs] = useState(initial?.searchDirs?.join('\n') ?? '')
  const [files, setFiles] = useState<string[]>([])
  const [env, setEnv] = useState(() => savedEnvRows(initial?.envKeys ?? []))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState('')
  const picker = useDirectoryPicker(app, t('选择 CLI 所在目录，再选择可执行文件。'))
  const [dialogOpen, setDialogOpen] = useState(true)
  const requestClose = (): void => setDialogOpen(false)
  function change(patch: Partial<CliAgentConfig>) {
    setConfig((old) => ({ ...old, ...patch }))
    setResult('')
  }
  async function run(action: 'save' | 'test' | 'files') {
    if (!app.api || busy) return
    setError('')
    setResult('')
    setBusy(true)
    try {
      if (action === 'files') {
        const directory = await picker.pick()
        if (!directory) return
        const { files = [] } = await app.api.configureCliAgent({ action, directory })
        setFiles(files)
        if (!files.length) setError(t('此目录下没有可执行文件'))
        return
      }
      const changes = cliEnvChanges(env, initial?.envKeys ?? [])
      if (!changes) throw new Error(t('请填写不重复的变量名和变量值'))
      const response = await app.api.configureCliAgent({
        action,
        create: !initial,
        env: changes,
        config: {
          ...config,
          args: args.split('\n').filter(Boolean),
          searchDirs: dirs
            .split('\n')
            .map((s) => s.trim())
            .filter(Boolean)
        }
      })
      if (action === 'save') {
        toast.success(t('已保存'))
        requestClose()
      } else setResult([t('版本测试通过'), response.version, response.path].filter(Boolean).join(' · '))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  function choice<T extends string>(
    name: string,
    title: string,
    value: T,
    choices: Array<[T, string]>,
    select: (v: T) => void
  ) {
    const id = `${uid}-${name}`
    return (
      <div className="space-y-1">
        <label htmlFor={id}>{title}</label>
        <Select name={name} value={value} onValueChange={(v) => select(v as T)}>
          <SelectTrigger variant="muted" className="w-full" id={id}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {choices.map(([key, label]) => (
              <SelectItem key={key} value={key}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    )
  }
  const autoPreset = config.launchMode === 'auto' && !!config.preset
  const hook = ['claude', 'codex', 'codebuddy'].includes(config.preset ?? '')
  return (
    <Dialog
      open={dialogOpen}
      onOpenChange={(next) => {
        if (!next && !busy) requestClose()
      }}
      onOpenChangeComplete={(next) => {
        if (!next) close()
      }}
    >
      <DialogContent className="flex max-h-[75vh] flex-col gap-3 overflow-hidden sm:max-w-md">
        <DialogHeader className="shrink-0">
          <DialogTitle>{initial ? t('编辑 CLI 智能体') : t('添加 CLI 智能体')}</DialogTitle>
          <DialogDescription>{t('路径指向 Fizz 服务主机。测试会用当前参数运行 --version。')}</DialogDescription>
        </DialogHeader>
        <form
          id={uid}
          data-dialog-scroll=""
          method="post"
          className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain py-3"
          onSubmit={(e) => {
            e.preventDefault()
            void run('save')
          }}
          onChange={() => {
            setError('')
            setResult('')
          }}
        >
          <fieldset disabled={busy} className="min-w-0 space-y-3">
            <legend className="sr-only">{t('启动配置')}</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label htmlFor={`${uid}-name`}>{t('名称')} *</label>
                <Input
                  variant="muted"
                  id={`${uid}-name`}
                  name="name"
                  required
                  maxLength={120}
                  value={config.name}
                  onChange={(e) => change({ name: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <label htmlFor={`${uid}-id`}>{t('标识符')} *</label>
                <Input
                  variant="muted"
                  id={`${uid}-id`}
                  name="id"
                  required
                  readOnly={!!initial}
                  pattern="[A-Za-z0-9][A-Za-z0-9_\-]{0,63}"
                  placeholder="claude-review"
                  value={config.id}
                  onChange={(e) => change({ id: e.target.value })}
                />
              </div>
            </div>
            <div className="space-y-1">
              <label htmlFor={`${uid}-desc`}>{t('用途（供主智能体选择）')}</label>
              <Input
                variant="muted"
                id={`${uid}-desc`}
                name="description"
                value={config.description ?? ''}
                onChange={(e) => change({ description: e.target.value })}
              />
            </div>
            {!initial?.builtin &&
              choice(
                'preset',
                t('继承预设'),
                config.preset ?? '-',
                [['-', t('无')], ...presets.map((a) => [a.id, a.name] as [string, string])],
                (preset) => {
                  const base = presets.find((a) => a.id === preset)
                  change({
                    preset: base?.id,
                    launchMode: base ? 'auto' : 'custom',
                    command: base?.id ?? '',
                    promptMode: preset === 'opencode' ? 'flag' : 'arg',
                    promptFlag: '--prompt',
                    completionMode: 'auto'
                  })
                }
              )}
            {choice(
              'launch',
              t('启动方式'),
              config.launchMode,
              [
                ['auto', t('自动检测')],
                ['path', t('指定路径')],
                ['custom', t('自定义命令')]
              ],
              (launchMode) => change({ launchMode })
            )}
            {!autoPreset && (
              <div className="space-y-1">
                <label htmlFor={`${uid}-command`}>
                  {config.launchMode === 'path' ? t('可执行文件绝对路径') : t('程序名或绝对路径')} *
                </label>
                <div className="flex gap-1">
                  <Input
                    variant="muted"
                    required
                    spellCheck={false}
                    name="command"
                    id={`${uid}-command`}
                    value={config.command}
                    onChange={(e) => change({ command: e.target.value })}
                  />
                  <Button type="button" variant="outline" onClick={() => void run('files')}>
                    <FolderOpen />
                    {t('浏览')}
                  </Button>
                </div>
                {!!files.length && (
                  <ul className="max-h-36 overflow-y-auto rounded-lg border p-1">
                    {files.map((path) => (
                      <li key={path}>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="w-full justify-start"
                          onClick={() => {
                            change({ launchMode: 'path', command: path })
                            setFiles([])
                          }}
                        >
                          <span className="truncate">{path.split(/[/\\]/).pop()}</span>
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
            {config.launchMode !== 'path' && (
              <div className="space-y-1">
                <label htmlFor={`${uid}-dirs`}>{t('额外搜索目录（每行一个绝对路径）')}</label>
                <Textarea
                  variant="muted"
                  name="dirs"
                  id={`${uid}-dirs`}
                  value={dirs}
                  onChange={(e) => setDirs(e.target.value)}
                  style={{ fieldSizing: 'fixed' }}
                  className="h-32 min-h-24 w-full resize-y overflow-y-auto text-sm"
                />
              </div>
            )}
            <div className="space-y-1">
              <label htmlFor={`${uid}-args`}>{t('启动参数（每行一个，无需引号）')}</label>
              <Textarea
                variant="muted"
                name="args"
                id={`${uid}-args`}
                spellCheck={false}
                value={args}
                onChange={(e) => setArgs(e.target.value)}
                style={{ fieldSizing: 'fixed' }}
                className="h-32 min-h-24 w-full resize-y overflow-y-auto text-sm"
              />
            </div>
            {choice(
              'prompt',
              t('初始任务传递方式'),
              config.promptMode,
              [
                ['arg', t('位置参数')],
                ['flag', t('指定参数')],
                ['template', t('参数模板 {prompt}')],
                ['terminal-input', t('启动后输入')],
                ['none', t('不传任务（仅手动）')]
              ],
              (promptMode) => change({ promptMode })
            )}
            {config.promptMode === 'flag' && (
              <div className="space-y-1">
                <label htmlFor={`${uid}-flag`}>{t('任务参数名')} *</label>
                <Input
                  variant="muted"
                  name="flag"
                  id={`${uid}-flag`}
                  required
                  placeholder="--prompt"
                  value={config.promptFlag ?? ''}
                  onChange={(e) => change({ promptFlag: e.target.value })}
                />
              </div>
            )}
            {config.promptMode === 'terminal-input' && (
              <div className="space-y-1">
                <label htmlFor={`${uid}-delay`}>{t('启动后等待（毫秒）')}</label>
                <Input
                  variant="muted"
                  name="delay"
                  type="number"
                  min={0}
                  max={60000}
                  id={`${uid}-delay`}
                  placeholder="1200"
                  value={config.inputDelayMs ?? ''}
                  onChange={(e) => change({ inputDelayMs: e.target.value ? Number(e.target.value) : undefined })}
                />
              </div>
            )}
            {choice<CliAgentConfig['completionMode']>(
              'completion',
              t('完成检测'),
              config.completionMode,
              [
                ['auto', t('自动判断')],
                ...(hook ? [['hook', t('内置 Hook')] as ['hook', string]] : []),
                ['osc', 'OSC 7501'],
                ['idle', t('输出空闲')],
                ['exit', t('进程退出')]
              ],
              (completionMode) => change({ completionMode })
            )}
            {['auto', 'idle'].includes(config.completionMode) && (
              <div className="space-y-1">
                <label htmlFor={`${uid}-idle`}>{t('空闲宽限时间（毫秒）')}</label>
                <Input
                  variant="muted"
                  type="number"
                  name="idle"
                  min={1000}
                  max={600000}
                  id={`${uid}-idle`}
                  placeholder={hook && config.completionMode === 'auto' ? '30000' : '10000'}
                  value={config.idleTimeoutMs ?? ''}
                  onChange={(e) => change({ idleTimeoutMs: e.target.value ? Number(e.target.value) : undefined })}
                />
              </div>
            )}
            <div className="flex items-center justify-between gap-2">
              <label htmlFor={`${uid}-delegate`}>{t('允许主智能体委派')}</label>
              <Switch
                id={`${uid}-delegate`}
                name="delegate"
                disabled={config.promptMode === 'none'}
                checked={config.allowDelegation && config.promptMode !== 'none'}
                onCheckedChange={(allowDelegation) => change({ allowDelegation })}
              />
            </div>
            <AgentEnvFields rows={env} onChange={setEnv} hint={t('变量值加密保存。已有变量留空保留原值。')} />
          </fieldset>
        </form>
        {error && (
          <p role="alert" className="max-h-16 shrink-0 overflow-y-auto wrap-anywhere text-xs text-destructive">
            {error}
          </p>
        )}
        <p role="status" className="max-h-16 shrink-0 overflow-y-auto wrap-anywhere text-xs text-muted-foreground empty:hidden">
          {result}
        </p>
        <DialogFooter className="shrink-0">
          <Button
            type="button"
            form={uid}
            size="sm"
            variant="outline"
            disabled={busy || !app.api}
            onClick={(e) => {
              if (e.currentTarget.form?.reportValidity()) void run('test')
            }}
          >
            {t('测试版本')}
          </Button>
          <Button data-dialog-dismiss="" type="button" size="sm" variant="ghost" disabled={busy} onClick={requestClose}>
            {t('取消')}
          </Button>
          <Button type="submit" form={uid} size="sm" disabled={busy || !app.api}>
            {t('保存')}
          </Button>
        </DialogFooter>
        {picker.node}
      </DialogContent>
    </Dialog>
  )
}
