/**
 * 「重置到某次提交」的确认文案（从 GitHistory 右键菜单与 GitPanel 确认框之间抽出，
 * **纯函数、零 React 依赖**）。
 *
 * 独立成文件的理由与 `rollback-policy.ts` 相同：mixed 与 hard 的后果差得很远
 * （一个只动 HEAD 与暂存区、一个连工作区一起丢），文案写含糊的代价是用户误丢一整天的工作。
 */
import { t } from '@fizz/i18n'

/** 重置的三档语义：与服务端 `reset` 动作的 `mode` 一一对应 */
export type CommitResetMode = 'soft' | 'mixed' | 'hard'

/** 待确认的重置目标（右键菜单挑完档位后交给确认框） */
export interface CommitResetTarget {
  hash: string
  short: string
  subject: string
  mode: CommitResetMode
}

export function resetDialogTitle(target: CommitResetTarget | null): string {
  if (!target) return t('重置当前分支？')
  if (target.mode === 'soft') return t('软重置到 {short}？', { short: target.short })
  return target.mode === 'hard'
    ? t('硬重置到 {short}？', { short: target.short })
    : t('混合重置到 {short}？', { short: target.short })
}

/** 说清「丢的是哪一份、还能不能找回」—— 只说「确定吗」用户不知道会失去什么 */
export function resetDialogDescription(target: CommitResetTarget | null): string {
  if (!target) return ''
  const commit = target.subject
    ? t('提交「{subject}」', { subject: target.subject })
    : t('这次提交')
  if (target.mode === 'soft') {
    return t(
      '当前分支会移动到{commit}（{short}）：它之后的提交从分支上消失（reflog 里还能找回），但暂存区与工作区都不动 —— 这些提交带来的改动会留在暂存区，成为已暂存的改动。',
      { commit, short: target.short }
    )
  }
  if (target.mode === 'hard') {
    return t(
      '当前分支会移动到{commit}（{short}）：它之后的提交从分支上消失，暂存区与工作区文件一起回到那里 —— 还没提交的改动会直接丢失，无法撤销；阻挡目标路径的未跟踪文件或目录也可能被覆盖或删除。已提交的部分需要时可以用 reflog（默认保留约 90 天）找回。',
      { commit, short: target.short }
    )
  }
  return t(
    '当前分支会移动到{commit}（{short}）：它之后的提交从分支上消失（reflog 里还能找回），暂存区清空；工作区文件保持原样，原来的改动都会变成未暂存。',
    { commit, short: target.short }
  )
}

export function resetDialogAction(target: CommitResetTarget | null): string {
  if (target?.mode === 'soft') return t('软重置')
  return target?.mode === 'hard' ? t('硬重置（丢弃改动）') : t('混合重置')
}
