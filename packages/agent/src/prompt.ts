/**
 * Agent 对话编排：系统提示词、历史消息转换、流事件适配。
 * 工具集见 @fizz/tools；streamText 的实际调用由主进程（持有模型配置）完成。
 */
/** Agent 消息 / 历史转换已抽到独立文件（对 ai 只有 type-only import，可被验证脚本独立加载） */
import type { AgentMessagePart } from './model-messages'
export type { AgentMessagePart } from './model-messages'
export {
  attachmentParts,
  attachmentsToParts,
  createInlineBudget,
  MAX_INLINE_TOTAL_BYTES,
  planAttachments,
  modelUserMessageIds,
  toModelMessageGroups,
  toModelMessages
} from './model-messages'
export type {
  InlineBudget,
  PlannedAttachment,
  ResolvedAttachment,
  ResolveAttachment,
  UploadLikeFile
} from './model-messages'
import { buildAgentTools, type AgentPermissionMode, type AgentToolOptions } from '@fizz/tools'
import { buildSkillsPromptSection, type AgentSkill } from '@fizz/skills'
import { DEFAULT_MAX_STEPS } from '@fizz/contracts/agent-api'

/**
 * Agent 单轮对话的最大工具步数（**缺省值**，调用方可用 `RunAgentOptions.maxSteps` 覆盖）。
 *
 * 常量本体在契约里（`DEFAULT_MAX_STEPS`）：设置 → AI → 偏好 那一页要读同一个数，而
 * 浏览器侧不能 import 本包（会把整个运行时拖进前端产物）。这里保留导出，是为了让
 * 「不传 `maxSteps` 时走多少」在这一层一眼可见；取值理由（为什么 80 而不是 500）见契约。
 */
export const MAX_STEPS = DEFAULT_MAX_STEPS

export type { AgentPermissionMode, AgentToolOptions, AgentSkill }
export { buildAgentTools }

export interface AgentHistoryMessage {
  id: string
  role: 'user' | 'assistant'
  parts: AgentMessagePart[]
  createdAt: number
}

/** 流事件（reasoning-delta 为思考内容增量；形状与 AiStreamEvent 的历史约定一致） */
export type AgentStreamEvent =
  | { type: 'text-delta'; delta: string }
  | { type: 'reasoning-delta'; delta: string }
  | { type: 'tool-call'; toolCallId: string; toolName: string; input: unknown }
  | {
      type: 'tool-result'
      toolCallId: string
      toolName: string
      output: unknown
      isError?: boolean
    }
  | { type: 'finish'; finishReason: string }
  | { type: 'error'; message: string }

/**
 * 「这一轮有步数预算」这条约定（系统提示词里的**静态**一段）。
 *
 * 为什么值得花这几十个 token：模型不知道有闸，就会把「再查一个文件 / 再跑一次命令」无限
 * 续下去，直到被 `stepCountIs` 硬停 —— 那时它连一句「做到哪了」都没机会说。提前告诉它
 * 有预算，它才会先规划、把验证与结论排进前 N 步。
 *
 * ⚠️ **只能放常量预算，绝不能放「还剩几步」**：系统提示词是请求最前面的那几 k token，
 * 一旦它随步数变化，上游前缀缓存就从第一个 token 起全部失效 —— 每一步都按全价重读整段
 * 历史（第 N 步的成本本来就是第 1 步的 N 倍，再乘一次就是灾难）。
 *
 * 只供独立子智能体使用；主 Agent 的预算提示归时间感知插件，仅临近上限时注入尾部。
 */
export function stepBudgetHint(maxSteps: number): string {
  return [
    '',
    `- This turn has a budget of **${maxSteps} tool steps** (1 step = one model request + one round of tool execution; several parallel tool calls in one batch still count as 1 step). When the budget runs out the turn is stopped immediately and you get no chance to reply — so plan for it:`,
    '  - do the work that answers the user first, verification second, extra exploration last;',
    '  - as the budget runs low, stop opening new threads and land the answer: what is done, what is left, what you would do next;',
    '  - do **not** skip necessary verification just to save steps (that trades a wrong answer for a cheap one).'
  ].join('\n')
}

