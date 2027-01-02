/**
 * Git 设置弹窗的纯数据逻辑（无 React）：把服务端返回的三层配置变成每个作用域一份草稿，
 * 再把草稿与初始值做差得到要提交的更新。
 *
 * 键表在这里用 `Record<GitConfigKey, true>` 写全：`@fizz/workspace/git` 增删白名单键时类型检查会立刻报错，
 * 又不需要在前端运行时引入整个 `@fizz/workspace/git`（它带 simple-git / Node 依赖，只能 type-only 引）。
 */
import type { GitConfigKey, GitConfigResult, GitConfigScope, GitConfigUpdate } from '@fizz/workspace/git'

const CONFIG_KEYS: Record<GitConfigKey, true> = {
  'user.name': true,
  'user.email': true,
  'init.defaultBranch': true,
  'commit.gpgsign': true,
  'user.signingkey': true,
  'pull.rebase': true,
  'pull.ff': true,
  'push.default': true,
  'push.autoSetupRemote': true,
  'fetch.prune': true,
  'core.autocrlf': true
}

export const GIT_CONFIG_KEY_ORDER = Object.keys(CONFIG_KEYS) as GitConfigKey[]

export type GitConfigDraft = Record<GitConfigKey, string>
export type GitConfigDrafts = Record<GitConfigScope, GitConfigDraft>

function draftFrom(values: Partial<Record<GitConfigKey, string>>): GitConfigDraft {
  const draft = {} as GitConfigDraft
  for (const key of GIT_CONFIG_KEY_ORDER) draft[key] = values[key] ?? ''
  return draft
}

/** 初始草稿：每个作用域一份（空字符串 = 该作用域里未设置） */
export function gitConfigDraftFrom(snapshot: GitConfigResult): GitConfigDrafts {
  return {
    local: draftFrom(snapshot.local),
    global: draftFrom(snapshot.global)
  }
}

/** 草稿与初始值的差；只收真正变化的键，空字符串表示删除该作用域的显式值（value: null） */
export function buildGitConfigUpdates(
  snapshot: GitConfigResult,
  drafts: GitConfigDrafts
): GitConfigUpdate[] {
  const updates: GitConfigUpdate[] = []
  for (const scope of ['local', 'global'] as const) {
    for (const key of GIT_CONFIG_KEY_ORDER) {
      const next = drafts[scope][key].trim()
      const previous = (snapshot[scope][key] ?? '').trim()
      if (next === previous) continue
      updates.push({ scope, key, value: next === '' ? null : next })
    }
  }
  return updates
}

/** 生效配置里是否已有完整的提交身份（user.name + user.email） */
export function hasGitIdentity(values: Partial<Record<GitConfigKey, string>>): boolean {
  return !!values['user.name']?.trim() && !!values['user.email']?.trim()
}
