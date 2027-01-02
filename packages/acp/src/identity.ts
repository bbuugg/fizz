/** ACP agent 身份判据：命令 + 参数。 */

/**
 * ACP agent 的身份判据：**命令 + 参数**。
 *
 * 名称只是给人看的，不参与判重（改个名还是同一个 agent）；命令或参数任一不同就是
 * 另一个 agent（比如同一个 CLI 带不同 `--profile`）。
 *
 * 服务端「不让重复添加」与设置页的「已添加」标记共用这一个函数 —— 两边各写一套
 * 迟早会跑偏（一边判重一边不认，用户看到的就是「点不动但也没提示」）。
 */
export function acpAgentKey(agent: {
  command: string;
  args?: string[];
}): string {
  return JSON.stringify([agent.command.trim(), ...(agent.args ?? [])]);
}
