/**
 * 提示词注册表：`ctx.prompt` 的实体。**这是插件往系统提示词里插话的唯一入口。**
 *
 * 一个 section = 一段提示词，带 id（同名视为同一段，后写覆盖）与 priority。
 * 渲染顺序 = priority 升序、同序按注册先后 —— 所以内置的基础提示词用 priority 0
 * 注册在最前，插件想插在后面用更大的 priority。
 *
 * 正文可以是**静态字符串**，也可以是 `() => string | Promise<string>`：后者在 `render()`
 * 时才求值，用来放「每轮现读」的内容（如项目规则 `AGENTS.md`、当前分支、系统状态）。
 * 之所以不要求插件在 apply 里同步算好：apply 是同步的，而读文件 / 查状态都是异步的；
 * 逼插件 `readFileSync` 会把事件循环卡住，也没法走远端工作区。
 *
 * `render()` 用空行（`\n\n`）连接各段，空文本段直接跳过（便于插件「先注册、运行期
 * 再决定填不填内容」）。
 */
import { Service } from '../service'
import type { Context } from '../context'
import type { Dispose } from '../types'

/** 段落正文：静态文本，或渲染时求值的函数（可异步） */
export type PromptSectionText = string | (() => string | Promise<string>)

export interface PromptSection {
  id: string
  text: PromptSectionText
  priority: number
  source: string
}

export interface PromptSectionOptions {
  priority?: number
  source?: string
}

export class PromptService extends Service {
  private readonly _byId = new Map<string, PromptSection>()
  /** 首次出现的 id 顺序（决定同 priority 时的先后） */
  private readonly _order: string[] = []

  constructor(ctx: Context) {
    super(ctx)
  }

  get name(): string {
    return 'prompt'
  }

  /** 写入 / 覆盖一段提示词；返回 disposer（仅当这段还在时移除） */
  section(id: string, text: PromptSectionText, opts: PromptSectionOptions = {}): Dispose {
    const existed = this._byId.has(id)
    const sec: PromptSection = {
      id,
      text,
      priority: opts.priority ?? 0,
      source: opts.source ?? 'unknown'
    }
    this._byId.set(id, sec)
    if (!existed) this._order.push(id)
    return this.bind(() => {
      if (this._byId.get(id) === sec) {
        this._byId.delete(id)
        const i = this._order.indexOf(id)
        if (i >= 0) this._order.splice(i, 1)
      }
    })
  }

  remove(id: string): void {
    this._byId.delete(id)
    const i = this._order.indexOf(id)
    if (i >= 0) this._order.splice(i, 1)
  }

  /**
   * 按渲染顺序列出段落（函数段无法预判空，一律视为非空）。
   *
   * 只给「看看注册了什么」用；真正拼正文请用 `render()` —— 那里会把函数段求值再判空。
   */
  list(): PromptSection[] {
    return this.sorted().filter((s) => typeof s.text === 'function' || s.text.trim().length > 0)
  }

  /** 拼接成最终提示词正文（缺省空行分隔）；函数段在这里求值，返回空串的段被跳过 */
  async render(separator = '\n\n', sectionIds?: readonly string[]): Promise<string> {
    const allowed = sectionIds ? new Set(sectionIds) : undefined
    const parts: string[] = []
    for (const section of this.sorted()) {
      if (allowed && !allowed.has(section.id)) continue
      const text = typeof section.text === 'function' ? await section.text() : section.text
      if (text.trim().length > 0) parts.push(text)
    }
    return parts.join(separator)
  }

  private sorted(): PromptSection[] {
    const pos = new Map(this._order.map((id, i) => [id, i]))
    return [...this._byId.values()].sort(
      (a, b) => a.priority - b.priority || (pos.get(a.id) ?? 0) - (pos.get(b.id) ?? 0)
    )
  }
}
