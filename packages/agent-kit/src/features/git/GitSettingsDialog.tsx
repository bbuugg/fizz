/**
 * Git 设置弹窗：用户身份、默认分支、提交签名、拉取 / 推送策略、换行符转换。
 *
 * 作用域分「当前仓库（local）」与「全局（global）」两档，可分别编辑；保存时只提交与
 * 初始值不同的键。清空某个文本项 / 选回「未设置」= 让该作用域取消这项配置（回落到
 * 全局或系统默认）。读取与保存都走 /api/workspaces/:id/git/config（服务端仅回白名单键）。
 */
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import type { AgentApi } from '@fizz/agent-client/api'
import type { GitConfigKey, GitConfigResult, GitConfigScope } from '@fizz/workspace/git'
import { Button } from '@fizz/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@fizz/ui/dialog'
import { Input } from '@fizz/ui/input'
import { Label } from '@fizz/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@fizz/ui/select'
import { Spinner } from '@fizz/ui/spinner'
import { SpinnerButton } from '@fizz/ui/spinner-button'
import { Segmented } from '@fizz/agent-kit/shared/components/Segmented'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import {
  buildGitConfigUpdates,
  gitConfigDraftFrom,
  hasGitIdentity,
  type GitConfigDrafts
} from './git-config-draft'

type SelectOption = { value: string; label: string }

type FieldDef =
  | {
      key: GitConfigKey
      kind: 'text'
      label: string
      placeholder?: string
      hint?: string
      mono?: boolean
    }
  | {
      key: GitConfigKey
      kind: 'select'
      label: string
      options: readonly SelectOption[]
      hint?: string
    }

type SectionDef = { title: string; fields: readonly FieldDef[] }

const BOOLEAN_OPTIONS: readonly SelectOption[] = [
  { value: 'true', label: '开启（true）' },
  { value: 'false', label: '关闭（false）' }
]

const SECTIONS: readonly SectionDef[] = [
  {
    title: '提交身份',
    fields: [
      { key: 'user.name', kind: 'text', label: '用户名', placeholder: '例如：张三' },
      { key: 'user.email', kind: 'text', label: '邮箱', placeholder: 'you@example.com' }
    ]
  },
  {
    title: '分支与提交',
    fields: [
      {
        key: 'init.defaultBranch',
        kind: 'text',
        label: '默认分支名',
        placeholder: 'main',
        hint: '初始化仓库时使用的初始分支名'
      },
      { key: 'commit.gpgsign', kind: 'select', label: '签名提交', options: BOOLEAN_OPTIONS },
      {
        key: 'user.signingkey',
        kind: 'text',
        label: '签名密钥',
        placeholder: 'GPG 密钥 ID 或 ssh 公钥路径',
        mono: true
      }
    ]
  },
  {
    title: '拉取与推送',
    fields: [
      {
        key: 'pull.rebase',
        kind: 'select',
        label: '拉取方式',
        options: [
          { value: 'false', label: '合并（merge）' },
          { value: 'true', label: '变基（rebase）' }
        ]
      },
      {
        key: 'pull.ff',
        kind: 'select',
        label: '快进策略',
        options: [
          { value: 'true', label: '允许快进' },
          { value: 'false', label: '禁止快进（总是产生合并提交）' },
          { value: 'only', label: '仅允许快进' }
        ]
      },
      {
        key: 'push.default',
        kind: 'select',
        label: '默认推送行为',
        options: [
          { value: 'simple', label: '简单（simple）' },
          { value: 'current', label: '当前分支（current）' },
          { value: 'upstream', label: '上游分支（upstream）' },
          { value: 'nothing', label: '不推送（nothing）' },
          { value: 'matching', label: '匹配同名分支（matching）' }
        ]
      },
      {
        key: 'push.autoSetupRemote',
        kind: 'select',
        label: '首次推送自动设置上游',
        options: BOOLEAN_OPTIONS
      },
      {
        key: 'fetch.prune',
        kind: 'select',
        label: '抓取时清理远端已删除的分支',
        options: BOOLEAN_OPTIONS
      }
    ]
  },
  {
    title: '换行符',
    fields: [
      {
        key: 'core.autocrlf',
        kind: 'select',
        label: '换行符转换',
        options: [
          { value: 'false', label: '不转换' },
          { value: 'true', label: '检出时转 CRLF，提交时转 LF' },
          { value: 'input', label: '仅提交时转 LF' }
        ]
      }
    ]
  }
]

/** Base UI Select 不收空字符串作为选项值，未设置用一个内部哨兵表示 */
const UNSET_OPTION = '__unset__'

function errText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

