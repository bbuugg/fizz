/**
 * 给交互式 CLI agent 的终端发送一条消息并触发提交。
 *
 * 不能直接把 `${message}\r` 一次写进 PTY：
 * - 模型给出的 message 常以换行结尾，拼出来是 `...\n\r`。TUI 会把末尾换行当成普通换行
 *   塞进输入框，且整批字节被当成粘贴文本，随后的回车不触发提交（消息停在输入框里）。
 * - 多行消息同理：正文里的换行让整批输入走进粘贴路径，末尾的回车也被吞掉。
 *
 * 所以先把正文的 CRLF / CR 归一成 LF、去掉末尾换行后单独写入，等 TUI 消化完正文，
 * 再单独写一个 `\r` 当作真正的回车键。
 *
 * Codex TUI 的粘贴突发检测（`paste_burst.rs`）在有字符到达后的
 * `PASTE_ENTER_SUPPRESS_WINDOW`（当前上游为 120ms）内会把 Enter 当成粘贴内容里的换行，
 * 不触发提交 —— 正文出现后要等超过这个窗口再回车，80ms 这种间隔仍会被吞。
 */

/** 正文与提交回车之间的间隔：必须大于 Codex 的粘贴抑制窗口（120ms），留出处理抖动余量 */
export const AGENT_SUBMIT_DELAY_MS = 250

/** 去掉消息末尾换行，并把 CRLF / 单独 CR 统一成 LF（正文里的换行保留为多行输入） */
export function prepareAgentMessage(message: string): string {
  return message.replace(/\r\n?/g, '\n').replace(/\n+$/, '')
}

/**
 * 发送消息并在正文落定后单独回车提交。
 *
 * `write` 返回 false 表示终端已关闭：正文都写不进去时直接返回 false，不再排回车。
 */
export function sendAgentMessage(
  write: (text: string) => boolean,
  message: string,
  delayMs = AGENT_SUBMIT_DELAY_MS
): boolean {
  const body = prepareAgentMessage(message)
  if (body && !write(body)) return false
  const submit = (): void => {
    write('\r')
  }
  if (delayMs > 0) {
    const timer = setTimeout(submit, delayMs)
    if (typeof timer === 'object' && timer !== null) timer.unref?.()
  } else {
    submit()
  }
  return true
}
