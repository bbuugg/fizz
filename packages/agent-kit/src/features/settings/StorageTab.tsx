/**
 * 存储设置：服务端上的项目 / worktree 根目录。
 *
 * 从「通用 → 项目与存储」拆出：路径类设置需要在保存时校验，交互也比普通开关重，
 * 单独一页，避免和通知 / 常亮等日常偏好混在一起。
 */
import { useEffect, useState } from 'react'
import { Folder, FolderOpen, RotateCcw } from 'lucide-react'
import { Button } from '@fizz/ui/button'
import { SettingsGroup, SettingsPage, SettingsRow } from '@fizz/ui/settings-navigation'
import { toast } from 'sonner'
import type { PrefsSnapshot } from '@fizz/workspace/prefs'
import { useDirectoryPicker } from '@fizz/agent-kit/shared/hooks/use-directory-picker'
import { useStateSnapshot } from '@fizz/agent-kit/shared/lib/state-ws'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'

export function StorageTab({ app }: { app: AgentApp }) {
  return (
    <SettingsPage>
      <StorageSettingsGroup app={app} />
    </SettingsPage>
  )
}

export function StorageSettingsGroup({ app }: { app: AgentApp }) {
  const tr = useT()
  return (
    <SettingsGroup title={tr('项目与存储')}>
      <ServerPathSetting
        app={app}
        prefKey="fizz.agent.worktreeRoot"
        defaultKey="defaultWorktreeRoot"
        fallbackDefault="<数据目录>/worktrees"
        title={tr('worktree 根目录')}
        help={tr('新工作树的默认存放位置，不影响已有目录')}
        pickTitle={tr('选择服务端上的 worktree 根目录')}
        savedMessage={tr('worktree 目录已保存')}
      />
      <ServerPathSetting
        app={app}
        prefKey="fizz.agent.projectsRoot"
        defaultKey="defaultProjectsRoot"
        fallbackDefault="<数据目录>/projects"
        title={tr('默认项目根目录')}
        help={tr('新建项目的默认存放位置，不影响已有项目')}
        pickTitle={tr('选择服务端上的项目根目录')}
        savedMessage={tr('默认项目根目录已保存')}
      />
    </SettingsGroup>
  )
}

/** 服务端路径由目录选择器设置，保存时由服务端校验。 */
function ServerPathSetting({
  app,
  prefKey,
  defaultKey,
  fallbackDefault,
  title,
  help,
  pickTitle,
  savedMessage
}: {
  app: AgentApp
  prefKey: 'fizz.agent.worktreeRoot' | 'fizz.agent.projectsRoot'
  defaultKey: 'defaultWorktreeRoot' | 'defaultProjectsRoot'
  fallbackDefault: string
  title: string
  help: string
  pickTitle: string
  savedMessage: string
}) {
  const tr = useT()
  const { api } = app
  const live = useStateSnapshot<PrefsSnapshot>('prefs')?.[prefKey]
  const [saved, setSaved] = useState('')
  const [defaultRoot, setDefaultRoot] = useState('')
  const [saving, setSaving] = useState(false)
  const { pick, node } = useDirectoryPicker(app, tr(pickTitle))
  useEffect(() => {
    let cancelled = false
    void api?.getPrefs().then(result => {
      if (cancelled) return
      setDefaultRoot(result[defaultKey] ?? '')
      setSaved(result.prefs[prefKey] ?? '')
    }).catch(err => { if (!cancelled) toast.error(String(err)) })
    return () => { cancelled = true }
  }, [api, defaultKey, prefKey])
  useEffect(() => { if (live !== undefined) setSaved(live) }, [live])

  const save = async (path: string) => {
    if (!api || saving) return
    setSaving(true)
    try {
      const result = await api.savePrefs({ [prefKey]: path.trim() })
      setSaved(result.prefs[prefKey])
      toast.success(tr(savedMessage))
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }
  return (
    <div>
      <SettingsRow
        icon={<Folder className="size-4" />}
        title={tr(title)}
        description={(
          <span className="block space-y-0.5">
            <span className="block">{tr(help)}</span>
            <span className="block truncate font-mono text-[11px]" title={saved || defaultRoot}>
              {saved || defaultRoot || tr(fallbackDefault)}
            </span>
          </span>
        )}
        trailing={(
          <span className="flex shrink-0 items-center gap-1">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-8"
              aria-label={tr('选择目录')}
              title={tr('选择目录')}
              disabled={!api || saving}
              onClick={async () => {
                const path = await pick()
                if (path) await save(path)
              }}
            >
              <FolderOpen aria-hidden className="size-4" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-8"
              aria-label={tr('恢复默认')}
              title={tr('恢复默认')}
              disabled={!api || saving || !saved}
              onClick={() => void save('')}
            >
              <RotateCcw aria-hidden className="size-4" />
            </Button>
          </span>
        )}
      />
      {node}
    </div>
  )
}
