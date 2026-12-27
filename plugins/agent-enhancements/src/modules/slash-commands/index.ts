/**
 * 通用斜线命令插件：集中声明宿主输入框里的内置斜线命令（后续新命令都加在这里）。
 *
 * 命令声明写在 `plugin.json` 的 `client.commands`；宿主走通用流程（权限 / 确认 / 草稿会话 /
 * 调插件 RPC / 失败清理），插件只负责具体业务。/compact 返回宿主动作，不发送用户消息。
 * /git-commit 返回提示词让宿主以普通消息发送，由模型看 diff 生成提交信息并提交。
 */
import type { Context } from '@fizz/plugin'
import { isRemoteWorkspace } from '../../workspace'

export const GIT_COMMIT_PROMPT = `Make one commit for the current workspace.

Run \`git status\` and \`git diff\` to inspect all working-tree and staged changes, and \`git log\` to follow the repo's existing commit-message style. Stage only files related to this change; before committing, recheck the staged changes and ensure unrelated files, secrets and build artifacts are excluded. Generate the commit message from the changes and follow the repo's existing style; write the message in English. Do not push. If there is nothing to commit, say so and do not create an empty commit. When done, report the commit hash and message; on failure, include Git's original error.`

export default {
  name: 'slash-commands',
  apply(ctx: Context) {
    ctx.inject(['rpc'], (c) => {
      c.rpc.handle('compact', async () => ({ action: 'compactConversation' }))
      c.rpc.handle('commit', async () => {
        if (isRemoteWorkspace(c)) throw new Error('快捷命令仅支持本地工作区')
        const workspace = c.workspace
        if (!workspace.path || workspace.path === '.') {
          throw new Error('先选一个有磁盘目录的项目（内置「任务」没有目录，提交不了）')
        }
        return { sendText: GIT_COMMIT_PROMPT }
      })
    })
  }
}
