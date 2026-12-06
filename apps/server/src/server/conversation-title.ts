/**
 * 会话标题的**调度**（服务端）：首轮自动命名。
 *
 * 分工：`@fizz/agent` 的 `conversation-title.ts` 只负责「怎么问模型、怎么清洗」，
 * 这里负责「什么时候问、用哪档模型、写回前怎么防覆盖」。
 *
 * 三条硬口径：
 * 1. **落盘先截断、后台再润色**：`beginTurnUserMessage` 已经把首条消息的截断文本写进
 *    标题（立刻有名字），这里生成完只覆盖它 —— 所以会话从「新会话」直接变成截断名，
 *    再变成模型名，没有空窗。
 * 2. **写入不 bump `updatedAt`**：标题是晚到几百毫秒的润色，不该让会话跳到列表顶部
 *    （`renameConversation(..., { touch: false })`）。
 * 3. **只覆盖仍是占位标题的会话**：用户在这几百毫秒里手改了名，就不能被后台结果盖掉；
 *    生成期间又发了消息 / 换了模型也不重排（同一会话同时只排一次）。
 * 4. **标题生成模型没选就整个不跑**：设置里那一项就是开关，内置 / ACP 会话同一口径；
 *    不发请求、不回落会话自己的模型。
 *
 * 失败一律只记日志：这是锦上添花的后台请求，绝不能因为它让一轮对话失败或者弹出报错。
 */
import { generateConversationTitle, resolveModel } from '@fizz/agent'
import { withModelApiStyle } from '@fizz/contracts/types'
import type { AiModelConfig } from '@fizz/contracts/types'
import { domain } from './state'

/** 同一会话同时只排一次（也防重复排程） */
const inFlight = new Set<string>()

/**
 * 解析「用哪档模型起名」：**只认设置里的标题生成模型**。
 *
 * 没选 = 标题生成整体关闭，**不回落**会话自己的模型 / 这一轮在用的模型（用户明确要求：
 * 这是独立开关，不是「可选覆盖」）。ACP 会话也一样 —— 选了这项它才起名。
 *
 * 设置指向的配置被删了同样按「没选」处理（设置页会提示重选）：不做隐式模型回退，
 * 否则用户以为已经关掉 / 换掉的那档模型其实还在后台悄悄花钱。
 */
function resolveTitleModel(): AiModelConfig | null {
  const setting = domain.getConversationTitleModel()
  if (!setting) return null
  try {
    return domain.resolveModelConfig(setting.configId, setting.modelId)
  } catch (err) {
    // 留在日志里，别让「设了但一直不起名」变成查不出来的沉默
    console.warn('[server] 会话标题模型不可用，跳过自动命名：', err)
    return null
  }
}

function isGenerating(conversationId: string): boolean {
  return inFlight.has(conversationId)
}

export interface AutoConversationTitleInput {
  conversationId: string
  /** 首轮落盘时写下的占位标题（截断文本）：完成时只有标题仍是它才覆盖 */
  placeholder: string
  /** 这一轮的用户文本与附件名（比回读会话更准：消息可能刚被插话改过） */
  userText?: string
  fileNames?: string[]
}

/**
 * 首轮写完用户消息后调一次：**不 await、不抛**。
 *
 * 调用点已经保证「这是本会话的第一条真实用户消息」（`beginTurnUserMessage` 只在
 * `messages.length === 0` 时返回标题），所以这里不再判重。
 */
export function scheduleConversationTitle(input: AutoConversationTitleInput): void {
  const { conversationId } = input
  if (isGenerating(conversationId)) return
  inFlight.add(conversationId)
  void runAutoTitle(input).finally(() => {
    inFlight.delete(conversationId)
  })
}

async function runAutoTitle(input: AutoConversationTitleInput): Promise<void> {
  try {
    // 请求发出前再确认一次：这一步之前用户可能已经改过名
    const before = domain.getConversation(input.conversationId)
    if (!before || before.title !== input.placeholder) return

    // 没选标题生成模型 / 选的配置已失效 → 静默跳过（不回落这一轮的模型）
    const modelConfig = resolveTitleModel()
    if (!modelConfig) return
    const title = await generateConversationTitle({
      model: resolveModel(withModelApiStyle(modelConfig)),
      ...(input.userText ? { userText: input.userText } : {}),
      ...(input.fileNames && input.fileNames.length > 0 ? { fileNames: input.fileNames } : {})
    })
    if (!title || title === input.placeholder) return

    // 生成期间可能已经改名 / 会话被删：只在标题仍是占位值时写
    const latest = domain.getConversation(input.conversationId)
    if (!latest || latest.title !== input.placeholder) return
    domain.renameConversation(latest.id, title, { touch: false })
  } catch (err) {
    console.error('[server] 自动命名会话失败：', err)
  }
}