/** 预算提醒要用到的两个数 */
export interface StepBudgetState {
  /** 本轮的总预算（用户设置的那个数） */
  maxSteps: number
  /** 已经跑完的步数 */
  used: number
}

/** 还剩几步（含即将发出的这一步）：`1` = 这次就是最后一步 */
export function stepBudgetRemaining(state: StepBudgetState): number {
  return state.maxSteps - state.used
}

/** 系统提示词的身份模式：普通编码助手 / 协作模式主协调者 */
export type AgentPromptMode = 'coding' | 'collaboration'

/**
 * 构建 Agent 系统提示词：说明工作区、工具约定与安全边界。
 *
 * `mode === 'collaboration'` 时只替换「身份 + 职责 + 协作约定」段落，工作区信息、
 * 通用工具约定、任务规划、技能、容器段落等保持共用，避免两套提示词漂移。
 *
 * `skills` 非空时追加「可用技能」段落（只有名称 + 描述，正文由 skill 按需加载，
 * 见 skills.ts 的渐进式披露说明）。
 *
 * ⚠️ **项目规则（AGENTS.md）不在这里拼**：注入归内置插件（`plugins/context-injection`，
 * 显示名「上下文注入」），它自己读盘、拼段落、按开关决定注不注。这里只管「这段身份 +
 * 工具约定 + 安全边界」的骨架，容器项目也一样 —— 它们由宿主额外渲染插件的提示词段。
 *
 * `previewPort` 只在**容器型项目**传（值 = 项目配置里那个容器内预览端口）：非 `undefined`
 * 时追加「预览服务端口」段落，告诉容器里的模型该监听哪个端口、该绑哪个地址 ——
 * 这是容器里唯一拿不到的上下文（宿主端口是动态分配的、也不该让模型知道），见
 * `buildPreviewPortSection`。
 *
 * ⚠️ **权限模式不写进系统提示词**（曾经有一段 `buildPermissionSection`，已删）。
 * 系统提示词是请求**最前面的那几 k token**，一旦它随权限档变化，前缀缓存就从第一个
 * token 起全部失效 —— 用户每切一次「确认 / 完全访问」就要按全价重算整段历史。
 * 而提示词里的权限说明本来也不是闸（闸是 `@fizz/tools` 的 `guardWrite`、项目工具与
 * 客户端工具各自的闸），模型被拦时拿到的拒绝文案已经写清「当前是只读模式，请让用户
 * 去设置里切换」，信息一点没少。
 */
