/**
 * `@` 点名的**纯逻辑**（不碰 React / 编辑器）。
 *
 * 点名在输入框里已经是**编辑器节点**（见 `features/chat/composer-editor.tsx`），所以这里
 * 只剩输入框触发时的那点判据与几个名字工具：
 *
 * 1. 光标前是不是一个正在敲的 `@` 词（`mentionTokenAt`）—— 决定 `@` 浮层弹不弹；
 * 2. 从一段现成正文里找 `@路径`（`mentionRuns`）—— **只服务历史消息**：新消息带的是
 *    链接形态（`[basename](./路径)`，见 `lib/composer-doc.ts`），精确识别不再靠猜；
 * 3. 路径 → 文件名 / 目录（`mentionNameOf` / `mentionDirOf`），chip 与浮层列表共用。
 */

/** 挂在正文里的一个 `@` 词（用户正在敲、还没选中文件的那一段） */
export interface MentionToken {
  /** `@` 后面已经敲的部分（可能是空串：刚敲下 @） */
  query: string
  /** `@` 在正文里的下标 */
  start: number
}

/**
 * 光标处是不是一个「正在输入的 @ 词」。
 *
 * 判据（缺一条都会误触发）：
 * - 从光标往回找，先遇到的 `@` 才是起点；中途撞到空白 = 不是（`hello @` 之后先打了
 *   空格再说事，不该继续挂着浮层）；
 * - `@` 紧贴在 **ASCII 字母 / 数字 / 下划线** 后面时算邮箱或标识符（`foo@bar.com`），不弹；
 *   中文 / 标点 / 空白之后照常弹 —— 中文用户常写成「看下@Event」，中间没有空格。
 */
export function mentionTokenAt(value: string, caret: number): MentionToken | null {
  if (!Number.isFinite(caret)) return null
  const end = Math.max(0, Math.min(value.length, Math.floor(caret)))
  let start = -1
  for (let i = end - 1; i >= 0; i--) {
    const ch = value[i]
    if (ch === '@') {
      start = i
      break
    }
    // 空白（含换行）出现 = 这个 @ 词已经结束，光标不在它里面
    if (/\s/.test(ch)) return null
  }
  if (start < 0) return null
  if (start > 0 && /[A-Za-z0-9_]/.test(value[start - 1])) return null
  return { query: value.slice(start + 1, end), start }
}

/** 正文里一段点名（`@路径` / `@"带 空格 的路径"`）在原文里的位置 */
export interface MentionRun {
  /** 文件名之前的相对路径（引号已去掉） */
  path: string
  /** `@` 在正文里的下标 */
  start: number
  /** 这一段点名的结束下标（不含后面的空白） */
  end: number
  /** 原文切片，`text.slice(start, end)` 的等价物 */
  source: string
}

/**
 * 根目录下常见、又没有扩展名的工程文件名（小写形态也列上，大小写不敏感）。
 *
 * 它们既没有点也没有目录，光靠「首字母大写」认不全（`gradlew` / `makefile` 都是小写）。
 * 这张表刻意**只放工程里的固定文件名** —— 手打的 `@abc`、`@张三` 不能因为落进某个
 * 通用规则就变成文件链接。
 */
const BARE_FILE_NAMES = new Set([
  'dockerfile',
  'containerfile',
  'makefile',
  'jenkinsfile',
  'vagrantfile',
  'brewfile',
  'justfile',
  'procfile',
  'gemfile',
  'rakefile',
  'gradlew',
  'license',
  'licence',
  'readme',
  'changelog',
  'notice',
  'authors',
  'contributing'
])

