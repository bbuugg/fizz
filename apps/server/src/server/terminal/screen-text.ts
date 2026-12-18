/**
 * 终端屏幕文本提取：把 xterm 缓冲里的**最终渲染结果**还原成可读纯文本。
 *
 * 编排层 worker 的结果不能直接拿 PTY 原始输出：CLI agent 的 TUI 会反复重绘（清行、
 * 光标移动、spinner），剥掉转义序列后每一次重绘的正文都还在，通知里就全是
 * `───── ⋮ Working` 这类终端残影。xterm 缓冲里保存的已经是渲染后的最终屏幕。
 */

interface BufferLineLike {
  isWrapped: boolean
  translateToString(trimRight?: boolean): string
}

interface TerminalBufferLike {
  buffer: {
    active: {
      length: number
      getLine(y: number): BufferLineLike | undefined
    }
  }
}

/** 终端重绘装饰字符：边框 / 分隔线 / spinner / 折叠指示符 */
const DECORATION_CHARS = '\\s\\-–—_=~─━═│┃┌┐└┘├┤┬┴┼╭╮╰╯╱╲·•⋮…✦✧✳✻✶✢✽✺⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏'
const DECORATION_LINE = new RegExp(`^[${DECORATION_CHARS}]+$`)
const TUI_STATUS_WORDS = /\b(?:working|thinking|generating|loading|esc to interrupt)\b/gi

function isDecorationChar(char: string): boolean {
  return new RegExp(`^[${DECORATION_CHARS}]$`).test(char)
}

/** 只剩装饰符号的 TUI 状态行（如 `───── ⋮ Working`），不属于正文 */
function isDecorationLine(trimmed: string): boolean {
  if (DECORATION_LINE.test(trimmed)) return true
  const statuses = trimmed.match(TUI_STATUS_WORDS)
  if (!statuses) return false
  const rest = trimmed.replace(TUI_STATUS_WORDS, '')
  return [...rest].every((char) => isDecorationChar(char))
}

/** xterm 缓冲 → 纯文本（折叠自动换行、去掉首尾空白行） */
export function readTerminalBufferText(term: TerminalBufferLike): string {
  const buffer = term.buffer.active
  const lines: string[] = []
  for (let i = 0; i < buffer.length; i++) {
    const line = buffer.getLine(i)
    if (!line) continue
    const text = line.translateToString(true)
    if (line.isWrapped && lines.length > 0) lines[lines.length - 1] += text
    else lines.push(text)
  }
  let start = 0
  let end = lines.length
  while (start < end && !lines[start].trim()) start++
  while (end > start && !lines[end - 1].trim()) end--
  return lines.slice(start, end).join('\n')
}

/** 剥离 ANSI 转义序列（颜色、光标控制、OSC、字符集切换等） */
function stripAnsiSequences(text: string): string {
  return text
    .replace(/\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g, '')
    .replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/\u001b[()][0-9A-Za-z]/g, '')
    .replace(/\u001b[@-Z\\-_]/g, '')
}

/**
 * 清理 worker 结果文本：剥离转义序列、归一换行、处理 `\r` 覆盖（进度行只留最后一次）、
 * 去掉控制字符、连续空行与纯装饰的 TUI 残影行。
 */
export function cleanTerminalResultText(raw: string): string {
  if (!raw) return ''
  const lines = stripAnsiSequences(raw).replace(/\r\n/g, '\n').split('\n').map((line) => {
    const overwritten = line.includes('\r') ? (line.split('\r').filter(Boolean).pop() ?? '') : line
    return overwritten
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
      .replace(/[ \t]+$/g, '')
  })
  const kept: string[] = []
  for (const line of lines) {
    const trimmed = line.trim()
    if (trimmed && isDecorationLine(trimmed)) continue
    if (!trimmed && (kept.length === 0 || !kept[kept.length - 1].trim())) continue
    kept.push(line)
  }
  while (kept.length > 0 && !kept[kept.length - 1].trim()) kept.pop()
  return kept.join('\n')
}