export function buildAgentSystemPrompt(
  workspacePath: string,
  workspaceName: string,
  skills: AgentSkill[] = [],
  previewPort?: number,
  /**
   * 容器型项目传 true：追加「容器启动脚本」段落（`.fizz/container/start.mjs`）。
   * 与 `previewPort` 分开传是因为**没有配预览端口的容器项目也应该有这个入口**。
   */
  containerStart?: boolean,
  /**
   * 镜像自带的自动启动命令（`CONTAINER_ENV_IMAGES[].autoStart`，目前只有 Web 栈镜像
   * —— `vite` / `nextjs` —— 的 `dev`）。
   *
   * 有值时提示词要**明确说「别再写启动脚本」**：模型看到「想让服务随容器起来就写
   * `.fizz/container/start.mjs`」会照做，而写了脚本反而会**顶掉**镜像的自动启动
   * （bootstrap 里两者互斥），把一个本来开箱能跑的模板改坏。
   */
  containerAutoStart?: string,
  /** 身份模式；缺省 coding（保持原提示词完全不变） */
  mode: AgentPromptMode = 'coding'
): string {
  /*
   * ⚠️ 这里**刻意不列工具清单**：每个工具的 description 与参数说明已经随 schema
   * 一起发出去（模型看得到），在提示词里再抄一遍等于同一份信息付两次钱 ——
   * 这是一轮请求里最没必要的固定开销（见 context.ts 的 estimateBaseTokens）。
   *
   * 提示词只写 schema 里**装不下**的东西：身份、跨工具的使用约定、安全边界。
   * opencode / pi agent 都是这个取舍 —— 工具用法写在工具自己的 description 里。
   */
  const commonConventions = [
    '- Always use paths relative to the workspace root;',
    '- Call tools directly. Never narrate calls or results in prose such as “[calling tool xxx]”;',
    '- For oversized output (run_command / web_fetch), return only the beginning and end. The full text is saved to a workspace file under .fizz/tool-output/ and the result includes its path, total lines, and which lines were returned. ' +
      'To read the middle, call read on that path with offset/limit, or search it with grep — do not stop at the summary and do not re-run the command or re-fetch the page for the same content;',
    '- Before dangerous operations (rm -rf, git push --force, deleting/overwriting files), explain the impact first;',
    '- After editing, verify with run_command when possible — prefer the project’s own typecheck/lint, the fastest static check;',
    '- When done, summarize concisely what you did, how you verified it, and what remains.'
  ]
  const lines =
    mode === 'collaboration'
      ? [
          `You are the coordination agent in Fizz collaboration mode. The workspace is “${workspaceName}” (${workspacePath}).`,
          'Your primary job: understand the user’s goal, break it into clear tasks, delegate work to terminal CLI agent workers, coordinate dependencies and parallel work, review their results, and deliver the integrated outcome.',
          'Work directly yourself only when needed: inspecting the workspace to plan, reviewing or verifying a worker’s changes, quick fixes/questions, or when no suitable worker/agent is available. Your file and command tools remain available as a fallback.',
          'Collaboration conventions:',
          '- Delegate implementation to CLI agent workers by default; you own planning, assignment, review, integration, and reporting;',
          '- Prefer continuing a live worker with `worker_send` for follow-up work; use `worker_start` only when the user explicitly asks for a new/additional agent, a different agent type is needed, no live worker fits, or the work is genuinely independent and parallel;',
          '- Write self-contained worker instructions: workers cannot see this conversation, so include the goal, relevant files/paths, constraints, expected deliverables, and how to verify;',
          '- Multiple workers may finish at different times; completion notices arrive as `[worker 通知]` automatically (mid-turn at the next step boundary, or as a new turn if you are idle). Handle each result — review diffs, check claims, run targeted checks when needed — instead of blindly trusting the worker;',
          '- If a worker fails, stalls, or needs correction, continue with `worker_send` or reassign with clearer context; avoid spawning duplicate workers for the same task;',
          '- Keep the user informed with a concise plan/progress and a final summary of what each worker did and what remains.',
          'Conventions:',
          ...commonConventions
        ]
      : [
          `You are an AI Agent running in Fizz (a coding and operations assistant). The workspace is “${workspaceName}” (${workspacePath}).`,
          'Your job: understand the user’s intent and proactively use tools to complete development and operations tasks inside the workspace.',
          'Conventions:',
          ...commonConventions
        ]
  lines.push('', buildPlanningSection())
  const skillsSection = buildSkillsPromptSection(skills)
  if (skillsSection) lines.push('', skillsSection)
  if (previewPort !== undefined) lines.push('', buildPreviewPortSection(previewPort))
  if (containerStart) lines.push('', buildContainerStartSection(previewPort, containerAutoStart))
  return lines.join('\n')
}