export function GitSettingsDialog({
  open,
  onOpenChange,
  api,
  workspaceId,
  repo
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  api: AgentApi
  workspaceId: string
  repo?: string
}) {
  const t = useT()
  const apiRef = useRef(api)
  apiRef.current = api
  const [scope, setScope] = useState<GitConfigScope>('local')
  const [snapshot, setSnapshot] = useState<GitConfigResult | null>(null)
  const [drafts, setDrafts] = useState<GitConfigDrafts | null>(null)
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  // 每次打开（或切仓库）重新拉一次配置；api 每次渲染都是新对象，用 ref 取最新实现，不进依赖
  useEffect(() => {
    if (!open) return
    let cancelled = false
    setScope('local')
    setSnapshot(null)
    setDrafts(null)
    setError('')
    setSaving(false)
    setLoading(true)
    void apiRef.current
      .gitConfig(workspaceId, repo)
      .then((result) => {
        if (cancelled) return
        setSnapshot(result)
        setDrafts(gitConfigDraftFrom(result))
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(errText(err))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [open, workspaceId, repo])

  const updates = snapshot && drafts ? buildGitConfigUpdates(snapshot, drafts) : []
  const dirty = updates.length > 0
  const identityMissing =
    !!snapshot &&
    !hasGitIdentity(snapshot.effective) &&
    !(drafts && (hasGitIdentity(drafts.local) || hasGitIdentity(drafts.global)))

  function setValue(key: GitConfigKey, value: string): void {
    setDrafts((old) =>
      old ? { ...old, [scope]: { ...old[scope], [key]: value } } : old
    )
  }

  async function save(): Promise<void> {
    if (!snapshot || !drafts || saving) return
    const pending = buildGitConfigUpdates(snapshot, drafts)
    if (!pending.length) {
      onOpenChange(false)
      return
    }
    setSaving(true)
    setError('')
    try {
      const next = await apiRef.current.saveGitConfig(workspaceId, { updates: pending }, repo)
      setSnapshot(next)
      setDrafts(gitConfigDraftFrom(next))
      toast.success(t('Git 设置已保存'))
      onOpenChange(false)
    } catch (err) {
      setError(errText(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!saving) onOpenChange(next)
      }}
    >
      <DialogContent className="flex max-h-[75vh] flex-col gap-3 overflow-hidden sm:max-w-md">
        <DialogHeader className="shrink-0">
          <DialogTitle>{t('Git 设置')}</DialogTitle>
          <DialogDescription>
            {t('配置当前仓库或全局的 Git 选项。当前仓库的设置会覆盖全局值；留空表示未设置（沿用全局或系统默认）。')}
          </DialogDescription>
        </DialogHeader>

        <Segmented
          className="shrink-0"
          ariaLabel={t('配置范围')}
          fullWidth
          options={[
            { value: 'local', label: t('当前仓库') },
            { value: 'global', label: t('全局') }
          ]}
          value={scope}
          onChange={setScope}
        />

        <div
          data-dialog-scroll=""
          className="min-w-0 flex-1 space-y-4 overflow-y-auto py-1"
        >
          {error && (
            <p
              role="alert"
              className="rounded-md border border-destructive/40 bg-destructive/10 px-2.5 py-2 text-xs text-destructive"
            >
              {error}
            </p>
          )}
          {identityMissing && (
            <p className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-2 text-xs text-amber-600">
              {t('还没有设置提交身份：直接提交会报「Author identity unknown」。填好下面的 user.name 和 user.email 即可。')}
            </p>
          )}

          {loading ? (
            <div className="flex items-center justify-center gap-2 py-6 text-xs text-muted-foreground">
              <Spinner className="size-3.5" />
              {t('读取 Git 配置…')}
            </div>
          ) : snapshot && drafts ? (
            SECTIONS.map((section) => (
              <section key={section.title} className="space-y-3">
                <h3 className="text-xs font-medium text-muted-foreground">
                  {t(section.title)}
                </h3>
                {section.fields.map((field) => {
                  const value = drafts[scope][field.key]
                  const id = `git-config-${scope}-${field.key.replace(/\./g, '-')}`
                  return (
                    <div key={field.key} className="flex flex-col gap-1.5">
                      <Label htmlFor={field.kind === 'text' ? id : undefined}>
                        {t(field.label)}
                        <code className="font-mono text-xs font-normal text-muted-foreground">
                          {field.key}
                        </code>
                      </Label>
                      {field.kind === 'text' ? (
                        <Input
                          id={id}
                          variant="muted"
                          spellCheck={false}
                          autoComplete="off"
                          className={cn(field.mono && 'font-mono text-xs')}
                          placeholder={field.placeholder ? t(field.placeholder) : undefined}
                          value={value}
                          onChange={(e) => setValue(field.key, e.target.value)}
                        />
                      ) : (
                        <Select
                          items={Object.fromEntries([
                            [UNSET_OPTION, t('未设置（继承 / 默认）')],
                            ...field.options.map((option) => [option.value, t(option.label)])
                          ])}
                          value={value === '' ? UNSET_OPTION : value}
                          onValueChange={(next) =>
                            setValue(field.key, next === UNSET_OPTION ? '' : next)
                          }
                        >
                          <SelectTrigger
                            variant="muted"
                            className="w-full"
                            aria-label={t(field.label)}
                          >
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value={UNSET_OPTION}>
                              {t('未设置（继承 / 默认）')}
                            </SelectItem>
                            {field.options.map((option) => (
                              <SelectItem key={option.value} value={option.value}>
                                {t(option.label)}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      )}
                      {field.hint && (
                        <p className="text-xs text-muted-foreground">{t(field.hint)}</p>
                      )}
                      {scope === 'local' &&
                        value === '' &&
                        snapshot.effective[field.key] !== undefined && (
                          <p className="text-xs text-muted-foreground">
                            {t('当前生效：{value}', { value: snapshot.effective[field.key] ?? '' })}
                          </p>
                        )}
                    </div>
                  )
                })}
              </section>
            ))
          ) : null}
        </div>

        <DialogFooter className="shrink-0">
          <Button
            data-dialog-dismiss=""
            type="button"
            size="sm"
            variant="ghost"
            disabled={saving}
            onClick={() => onOpenChange(false)}
          >
            {t('取消')}
          </Button>
          <SpinnerButton
            type="button"
            size="sm"
            loading={saving}
            disabled={!snapshot || loading || !dirty}
            onClick={() => void save()}
          >
            {t('保存')}
          </SpinnerButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
