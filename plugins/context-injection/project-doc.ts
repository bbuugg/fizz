/**
 * 项目约束文档（`AGENTS.md`）的读取与渲染 —— 本插件的私有模块。
 *
 * ## 为什么代码在这里而不是 `@fizz/agent`
 *
 * 插件目录由 jiti **现场跑源码**，打包后解析不到 workspace 包（`@fizz/*`），所以这段
 * 逻辑只能跟着插件走。宿主只提供两样坐标：工作区根（`ctx.workspace`）与界面语言
 * （`ctx.locale`）—— 规则读不读、什么时候读，全由插件自己决定（用户可关）。
 *
 * ## 两类文档
 *
 * 1. **根文档**（全局 `<配置目录>/AGENTS.md` + 工作区根 `AGENTS.md` / `CLAUDE.md`）：
 *    每轮渲染提示词时现读、合并后整段注入（见 `readProjectDoc`）。约束要在模型动手
 *    之前生效，等它想起来去读时第一版改动往往已经写歪了。
 * 2. **子目录规则**：不整段注入，等模型 `read` 碰到该目录时按需追加
 *    （见 `readNestedProjectDocs`），提前把全仓库的规则收进来只会稀释上下文。
 *
 * 两类来源都支持行内 `@相对路径` 导入（递归、循环保护、限制在各自边界内）。
 */
import { promises as fs } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

/** 界面语言（与宿主的 `LocaleService.language` 同值域；插件不 import `@fizz/i18n`） */
export type DocLanguage = 'zh' | 'en'

/** 依次尝试的文件名：AGENTS.md 为主，CLAUDE.md 作兼容回落 */
const DOC_NAMES = ['AGENTS.md', 'CLAUDE.md'] as const

/** 注入提示词的字符上限（超出按 `##` 章节边界截断）：每轮固定开销不能失控 */
const MAX_DOC_CHARS = 16 * 1024
/** 子目录规则单条上限：按需加载的文档不该再吃掉半个上下文 */
const MAX_NESTED_CHARS = 8 * 1024
/** 超过这个大小就不读：防的是被误命名成 AGENTS.md 的巨型文件 */
const MAX_READ_BYTES = 4 * 1024 * 1024
/** `@import` 递归深度与文件数上限（防手写链式导入把每轮成本拉满） */
const MAX_IMPORT_DEPTH = 5
const MAX_IMPORTED_FILES = 40
/** 单次工具调用最多附带几份子目录规则（通常只命中 1 份） */
const MAX_NESTED_PER_CALL = 3

/** 子目录规则向上收集时跳过的目录（与工作区文件树同一套常识性黑名单） */
const SKIP_DIR_NAMES = new Set([
  '.git',
  'node_modules',
  '.fizz',
  'dist',
  'build',
  '.next',
  'coverage',
  '.turbo',
  '.cache'
])

const LABELS: Record<DocLanguage, { global: string; project: string }> = {
  zh: { global: '全局规则', project: '项目规则' },
  en: { global: 'Global rules', project: 'Project rules' }
}

/** 合并后的来源（提示词里要列给模型看，截断时也靠它指路） */
export interface ProjectDocSource {
  /** 绝对路径 */
  file: string
  /** 人读的标签：全局规则 / 项目规则 */
  label: string
}

/** 工作区根目录里的一份项目约束文档（可能是多个来源合并后的结果） */
export interface ProjectDoc {
  /** 主来源绝对路径（截断提示里告诉模型去哪读全文） */
  file: string
  /** 文件名（AGENTS.md / CLAUDE.md） */
  name: string
  /** 正文，可能已截断 */
  text: string
  /** 是否被截断 */
  truncated: boolean
  /** 截断处的章节标题 */
  section?: string
  /** 合并前的总字符数 */
  totalChars: number
  /** 合并进来的所有来源（顺序 = 注入顺序） */
  sources: ProjectDocSource[]
}

/**
 * 全局规则目录：`FIZZ_CONFIG_DIR` > `$XDG_CONFIG_HOME/fizz` > `~/.config/fizz`。
 * 与宿主 `@fizz/workspace` 的 env 约定保持一致（Windows 上同样用 `~/.config/fizz`）。
 */