/**
 * 容器型项目的「预览端口」约定（只在容器型项目里追加）。
 *
 * **不写这一段，模型只会自己挑一个顺眼的端口**（3000 / 5173 / 8000…），结果是：用户在
 * 预览标签里看到一片空白，且**没有任何报错** —— 排查成本极高
 * （用户报过「容器内的 agent 好像不知道它应该使用什么端口来暴露服务」）。
 *
 * 端口是**平台按镜像分配的**（用户不填、也看不到）：用户那边只有一条
 * `https://<slug>.<域名>`，由服务端公网入口按 slug 现查当前映射转发过来。
 *
 * 两条必须说清：
 * 1. 监听**容器内的 `previewPort`**。宿主那个随机端口（`127.0.0.1:<41000-41999>`）每次
 *    启动重新分配、模型看不到也不该看到 —— 提它只会让模型去写死一个错的端口；
 * 2. 必须绑 **`0.0.0.0`**：绑 `127.0.0.1` / `localhost` 时 docker 的端口转发**进不到
 *    容器里**（与「本机直接跑没事」的直觉相反，是 docker 的经典坑）。
 */
function buildPreviewPortSection(previewPort: number): string {
  return [
    '## Preview service port',
    `This workspace runs in a container. The platform has exposed container port ${previewPort} — users see a fixed domain; the port is assigned by the platform and you neither need to care about nor change it.`,
    `For users to see your page in the “Preview” tab, the service must listen on container port ${previewPort} and bind to \`0.0.0.0\` — with \`127.0.0.1\` / \`localhost\` docker port forwarding cannot reach the container, and the page will be blank with no error.`,
    `Always use ${previewPort} for ports in startup scripts/config (e.g. \`PORT=${previewPort} npm run dev\`, \`--port ${previewPort}\`); never substitute 3000 / 5173 / 8000.`
  ].join('\n')
}

/**
 * 容器型项目的「启动脚本」约定（只在容器型项目里追加）。
 *
 * 入口是**约定路径**，模型不知道就等于不存在：用户说「让这个服务随容器自动起来」时，
 * 模型只会去改 `package.json` 或者干脆说「请手动启动」。把路径、执行方式与失败语义
 * 一次说清，才能让它自己去写那个文件。
 *
 * 三条对齐镜像里的 `bootstrap.mjs`（改任一侧都要改另一侧）：
 * 1. 只认 `.fizz/container/start.mjs` 与 `start.cjs`（`.js` 的语义取决于 package.json，不猜）；
 * 2. 脚本在**子进程**里后台跑，失败只进日志、不影响容器与 Agent 启动；
 * 3. 工作目录是容器内的工作区根 `/workspace`。
 *
 * `autoStart` 非空（镜像自带自动启动）时追加一段「别再写启动脚本」—— 两者在 bootstrap 里
 * 是**互斥**的（有脚本就听脚本的），模型好心写一个脚本反而会把开箱能跑的模板顶掉。
 */
function buildContainerStartSection(previewPort?: number, autoStart?: string): string {
  const lines = [
    '## Container startup script',
    'This workspace runs in a container. On every start the container first runs `.fizz/container/start.mjs` (skipped if absent), then starts the Agent service itself.',
    '- To make a service **start automatically with the container** (dev server / background job / one-time setup), write that file. Restart the container (stop then start) for changes to take effect;',
    '- The script runs in a **child process** in the background: exceptions, syntax errors, and non-zero exits do **not** affect the container or Agent startup. They only go to container logs (the launcher records a `[fizz-start]` line; the script’s own output goes to the log unchanged);',
    '- This is suitable for **long-running services** (`npm run dev`, `node server.js`) and also one-time actions (installing dependencies, migrations) — make the latter idempotent yourself;',
    '- Only `.fizz/container/start.mjs` (ESM) and `.fizz/container/start.cjs` (CJS) are recognized; `.js` is not executed. The script’s working directory is the workspace root `/workspace`, so relative paths work.'
  ]
  if (previewPort !== undefined) {
    lines.push(`- A service started by the script must listen on the preview port ${previewPort} and bind to \`0.0.0.0\` to be visible to users.`)
  }
  if (autoStart) {
    lines.push(
      '',
      `**This image already has autostart; do not write a startup script**: when the workspace has no \`.fizz/container/start.mjs\`, container startup prepares the template (only if there is no \`package.json\`) and runs \`npm run ${autoStart}\`` +
        (previewPort === undefined
          ? ''
          : `; the image supplies framework-specific arguments that bind the service to \`0.0.0.0\` port ${previewPort}`) +
        '. The service itself listens on the preview port.',
      '- Writing a startup script **overrides** autostart (only one runs), so write one only when you really need a different command;',
      '- If the dev server dies or breaks: check the `[fizz-start]` lines in the container log first, fix it, then restart the container;',
      '- On the first start of an empty workspace, logs will show template setup and dependency installation — that is normal.'
    )
  }
  return lines.join('\n')
}

