/** 主机脚本与脚本分组类型。 */

// ---------- 主机脚本（scripts）----------
//
// 一段可以「一键在某台主机上执行」的命令文本（照搬 dogi 的 scripts 功能）。
// **全局一份**（不按项目），集合 + 分组落服务端数据目录，
// 经 state-ws 全量快照推给渲染端。
//
// 脚本分组只有**一层**且不可嵌套（未分组恒在首位）——
// dogi 的脚本分组只承担「归类 + 排序」，不需要多级树。

/**
 * 一条保存的脚本。
 *
 * 执行方式：把 `content` 逐行写进目标主机的终端（转换见渲染端 `scriptToTerminalInput`），
 * 所以这里存的是**裸命令文本**，不掺任何转义。
 */
export interface ScriptEntry {
  id: string
  name: string
  /** 脚本正文（写进主机终端时按行回车） */
  content: string
  /** 可选说明（列表副标题 / 运行确认时展示） */
  description?: string
  /**
   * 所属分组；undefined = 未分组。
   * 只由 `arrangeScripts`（拖拽重排）改动 —— 普通的保存 / 编辑不要碰它，
   * 否则保存时会把脚本从分组里踢出去。
   */
  groupId?: string
  createdAt: number
  updatedAt: number
}

/** 脚本分组（**单层**，不可嵌套；只承担归类 + 排序） */
export interface ScriptGroup {
  id: string
  name: string
  createdAt: number
}

/** 新建 / 更新脚本的入参：不传 id = 新增；未带字段继承旧记录 */
export interface ScriptInput {
  id?: string
  name?: string
  content?: string
  description?: string
  groupId?: string
}

/** 新建 / 更新分组的入参：不传 id = 新增 */
export interface ScriptGroupInput {
  id?: string
  name: string
}

/**
 * 拖拽重排：数组顺序即显示顺序。
 * - `groupIds`：全部分组按目标顺序列出（数组顺序即分组显示顺序）；
 * - `scripts`：脚本按目标顺序列出，`groupId` 为最终归属（undefined = 未分组）。
 */
export interface ScriptArrangeInput {
  groupIds: string[]
  scripts: Array<{ id: string; groupId?: string }>
}

/** 分组与脚本同时变更时的返回（重排 / 删分组都会动两份数据） */
export interface ScriptsAndGroups {
  groups: ScriptGroup[]
  scripts: ScriptEntry[]
}