function resolveGlobalConfigDir(): string {
  const explicit = process.env.FIZZ_CONFIG_DIR?.trim()
  if (explicit) return resolve(explicit)
  const xdg = process.env.XDG_CONFIG_HOME?.trim()
  if (xdg) return join(xdg, 'fizz')
  return join(homedir(), '.config', 'fizz')
}

/**
 * 按「二级标题」边界截断：宁可少给一条完整规则，也不要把规则切成半句话。
 * 最后一个 `## ` 太靠前（不足上限一半）说明文档不是按二级标题分节的，那就硬截。
 */
function truncateAtSection(text: string, max: number): { text: string; section?: string } {
  if (text.length <= max) return { text }
  const head = text.slice(0, max)
  const cut = head.lastIndexOf('\n## ')
  if (cut < max / 2) return { text: head }
  const line = head.slice(cut + 1).split('\n', 1)[0] ?? ''
  const section = line.replace(/^#+\s*/, '').trim()
  return { text: head.slice(0, cut), ...(section ? { section } : {}) }
}

/** 绝对路径是否在 root 内（含 root 本身）；用 path.relative 判，跨盘符也安全 */
function isInside(root: string, abs: string): boolean {
  const rel = relative(resolve(root), resolve(abs))
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

/** 统一成 `/` 分隔（提示词 / glob 都按 POSIX 口径），相对工作区根 */
function toPosixRelative(root: string, abs: string): string {
  return relative(resolve(root), resolve(abs)).split(sep).join('/')
}

async function readDocFile(file: string): Promise<string | null> {
  try {
    const stat = await fs.stat(/* turbopackIgnore: true */ file)
    if (!stat.isFile() || stat.size === 0 || stat.size > MAX_READ_BYTES) return null
    const raw = await fs.readFile(/* turbopackIgnore: true */ file, 'utf8')
    // BOM 会让模型把开头的 `#` 也当成内容读进去
    return raw.replace(/^\uFEFF/, '').trim() || null
  } catch {
    return null
  }
}

interface ImportScope {
  boundary: string
  seen: Set<string>
  depth: number
  count: { value: number }
}

/**
 * 展开文档里的 `@相对路径` 导入（整行一条，与 Claude Code 的约定一致）。
 * 目标必须落在 `boundary` 内；循环导入直接丢弃；读不到就原样保留
 * （文档里单独一行 `@scope/pkg` 之类的普通文本不该被当成坏导入）。
 */
async function expandImports(
  text: string,
  file: string,
  scope: ImportScope,
  lang: DocLanguage
): Promise<string> {
  if (scope.depth >= MAX_IMPORT_DEPTH) return text
  const out: string[] = []
  for (const line of text.split('\n')) {
    const match = /^\s*@(\S+)\s*$/.exec(line)
    if (!match || match[1].includes('://')) {
      out.push(line)
      continue
    }
    const target = match[1].replace(/^['"]|['"]$/g, '')
    const abs = isAbsolute(target) ? resolve(target) : resolve(dirname(file), target)
    if (!isInside(scope.boundary, abs)) {
      out.push(
        lang === 'en'
          ? `<!-- skipped import outside the workspace: @${target} -->`
          : `<!-- 已跳过工作区外的导入：@${target} -->`
      )
      continue
    }
    if (scope.seen.has(abs)) continue
    if (scope.count.value >= MAX_IMPORTED_FILES) {
      out.push(line)
      continue
    }
    const imported = await readDocFile(abs)
    if (!imported) {
      out.push(line)
      continue
    }
    scope.seen.add(abs)
    scope.count.value += 1
    out.push(await expandImports(imported, abs, { ...scope, depth: scope.depth + 1 }, lang))
  }
  return out.join('\n')
}

interface LoadedDoc {
  file: string
  name: string
  text: string
}

/** 在某个目录里按 `AGENTS.md` → `CLAUDE.md` 顺序取第一份可读文档，并展开导入 */
async function loadDocInDir(
  dir: string,
  scope: ImportScope,
  lang: DocLanguage
): Promise<LoadedDoc | null> {
  for (const name of DOC_NAMES) {
    // 路径来自用户的工作区（运行时才知道），不是构建期输入：显式让 Turbopack 别跟踪
    const file = join(/* turbopackIgnore: true */ dir, name)
    if (scope.seen.has(file)) continue
    const raw = await readDocFile(file)
    if (!raw) continue
    scope.seen.add(file)
    const text = await expandImports(raw, file, { ...scope, depth: 0 }, lang)
    return { file, name, text }
  }
  return null
}

/**
 * 读根文档（全局 + 项目）；一份都没读到返回 null。
 * 每轮现读一次：用户改完 AGENTS.md，下一轮就生效，不需要缓存失效逻辑。
 */
export async function readProjectDoc(
  workspacePath: string,
  lang: DocLanguage
): Promise<ProjectDoc | null> {
  if (!workspacePath) return null
  const seen = new Set<string>()
  const count = { value: 0 }
  const pieces: Array<{ label: string; doc: LoadedDoc }> = []

  const globalDir = resolveGlobalConfigDir()
  const global = await loadDocInDir(globalDir, { boundary: globalDir, seen, count, depth: 0 }, lang)
  if (global) pieces.push({ label: LABELS[lang].global, doc: global })

  const root = resolve(workspacePath)
  const project = await loadDocInDir(root, { boundary: root, seen, count, depth: 0 }, lang)
  if (project) pieces.push({ label: LABELS[lang].project, doc: project })

  if (pieces.length === 0) return null

  // 单来源保持原样（不额外加标题）；多来源才加分层标签
  const merged =
    pieces.length === 1
      ? pieces[0].doc.text
      : pieces.map(({ label, doc }) => `### ${label}（${doc.file}）\n\n${doc.text}`).join('\n\n')
  const primary = project ?? global ?? pieces[0].doc
  const { text: body, section } = truncateAtSection(merged, MAX_DOC_CHARS)
  return {
    file: primary.file,
    name: primary.name,
    text: body,
    truncated: body.length < merged.length,
    ...(section ? { section } : {}),
    totalChars: merged.length,
    sources: pieces.map(({ label, doc }) => ({ file: doc.file, label }))
  }
}

/**
 * 读一份**子目录规则**（按需加载）：从目标路径所在目录向上找到工作区根，
 * 把还没注入过的 `AGENTS.md` / `CLAUDE.md` 依次收集（根文档已整段注入，跳过）。
 *
 * 返回 null = 没有新规则；`loaded` 由调用方持有（同一轮内不重复注入）。
 */
export async function readNestedProjectDocs(
  workspacePath: string,
  targetPath: string,
  loaded: Set<string>,
  isDirectory: boolean,
  lang: DocLanguage
): Promise<string | null> {
  if (!workspacePath) return null
  const root = resolve(workspacePath)
  const target = resolve(targetPath)
  if (!isInside(root, target)) return null
  // 正在读的就是规则文档本身：内容已经在工具结果里了，别再追加一份
  if (!isDirectory && (DOC_NAMES as readonly string[]).includes(basename(target))) return null

  let dir = isDirectory ? target : dirname(target)
  const chain: string[] = []
  while (dir !== root && isInside(root, dir)) {
    if (!SKIP_DIR_NAMES.has(basename(dir))) chain.push(dir)
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  // 从最外层到最内层：通用规则在前，越具体的越靠后
  chain.reverse()

  const blocks: string[] = []
  for (const current of chain) {
    if (blocks.length >= MAX_NESTED_PER_CALL) break
    for (const name of DOC_NAMES) {
      const file = join(current, name)
      const rel = toPosixRelative(root, file)
      if (loaded.has(rel)) continue
      // 先占位再读：同一批并行的 read 不该各注入一份同样的规则
      loaded.add(rel)
      const raw = await readDocFile(file)
      if (!raw) {
        loaded.delete(rel)
        continue
      }
      const expanded = await expandImports(
        raw,
        file,
        { boundary: root, seen: new Set(loaded), count: { value: 0 }, depth: 0 },
        lang
      )
      const { text, section } = truncateAtSection(expanded, MAX_NESTED_CHARS)
      const dirLabel = toPosixRelative(root, current) || '.'
      const truncated = text.length < expanded.length
      const percent = truncated ? Math.round((text.length / expanded.length) * 100) : 100
      const note = !truncated
        ? ''
        : lang === 'en'
          ? `\n\n(This document is long; the above is the first ${percent}%` +
            (section ? ` (up to “${section}”)` : '') +
            `. Use read on ${rel} if you need the rest.)`
          : `\n\n（该文档过长，以上为前 ${percent}%` +
            (section ? `（截至「${section}」）` : '') +
            `；需要时用 read 读 ${rel} 补全。）`
      blocks.push(
        `<nested-project-doc path="${rel}" dir="${dirLabel}">\n` +
          (lang === 'en'
            ? `These are the rules of ${dirLabel}; they apply only to that directory and its children. When they conflict with a broader rule, the more specific one wins.\n\n`
            : `这是 ${dirLabel} 目录的规则，只作用于该目录及其子目录；与上层规则冲突时以更具体的这份为准。\n\n`) +
          `${text}${note}\n` +
          `</nested-project-doc>`
      )
      break
    }
  }
  return blocks.length ? blocks.join('\n\n') : null
}

/**
 * 项目约束文档的提示词段落。
 *
 * 措辞刻意做三件事：① 说明优先级高于本文其它约定；② 要求动手前先读完；
 * ③ 声明不要擅自修改（它是项目维护者的文档，不是 agent 的产出物）。
 */
export function buildProjectDocSection(doc: ProjectDoc, lang: DocLanguage): string {
  const en = lang === 'en'
  const sourceList = doc.sources.map((s) => `${s.label} (${s.file})`).join(', ')
  const sourceZh = doc.sources.map((s) => `${s.label}（${s.file}）`).join('、')
  const sourceLine = en
    ? doc.sources.length > 1
      ? `Merged this time: ${sourceList}`
      : `Source: ${doc.file}`
    : doc.sources.length > 1
      ? `本次合并了：${sourceZh}`
      : `来源：${doc.file}`
  const lines = en
    ? [
        `Project constraint document: \`${doc.name}\` (${doc.file})`,
        sourceLine,
        'These are **rules the project maintainers/users wrote for the AI** (build and verification steps, code conventions, forbidden actions, past pitfalls).',
        'They take priority over every other general convention in this prompt — when they conflict, follow the document; read it fully before acting.',
        'When topics conflict, priority is: subdirectory rules > project rules > global rules.',
        'Do not modify these files unless the user explicitly asks.',
        '',
        '<project-doc>',
        doc.text,
        '</project-doc>'
      ]
    : [
        `项目约束文档：\`${doc.name}\`（${doc.file}）`,
        sourceLine,
        '这是**项目维护者 / 用户写给 AI 的规则**（构建与验证方式、代码约定、禁止事项、踩过的坑）。',
        '它的优先级高于本提示词里其它一切通用约定 —— 与之冲突时以它为准；动手前先完整读一遍。',
        '同一主题出现冲突时，优先顺序：子目录规则 > 项目规则 > 全局规则。',
        '除非用户明确要求，不要修改这些文件。',
        '',
        '<project-doc>',
        doc.text,
        '</project-doc>'
      ]
  if (doc.truncated) {
    const percent = Math.round((doc.text.length / doc.totalChars) * 100)
    lines.push(
      en
        ? `⚠️ This document is too long (${doc.totalChars} chars); the text above is only the first ${percent}%` +
            (doc.section ? ` (up to “${doc.section}”)` : '') +
            `. If this task may touch later sections, read ${doc.file} with read first — do not guess.`
        : `⚠️ 该文档过长（共 ${doc.totalChars} 字符），以上只是前 ${percent}%` +
            (doc.section ? `（截至「${doc.section}」）` : '') +
            `。若这次任务可能涉及后面的章节，先用 read 读 ${doc.file} 补全，别凭猜测动手。`
    )
  }
  return lines.join('\n')
}