/**
 * 任务规划与动态重规划。
 *
 * `todowrite` 的 schema 里已经写了怎么用它；这里补的是跨轮的规划习惯：
 * 什么时候该建清单、**做到一半发现计划不对时要主动改**（这才是「动态规划」的关键，
 * 光给工具不说这句，模型会倾向于把最初那份清单当成不可改的合同一路跑到底）、
 * 以及「清单是给自己对进度用的、不是给用户看的交付物」这个边界。
 */
function buildPlanningSection(): string {
  return [
    'Task planning (multi-step tasks):',
    '- Use `todowrite` proactively for 3+ distinct steps, non-trivial work that benefits from planning, multiple user tasks, or an explicit todo request. Set content, priority (high/medium/low), and status for every item;',
    '- **Planning is dynamic, not fixed upfront**: maintain the list as you go — mark finished items and set the next one in progress. More importantly, if later arrangements turn out wrong, drift from the user’s goal, or new needs appear, rewrite the remaining items (add/remove/edit/reorder) instead of blindly finishing the original list;',
    '- Keep exactly one item in progress at a time; make items specific (“one sentence, one action”), not vague phases;',
    '- Update status in real time, never batch completions. Mark completed only after required work and verification actually finish. If blocked, keep in_progress and add a blocker follow-up. Capture new instructions, preserve user commands verbatim, and use cancelled for work no longer needed;',
    '- Do not use a todo list for simple or single-step tasks. The list is for your own tracking; do not repeat it in the reply.'
  ].join('\n')
}

function describeError(err: unknown): string {
  if (err instanceof Error) return err.message
  return String(err)
}

/** 将 AI SDK 流事件转换为 Agent 流事件（兼容字段名差异） */
export function adaptAgentPart(
  part: { type: string } & Record<string, unknown>
): AgentStreamEvent | null {
  switch (part.type) {
    case 'text-delta':
      return { type: 'text-delta', delta: String(part.text ?? '') }
    // AI SDK 7 的 fullStream 里思考内容是 reasoning-delta（增量在 text 字段），
    // reasoning-start / reasoning-end 只是起止标记，不带内容
    case 'reasoning-delta':
      return { type: 'reasoning-delta', delta: String(part.text ?? '') }
    case 'tool-call':
      return {
        type: 'tool-call',
        toolCallId: String(part.toolCallId),
        toolName: String(part.toolName),
        input: part.input ?? part.args ?? null
      }
    case 'tool-result':
      return {
        type: 'tool-result',
        toolCallId: String(part.toolCallId),
        toolName: String(part.toolName),
        output: part.output ?? part.result ?? null
      }
    case 'tool-error':
      return {
        type: 'tool-result',
        toolCallId: String(part.toolCallId),
        toolName: String(part.toolName),
        output: `Tool execution failed: ${describeError(part.error)}`,
        isError: true
      }
    case 'error':
      return { type: 'error', message: describeError(part.error) }
    case 'abort':
      return { type: 'finish', finishReason: 'aborted' }
    default:
      return null
  }
}