/**
 * 这个「@ 后面的串」像不像一个文件路径。
 *
 * 判据要同时挡住两头：
 * - **随手打的词不是文件**：`@abc`、`@张三`、`@media`、`@apply`、`@import` 都不能变成
 *   文件链接（用户报过「@ 后面跟任何内容都被解析成文件引用」）；
 * - **没有扩展名的真实文件也要认**：`Dockerfile`、`Makefile`、`gradlew` 这类既没有点也
 *   没有目录，早先按「必须有点或斜杠」判会漏掉（用户报过 `@Dockerfile` 认不出）。
 *
 * 所以取三条：
 * 1. 不含代码符号（括号 / 引号 / 等号）—— `@Component({` 这类装饰器调用不是路径；
 * 2. 有目录分隔符或有扩展名 —— 一眼就是路径，`src/api/Tag.php`、`README.md`、`.env`；
 * 3. 否则只认**首字母大写**或**固定的工程文件名**（见 `BARE_FILE_NAMES`）——
 *    `Dockerfile` / `Makefile` / `gradlew` 认，`abc` / `media` / `张三` 不认。
 *
 * 所有 CSS at-rule / 预处理器指令都是小写单词，又不在那张表里，被第 2、3 条自然挡住。
 */
function looksLikeMentionPath(path: string): boolean {
  if (/[(){}\[\]="'`]/.test(path)) return false
  if (path.includes('/') || path.includes('.')) return true
  return /^[A-Z]/.test(path) || BARE_FILE_NAMES.has(path.toLowerCase())
}

/**
 * 找出一段正文里所有「已经完成」的点名 —— **只服务历史消息**。
 *
 * 新消息里点名是链接形态（`[basename](./路径)`），渲染端按 `composer-doc.ts` 的
 * `mentionPathOfLink` 精确识别，不经过这里；这条正则保留是为了让**老消息**（正文里
 * 写的就是 `@路径`）仍然能点开文件。
 *
 * 前缀规则与 `mentionTokenAt` 同一套：`@` 在行首、空白后、或任何**非 ASCII 词字符**
 * 之后都算（中文紧贴着写也认），紧跟在字母 / 数字 / 下划线后面的算邮箱或标识符。
 *
 * 尾随空白两种口径都留：默认「空白或正文结束」，`requireTrailingSpace` 只认真的跟了
 * 空白的（敲 `@Eve` 还没选完时，别把它当成已经定下来的点名）。
 */
const MENTION_RUN_PREFIX = '(^|[^A-Za-z0-9_])'
const MENTION_RUN_BODY = '@(?:"([^"\\n]+)"|([^\\s@]+))'
/** 已有正文 + 补一个空格：末尾那段也算「后面是空白」 */
const MENTION_RUN_ANY = new RegExp(`${MENTION_RUN_PREFIX}${MENTION_RUN_BODY}(?=\\s|$)`, 'g')
/** 必须真的跟一个空白（输入框高亮层用，不补空格） */
const MENTION_RUN_MID = new RegExp(`${MENTION_RUN_PREFIX}${MENTION_RUN_BODY}(?=\\s)`, 'g')

export function mentionRuns(
  text: string,
  options: { requireTrailingSpace?: boolean } = {}
): MentionRun[] {
  const runs: MentionRun[] = []
  if (!text.includes('@')) return runs
  const trailing = options.requireTrailingSpace === true
  const probe = trailing ? text : `${text} `
  for (const match of probe.matchAll(trailing ? MENTION_RUN_MID : MENTION_RUN_ANY)) {
    const prefix = match[1] ?? ''
    const path = match[2] ?? match[3] ?? ''
    if (!path || !looksLikeMentionPath(path)) continue
    const start = (match.index ?? 0) + prefix.length
    const end = start + 1 + (match[2] !== undefined ? path.length + 2 : path.length)
    runs.push({ path, start, end, source: text.slice(start, Math.min(end, text.length)) })
  }
  return runs
}

/** 路径的最后一段（chip 上显示的文件名） */
export function mentionNameOf(path: string): string {
  const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  return cut < 0 ? path : path.slice(cut + 1)
}

/** 路径里去掉最后一段（chip 上那半灰字）；根目录下的文件返回空串 */
export function mentionDirOf(path: string): string {
  const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  return cut < 0 ? '' : path.slice(0, cut)
}
