/** 一轮 Agent 的重试次数、工具并发与步数上限常量及收敛函数。 */

/** 模型请求失败后的自动重试次数缺省值 */
export const DEFAULT_MAX_RETRIES = 2;

/** 「不限次数」的重试设置值：设置里填 0 = 一直重试 */
export const UNLIMITED_RETRIES = 0;

/**
 * 取生效的「模型请求重试次数上限」。
 *
 * `0 = 不限制`（返回 `Infinity`，一直重试）；其余按非负整数四舍五入。
 * 缺省 = `DEFAULT_MAX_RETRIES`。只对**可重试的请求错误**（网络中断 / 上游空响应）生效，见 @fizz/agent。
 */
export function resolveMaxRetries(override?: number): number {
  const n = override ?? DEFAULT_MAX_RETRIES;
  const rounded = Math.max(0, Math.round(n));
  return rounded === UNLIMITED_RETRIES ? Number.POSITIVE_INFINITY : rounded;
}

/** 同一批 tool-call 最多同时执行几个的缺省值（也是设置页的初始值） */
export const DEFAULT_TOOL_CALL_CONCURRENCY = 3;

/** 下限：1 = 同一批工具调用完全串行 */
export const MIN_TOOL_CALL_CONCURRENCY = 1;

/** 上限：引擎自己的默认并发就是 10，再高没有收益、只会更容易压垮工具 */
export const MAX_TOOL_CALL_CONCURRENCY = 10;

/**
 * 收敛「工具调用并发数」：非数字 / 越界一律夹到 [1, 10]，缺省 = 3。
 *
 * 这是**每步**的上限，不是一轮对话的总工具数：模型一步返回 20 个 tool-call 时，
 * 服务端也只会同时跑这么多个，其余排队。
 */
export function resolveToolCallConcurrency(override?: number): number {
  const n =
    typeof override === "number" && Number.isFinite(override)
      ? Math.round(override)
      : DEFAULT_TOOL_CALL_CONCURRENCY;
  return Math.min(
    MAX_TOOL_CALL_CONCURRENCY,
    Math.max(MIN_TOOL_CALL_CONCURRENCY, n),
  );
}

/**
 * 一轮对话里最多跑多少步的缺省值（1 步 = 一次模型请求 + 一轮工具执行）。
 *
 * 取 80：正常任务（读几个文件 → 改 → 验证）十几步就够，80 留了充足余量；
 * 而 500 是「几乎不设限」—— 一旦模型陷入反复重试，就能把整个窗口烧掉
 * （每步都要重发全量上下文，第 N 步的成本是第 1 步的 N 倍）。
 *
 * 它是**缺省值**、不是硬上限：设置 → AI → 偏好里可以按自己的任务调（见 `resolveMaxSteps`）。
 * 常量放在契约里，是因为设置页（浏览器）与 agent 运行时（服务端）要读同一个数 ——
 * 客户端不能 import `@fizz/agent`（会把整个运行时拖进包里）。
 */
export const DEFAULT_MAX_STEPS = 80;

/** 下限：至少 1 步（0 步 = 这一轮什么都不做） */
export const MIN_MAX_STEPS = 1;

/** 上限：再高与「不设限」无异，只是把烧窗口的时间拖长 */
export const MAX_MAX_STEPS = 1000;

/**
 * 收敛「工具步数上限」：非数字 / 越界一律夹到 [1, 1000]，缺省 = `DEFAULT_MAX_STEPS`。
 *
 * ⚠️ 这是**一轮**的上限，不是整个会话：用户追问一句就是新的一轮、预算重新开始。
 */
export function resolveMaxSteps(override?: number): number {
  const n =
    typeof override === "number" && Number.isFinite(override)
      ? Math.round(override)
      : DEFAULT_MAX_STEPS;
  return Math.min(MAX_MAX_STEPS, Math.max(MIN_MAX_STEPS, n));
}
