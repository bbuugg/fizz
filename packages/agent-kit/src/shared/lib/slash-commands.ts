/**
 * 斜线命令（slash commands）：输入框里以 `/` 开头触发的命令系统。
 *
 * 形态对齐 Claude Code 的输入体验：`/` 浮出命令列表（渲染在输入框上方，见
 * Composer 的 SlashCommandPalette），↑↓ 选择、Tab 补全、Enter 执行；认不出的
 * `/xxx` 按**普通文本**发送（用户明确要求 —— 拦下正文比发错一句话更糟）。
 *
 * 注册表就是一个普通数组：内置命令在 `builtinSlashCommands`（`/goal`、`/git-commit`），
 * 调用方（ChatPanel）把它（或它的扩展）传给 Composer。**插话（steer）已不在这里** ——
 * 它改由发送钮上的「队列消息 / 插话」选择器承担（见 composer.tsx 的 `sendChooser`），
 * 不再占一个斜线命令。整套解析 / 分发 / 浮层 / 补全保留：往数组里加命令即生效。
 */
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { t } from '@fizz/i18n'
import type { ConfirmFn } from '@fizz/agent-kit/shared/components/ConfirmProvider'
import { runGoalCommand } from '@fizz/agent-kit/features/chat/goal-command'

/** 命令执行时拿到的上下文：app 门面 + 会话是否在跑（可用性与行为都看它） */
export interface SlashCommandContext {
  app: AgentApp
  /** 活跃会话是否有正在跑的 run（命令的可用性与行为都可能看它） */
  running: boolean
  confirm?: ConfirmFn
  panelKey?: string
  /** 浮层选中命令时仍走提交守卫，且保留原始（可能只输入了前缀的）草稿。 */
  execute?: (command: SlashCommand, args: string) => void
}

export interface SlashCommand {
  /** 命令名（不含斜线）：小写字母开头的 `[a-z0-9-]`，见 parseSlashInput 的正则 */
  name: string
  /** 展示名（命令列表里的中文名） */
  displayName: string
  /** 一句话说明（命令列表与悬浮提示共用） */
  description: string
  /** 参数提示（有参数的命令给，如「要插给 agent 的话」） */
  argsHint?: string
  /**
   * 这条命令**不收参数**（如 `/git-commit`：落点固定，多打的字没有意义）。
   *
   * 为什么需要显式声明：分发的默认判据是「没给参数就 reject 并提示 argsHint」——
   * 那对**有**参数的命令是对的（用户意图明确是在敲命令却漏了参数，提示比照发出去好）。
   * 但对无参命令它会让命令**永远执行不了**：`/git-commit` 必然落到 reject 分支。
   * 「有没有 argsHint」不能拿来当这个判据 —— 有参命令也可能不写 argsHint。
   */
  noArgs?: boolean
  /**
   * 可用性（返回 false 的命令不进列表）：命令存在 ≠ 此刻能用，比如只对某种会话
   * 后端有意义的命令（依赖服务端注入的那种，外部 agent 的协议给不了）。
   */
  available?: (ctx: SlashCommandContext) => boolean
  /** 执行：args 是去掉 `/{name}` 之后的剩余文本（已 trim） */
  run: (ctx: SlashCommandContext, args: string) => void | boolean | Promise<boolean>
}

/** 解析 `/name args…`；不是命令形状（不以 / 开头 / 名字非法）返回 null */
export function parseSlashInput(text: string): { command: string; args: string } | null {
  const match = /^\/([a-z][a-z0-9-]*)(?:\s+([\s\S]+))?$/.exec(text.trim())
  if (!match) return null
  return { command: match[1], args: (match[2] ?? '').trim() }
}

/**
 * `resolveSlashDispatch` 的裁决结果（**纯数据**：执行与提示都由调用方做）。
 */
export type SlashDispatch =
  /** 认成命令，执行它 */
  | { kind: 'run'; command: SlashCommand; args: string }
  /** 认成命令但办不了：提示用户、**不要发出去** */
  | { kind: 'reject'; message: string }
  /** 不是命令语境：按**普通文本**发送 */
  | { kind: 'text' }

