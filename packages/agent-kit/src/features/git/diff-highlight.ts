/**
 * diff 正文的语法高亮：按文件后缀挑 Shiki 语言，逐行给 token 上色。
 *
 * ## 为什么用 Shiki 而不是 Monaco
 *
 * Monaco 已在依赖里，但每张 diff 起编辑器实例太重；`monaco.editor.tokenize` 只回 token
 * **类型**（`mtk1`…），还要自己映射到语法色，映射很脆。Shiki 已在依赖里，且
 * `code-theme.ts` 已经把当前主题编译成 Shiki 主题（亮 / 暗一对），`codeToTokens`
 * 直接给「逐行 token + 颜色」，正好对上我们一行一个 flex 行的结构。
 *
 * ## 为什么按 hunk 分两侧 tokenize
 *
 * hunk 里 `context + add` 是新文件的一段、`context + del` 是旧文件的一段。分开拼段，
 * 段内的多行注释 / 字符串才连得上；跨 hunk 的语法状态仍是断的（GitHub 靠整文件才连续），
 * 这是只有 diff 片段时的固有限制 —— 用户看到的误差最多是某个 hunk 开头几行颜色不准。
 *
 * ## 边界
 *
 * - 只有面板（`FileDiffView` 的 `toolbar`）会传 `highlightPath`；消息流工具卡数量多、
 *   流式时频繁重渲染，不上色。
 * - 超过 `MAX_HIGHLIGHT_LINES` 行直接跳过（几千个着色 span 会把滚动拖卡）。
 * - 语言认不出、Shiki 抛错 → 保持纯文本，绝不让正文消失。
 */
import { useEffect, useState } from 'react'
import { codeToTokens, type BundledLanguage, type ThemeRegistrationAny } from 'shiki'
import { shikiLanguageOf } from '@fizz/agent-kit/shared/lib/diff-segments'
import { useCodeTheme } from '@fizz/agent-kit/shared/lib/code-theme'
import type { DiffHunk, DiffLine, DiffToken } from '@fizz/agent-kit/shared/lib/diff'

/** 超过这么多行就不上色：DOM 量与 tokenize 时间都不划算 */
export const MAX_HIGHLIGHT_LINES = 2000

/** 把一侧（新 / 旧）的行拼成一段去 tokenize，再按原行号发回 token */
async function tokenizeSide(
  lines: readonly DiffLine[],
  indices: readonly number[],
  lang: BundledLanguage,
  theme: ThemeRegistrationAny
): Promise<Map<number, DiffToken[]>> {
  const result = new Map<number, DiffToken[]>()
  if (indices.length === 0) return result
  const code = indices.map((index) => lines[index].text).join('\n')
  const { tokens } = await codeToTokens(code, { lang, theme })
  indices.forEach((lineIndex, row) => {
    const rowTokens = tokens[row]
    if (!rowTokens?.length) return
    result.set(
      lineIndex,
      rowTokens.map((token) => ({ text: token.content, color: token.color }))
    )
  })
  return result
}

async function highlightHunk(
  hunk: DiffHunk,
  lang: BundledLanguage,
  theme: ThemeRegistrationAny
): Promise<DiffHunk> {
  const newIndices: number[] = []
  const oldIndices: number[] = []
  hunk.lines.forEach((line, index) => {
    if (line.type !== 'del') newIndices.push(index)
    if (line.type !== 'add') oldIndices.push(index)
  })
  const [newTokens, oldTokens] = await Promise.all([
    tokenizeSide(hunk.lines, newIndices, lang, theme),
    tokenizeSide(hunk.lines, oldIndices, lang, theme)
  ])
  return {
    ...hunk,
    lines: hunk.lines.map((line, index) => {
      const tokens = line.type === 'del' ? oldTokens.get(index) : newTokens.get(index)
      return tokens ? { ...line, tokens } : line
    })
  }
}

function countLines(hunks: readonly DiffHunk[]): number {
  let total = 0
  for (const hunk of hunks) total += hunk.lines.length
  return total
}

/**
 * 给 hunks 补上语法 token；异步完成前 / 条件不满足时原样返回入参。
 *
 * 返回值的稳定性很重要：`FileDiffView` 拿它去 memo 排版，每次渲染都换新数组会把
 * 整块 diff 重算一遍。这里只在「算完了且还是同一份入参」时才返回新数组。
 */
export function useHighlightedHunks(
  hunks: readonly DiffHunk[],
  path: string | undefined,
  enabled: boolean
): readonly DiffHunk[] {
  const { shiki } = useCodeTheme()
  const dark = useDarkClass(enabled)
  const lang = enabled && path ? shikiLanguageOf(path) : null
  // 语言 id 来自后缀表，表里的值都在 Shiki 的 bundled 集合内；真没打包也只是 tokenize 抛错 →
  // 走下面的 catch 保底成纯文本，所以这里直接断言，不为了一个类型引入整张 bundledLanguages。
  const shikiLang = lang as BundledLanguage | null
  const [entry, setEntry] = useState<{
    source: readonly DiffHunk[]
    result: DiffHunk[]
  } | null>(null)

  useEffect(() => {
    if (!shikiLang || hunks.length === 0 || countLines(hunks) > MAX_HIGHLIGHT_LINES) return
    let alive = true
    const theme = dark ? shiki[1] : shiki[0]
    void Promise.all(hunks.map((hunk) => highlightHunk(hunk, shikiLang, theme)))
      .then((result) => {
        if (alive) setEntry({ source: hunks, result })
      })
      // Shiki 加载语法失败 / 语言 id 不认识：保持纯文本，正文不能空
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [hunks, shikiLang, dark, shiki])

  if (!lang) return hunks
  return entry && entry.source === hunks ? entry.result : hunks
}

/** 亮暗只看 `<html class="dark">`（`applyThemeClass` 的唯一出口），关掉面板时不留观察者 */
function useDarkClass(enabled: boolean): boolean {
  const [dark, setDark] = useState(
    () => typeof document !== 'undefined' && document.documentElement.classList.contains('dark')
  )
  useEffect(() => {
    if (!enabled || typeof document === 'undefined') return
    const el = document.documentElement
    const observer = new MutationObserver(() => setDark(el.classList.contains('dark')))
    observer.observe(el, { attributes: true, attributeFilter: ['class'] })
    return () => observer.disconnect()
  }, [enabled])
  return dark
}
