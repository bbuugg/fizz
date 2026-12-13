/**
 * @fizz/skills 的领域类型：技能扫描结果、根目录信息与用户设置。
 * 类型真源在本包，前端一律 `import type` 引用。
 */

/**
 * 技能来源：
 * - `builtin`：**随产品分发**的内置技能根（`<仓库根/安装目录>/skills`，带 `builtin-skills.json`
 *   标记），对所有项目生效；启停与其他来源共用同一份全局设置；
 * - `workspace`：`<项目>/.fizz/skills`，只对该项目生效；
 * - `user`：`~/.fizz/skills`；`agents`：`~/.agents/skills`（跨智能体共享）；
 * - `custom`：用户在设置页手动添加的目录。
 *
 * ⚠️ **不再单独扫 `~/.claude/skills`**：那是 skills CLI 给 Claude Code 铺的一份软链目录
 * （每个技能链到 `~/.agents/skills/<name>`），扫它只会把同一批技能再列一遍。跨智能体共享
 * 目录已经覆盖了它们，用户真要指别处就走 `custom`。
 */
export type SkillSource = 'builtin' | 'workspace' | 'user' | 'agents' | 'custom'

/** 一个已发现的技能（磁盘就是唯一真源，这里只是扫描结果的投影） */
export interface SkillInfo {
  /** 技能 id：SKILL.md 的绝对路径（唯一、稳定；启停状态按它记） */
  id: string
  name: string
  description: string
  /** 技能目录绝对路径 */
  dir: string
  /** SKILL.md 绝对路径 */
  file: string
  source: SkillSource
  /** 来源根目录（设置页按它分组 / 打开） */
  root: string
}

/** 一个技能根目录的扫描情况（UI 用来显示「扫了哪些地方」） */
export interface SkillRootInfo {
  source: SkillSource
  dir: string
  /** 目录是否存在（不存在的目录不会自动创建） */
  exists: boolean
  /** 该根目录下发现多少个技能 */
  count: number
}

/** 技能的用户配置：启停 + 额外根目录（技能内容在磁盘上，这里只记用户的选择） */
export interface SkillSettings {
  /** 被停用的技能 id —— 默认全开，新加的技能自动生效 */
  disabled: string[]
  /** 额外技能根目录（绝对路径） */
  extraDirs: string[]
}

/** `skills:list` 的返回体：一次拿全，免得 UI 分几次请求 */
export interface SkillListResult {
  skills: SkillInfo[]
  roots: SkillRootInfo[]
  settings: SkillSettings
}

/**
 * 单个技能的 SKILL.md，**已解析**成「frontmatter 投影 + 正文」。
 *
 * 预览弹窗不再把磁盘原文整段丢给 Markdown 渲染：frontmatter 是给扫描器和模型看的元数据，
 * 直接平铺进正文会变成「name: xxx description: …」一大段（用户报过）。解析口径与技能清单
 * 同源（`parseSkillDoc`：块标量 / 折行都已展开），所以弹窗里的名字 / 描述与列表里看到的一致。
 */
export interface SkillDocResult {
  /** 技能 id（SKILL.md 的绝对路径，与 `SkillInfo.id` 同一份） */
  id: string
  /** SKILL.md 绝对路径 */
  file: string
  /** frontmatter 里的 name（没写就不给，界面退回扫描结果里的名字） */
  name?: string
  /** frontmatter 里的 description，完整未截断（列表里那份是截到 180 字的投影） */
  description?: string
  /** 剥掉 frontmatter 的正文 Markdown */
  body: string
}
