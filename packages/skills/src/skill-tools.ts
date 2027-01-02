/**
 * 技能（Agent Skills 约定：目录 + `SKILL.md`）。
 *
 * 技能内容本身在磁盘上（由主进程 `services/ai/skills.ts` 扫描），这里只负责
 * 「让模型用得上」的两件事：
 * 1. `buildSkillsPromptSection` —— 系统提示词里的**技能清单**（只有名称 + 描述，
 *    省 token），并约定「相关时先读说明再动手」；
 * 2. `buildReadSkillTool` —— `skill` 工具，按名字把 SKILL.md 正文读进来，
 *    也可以读技能目录内的其它文件。
 *
 * 这就是 Anthropic Agent Skills 的**渐进式披露**：清单常驻提示词、正文按需加载。
 * 自己做而不用 provider 原生能力，是因为原生技能只有官方 Anthropic / OpenAI 有
 * （且要求在托管沙箱里跑、技能包得先上传），本项目大量使用 openai-compatible 兼容网关。
 */
import { promises as fs } from 'node:fs'
import { basename } from 'node:path'
import { defineTool as tool, type ToolSet } from '@fizz/plugin'
import { z } from 'zod'
import { resolveInside } from '@fizz/workspace/workspace'


/** 技能清单文件名（扫描逻辑在 skills-scan.ts，这里只做转出方便调用方） */
export { SKILL_FILE } from './skills-scan'
/** 单次读取技能的字符上限（SKILL.md 正常都很小，这是防御 `file` 参数读到大文件） */
const MAX_SKILL_CHARS = 100_000
/** 技能目录清单里最多列多少项 */
const MAX_LIST_ENTRIES = 60

/** 一个可用技能（主进程扫描结果的投影，与 @shared/types.SkillInfo 结构兼容） */
export interface AgentSkill {
  id: string
  name: string
  description: string
  /** 技能目录绝对路径 */
  dir: string
  /** SKILL.md 绝对路径 */
  file: string
}

/** 技能目录的顶层清单：让模型一眼看到有哪些脚本 / 参考资料 */
async function listSkillEntries(dir: string): Promise<string[]> {
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true })
    entries.sort((a, b) => {
      const ad = a.isDirectory() ? 0 : 1
      const bd = b.isDirectory() ? 0 : 1
      return ad === bd ? a.name.localeCompare(b.name) : ad - bd
    })
    return entries
      .slice(0, MAX_LIST_ENTRIES)
      .map((e) => (e.isDirectory() ? `${e.name}/` : e.name))
  } catch {
    return []
  }
}

async function readSkillText(abs: string): Promise<string> {
  const buf = await fs.readFile(abs)
  if (buf.includes(0)) throw new Error(`Cannot read binary file as text: ${basename(abs)}`)
  const text = buf.toString('utf8')
  return text.length > MAX_SKILL_CHARS
    ? `${text.slice(0, MAX_SKILL_CHARS)}\n… (truncated; ${text.length} characters total)`
    : text
}

/** 按名字（或目录名）找技能；找不到时给出可用清单，方便模型纠正 */
function findSkill(skills: AgentSkill[], name: string): AgentSkill {
  const key = name.trim().toLowerCase()
  const hit =
    skills.find((s) => s.name.toLowerCase() === key) ??
    skills.find((s) => basename(s.dir).toLowerCase() === key) ??
    skills.find((s) => s.name.toLowerCase().includes(key) && key.length > 0)
  if (hit) return hit
  throw new Error(
    `No skill named "${name}". Available skills: ${skills.map((s) => s.name).join(', ') || '(none)'}`
  )
}

/**
 * `skill`：读取某个技能的说明（默认 SKILL.md 本身）。
 *
 * 技能目录通常在工作区之外（用户级 / Claude 兼容目录），工作区的 read 够不着，
 * 所以单独给一个工具 —— 它的读写范围被限制在**已发现的技能目录**内。
 */
export function buildReadSkillTool(skills: AgentSkill[]): ToolSet {
  return {
    skill: tool({
      description:
        'Read a skill’s full instructions (the SKILL.md body). The system prompt lists available skills and their purposes. When a task relates to a skill, read its instructions before acting and follow them. Use the optional file parameter to read other files inside the skill directory (for example references/xxx.md or scripts/xxx.mjs).',
      parameters: z.object({
        name: z.string().describe('Skill name (as listed in the system prompt)'),
        file: z
          .string()
          .optional()
          .describe('Relative path inside the skill directory; defaults to SKILL.md')
      }),
      execute: async ({ name, file }) => {
        const skill = findSkill(skills, name)
        const abs = file ? resolveInside(skill.dir, file) : skill.file
        let content: string
        try {
          content = await readSkillText(abs)
        } catch (err) {
          if (file) {
            throw new Error(
              `Failed to read skill file (${file}): ${err instanceof Error ? err.message : String(err)}`
            )
          }
          throw err
        }

        const entries = await listSkillEntries(skill.dir)
        const header = [
          `Skill: ${skill.name}`,
          `Purpose: ${skill.description}`,
          `Directory: ${skill.dir}`,
          entries.length ? `Directory contents: ${entries.join(', ')}` : '',
          file
            ? `(Contents of skill file ${file} follow.)`
            : '(Full SKILL.md content follows. Follow its instructions.)'
        ]
          .filter(Boolean)
          .join('\n')
        return `${header}\n\n${content}`
      }
    })
  }
}

/**
 * 系统提示词里的技能段落：只列名称 + 描述，正文交给 `skill` 按需加载。
 * 没有技能时返回空串（调用方直接拼接即可）。
 */
export function buildSkillsPromptSection(skills: AgentSkill[]): string {
  if (skills.length === 0) return ''
  return [
    '## Available skills',
    'The user installed skills on this machine. Each skill is a step-by-step guide (possibly with scripts and references):',
    ...skills.map((skill) => `- ${skill.name}: ${skill.description}`),
    'Conventions:',
    '- When a task relates to a skill, **first call skill to read its full instructions, then follow them strictly**; do not guess from the name;',
    '- Read scripts/references mentioned by a skill with skill’s file parameter, or run them via run_command with an absolute path;',
    '- Do not mention skills unrelated to the current task and do not list them in the reply.'
  ].join('\n')
}
