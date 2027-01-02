/**
 * 技能设置开关与清单接口的 API DTO。
 * 类型真源在本包，前端一律 `import type` 引用。
 */
import type { SkillListResult } from './types'

export interface SkillToggleInput {
  /** 被停用的技能 id 列表（全量覆盖） */
  disabled: string[];
}

/** 技能接口返回：与桌面端 `skills:list` 同构 */
export type SkillsResponse = SkillListResult;