/**
 * 这条输入该不该当命令执行。**纯函数**（不碰 app、不发消息），所以能单测。
 *
 * ## `/` 开头 ≠ 命令：认不出的全部按普通文本发送
 *
 * 这个方向上用户报过两次：
 *
 * 1. 发以 `/` 开头的正文（路径 `/usr/local/bin`、正则、带 `/` 的说明），被整条吞掉
 *    回「未知命令」。根子是早先的判据写成「**以 `/` 开头就是命令**」；后来收成
 *    「`/名字` 形状成立」（名字 = `[a-z][a-z0-9-]*`），路径、正则写法、连续斜杠
 *    这些**天然不可能**匹配，直接走 text。
 *
 * 2. 形状对但名字不在表里（`/stre` 敲错、或用户根本没想敲命令的单词 `/done`），
 *    最初也拦下提示「未知命令」——但「发不出去」比「agent 收到一句带斜杠的话」
 *    更糟（用户明确要求改成照发）：命令表会不断扩充，拦下的那一刻用户只看到
 *    一句报错、写的正文没了。所以**名字认不出的一律按正文发送**。
 *
 * 仍然拦下的只剩两种「命令是真的」情况：缺参数（提示 argsHint）、命令存在但
 * 当前会话不可用 ——这两种用户意图明确就是在敲命令，把命令原文发给 agent 才是害他。
 */
export function resolveSlashDispatch(text: string, commands: SlashCommand[]): SlashDispatch {
  const parsed = parseSlashInput(text)
  if (!parsed) return { kind: 'text' }
  const command = commands.find((c) => c.name === parsed.command)
  // 名字不在表里 = 不是命令（哪怕形状像）：按普通文本发送，别拦（见上方文档第 2 条）
  if (!command) return { kind: 'text' }
  // ⚠️ 这里**刻意不看** `command.available`：它要 ctx，纯函数拿不到。
  // 可用性归 resolveSlashDispatchFor 的 isAvailable 管；本函数只回答「形状 / 名字 /
  // 参数」三件事。想在无 ctx 的场景（单测、纯静态分析）判可用性，调用方自己
  // 先 filter 好再传进来即可。
  if (!parsed.args) {
    // 无参命令（`/git-commit`）直接进 run：它的落点是固定的，走 reject
    // 就永远执行不了。
    // ⚠️ 这条**不能**反过来放宽成「有 argsHint 就拦、没就放行」—— 命令名认不出时
    // 上一步已经归 text 了，能走到这里的都是表里的命令，缺参数对它们就是漏了。
    if (command.noArgs) return { kind: 'run', command, args: '' }
    return { kind: 'reject', message: `/${command.name} ${command.argsHint ?? '需要参数'}` }
  }
  return { kind: 'run', command, args: parsed.args }
}

/**
 * `resolveSlashDispatch` 的**带上下文**版本：`isAvailable` 由调用方按 ctx 现算
 * （`available` 的签名要 ctx，纯函数拿不到）。
 *
 * ChatPanel 走这个：它那边 `slashContext` 是现成的。
 */
export function resolveSlashDispatchFor(
  text: string,
  commands: SlashCommand[],
  isAvailable: (c: SlashCommand) => boolean
): SlashDispatch {
  const outcome = resolveSlashDispatch(text, commands)
  // 「run」还要再过一道可用性：命令存在 ≠ 此刻能用（steer 在 ACP 会话上就用不了）
  if (outcome.kind !== 'run') return outcome
  if (!isAvailable(outcome.command)) {
    return { kind: 'reject', message: `/${outcome.command.name} 在当前会话不可用` }
  }
  return outcome
}

/** 按输入前缀过滤命令（`/st` → steer）；`token` 含开头斜线或不含都行 */
export function filterCommands(commands: SlashCommand[], token: string): SlashCommand[] {
  const prefix = token.replace(/^\//, '').toLowerCase()
  return commands.filter((c) => c.name.startsWith(prefix))
}

/**
 * 内置斜线命令。
 *
 * 注册表就是下面这个数组：加进来浮层、补全、`resolveSlashDispatch*` 立刻认它。
 *
 * `/git-commit`：把当前改动提交一次。提交信息由模型看 diff、照着仓库既有风格
 * 生成（见 `GIT_COMMIT_PROMPT`）—— 不接受用户手写的信息，免得两套入口。
 *
 * `/init`（生成 AGENTS.md）已移除：它是一段一次性提示词，产品里没有对应的长期入口，
 * 而 AGENTS.md 的读取与注入现在全归内置插件「上下文注入」（`plugins/context-injection`）。
 *
 * `/goal` 仅是内置薄入口；长任务策略与预算设置留在 Goal 插件。
 */
export function builtinSlashCommands(ctx: SlashCommandContext): SlashCommand[] {
  /**
   * 「这个工作区能不能动」：**只有一条判据 —— `activeWorkspace.path` 要在**。
   *
   * 内置「任务」是**虚拟工作区**（path 为空，它没有磁盘目录）；聊天页本身已经
   * `disabled: !activeWorkspace`，所以「连没连线」不必在这里再判一遍（真没连上的话
   * 这条路会走到 store 的 `getApi()` 返回 null，得到一句「未连接」—— 那是对的提示）。
   *
   * 顺带记一条同源的教训（文件面板 `canReveal/canDownload` 踩过）：**只看「有没有这个
   * 方法」会漏判平台**。这里反过来 —— 只看 `path` 就够，git 与落点都由服务端按工作区
   * 登记的路径算，前端无从也无需预判。
   */
  const needsWorkspace = (c: SlashCommandContext): boolean => !!c.app.activeWorkspace?.path

  return [
    {
      name: 'goal',
      displayName: t('目标长任务'),
      description: t('持续执行目标，自动保存进度并在预算内续跑'),
      argsHint: t('要完成的目标'),
      available: c => !c.running && c.app.chatTarget?.backend === 'builtin' && !c.app.activeWorkspace?.remote && !c.app.activeWorkspace?.container,
      run: runGoalCommand,
    },
    {
      // 提交信息一律由模型按改动生成：接受用户手写会多一套解析与「照抄还是润色」的
      // 争议，而这条命令要的只是「看一眼改动，写清楚，提交」。
      name: 'git-commit',
      displayName: t('提交改动'),
      description: t('让模型看当前改动、生成提交信息并提交'),
      noArgs: true,
      available: needsWorkspace,
      run: (c) => {
        void runGitCommit(c)
      }
    }
  ]
}

/**
 * `/git-commit` 的提示词。
 *
 * 提交信息由模型根据改动生成 —— 不给用户手写入口，所以这里要把「怎么写」说清楚：
 * 先看 status / diff，再参考 `git log` 的既有风格；一句话说清做了什么、为什么。
 *
 * 边界同样写死：只提交这次改动相关的文件（无关文件 / 密钥 / 构建产物不碰）、
 * **不 push**（提交与推送是两个决定）、失败要贴 git 的原话而不是一句「提交失败」。
 *
 * 提示词固定为英文；仓库既有风格只决定格式（如 Conventional Commits），不决定语言。
 */
const GIT_COMMIT_PROMPT = `Make one commit for the current workspace.

Run \`git status\` and \`git diff\` to inspect all working-tree and staged changes, and \`git log\` to follow the repo's existing commit-message style. Stage only files related to this change; before committing, recheck the staged changes and ensure unrelated files, secrets and build artifacts are excluded. Generate the commit message from the changes and follow the repo's existing style; write the message in English. Do not push. If there is nothing to commit, say so and do not create an empty commit. When done, report the commit hash and message; on failure, include Git's original error.`

/**
 * `/git-commit` 的执行：发一条提示词，让模型自己在工作区里提交。
 *
 * 不在前端直接调 `gitAction('commit')` 的原因：提交前要先弄清「哪些文件该进这次提交」
 * 并生成提交信息，那正是模型看 diff 的活；前端只负责把边界（不 push / 不碰无关文件）
 * 用提示词钉死。
 */
async function runGitCommit(c: SlashCommandContext): Promise<void> {
  if (!c.app.activeWorkspace?.path) {
    c.app.setError(t('先选一个有磁盘目录的项目（内置「任务」没有目录，提交不了）'))
    return
  }
  const ok = await c.app.send(GIT_COMMIT_PROMPT)
  if (!ok) c.app.setError(t('没能发出 /git-commit：这一下被拦住了（没有可用会话），稍后再试'))
}
