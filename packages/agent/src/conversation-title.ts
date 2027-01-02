/**
 * 会话标题的「模型命名」：把一段对话开头压成一个短标题。
 *
 * 为什么单独一层：会话标题有两个来源 —— 落盘时的**截断文本**（立刻有名字、离线也能用）
 * 与这里的**模型润色**（几百毫秒后覆盖）。两者都在服务端，但清洗 / 提示词属于「怎么问
 * 模型」的知识，跟编排无关，放 `@fizz/agent` 里可单测（node 环境，模型走 mock）。
 *
 * ⚠️ 模型**经常不听话**：回 JSON、包引号、带「标题：」前缀、写成两句。这里一律清洗成
 * 单行标题；清洗后为空就当没生成（返回 `undefined`），调用方保留截断标题即可 —— 宁可
 * 名字朴素，也不要把 `{"title": ""}` 这种东西写到侧栏上。
 */
import type { AiModelConfig } from '@fizz/workspace/model-settings'
import { completePiText } from './pi-completion'

/** Title limit in code points; long enough for concise titles in most languages. */
export const MAX_CONVERSATION_TITLE_CHARS = 60
/** 单条消息进提示词的上限：标题只需要开头那点信息 */
const MAX_MESSAGE_CHARS = 2000
/** 整个上下文进提示词的上限：别为了起名字把窗口吃出一次计费大请求 */
const MAX_CONTEXT_CHARS = 8000

const TITLE_SYSTEM_PROMPT = `You are a conversation title generator. Read the beginning of a conversation and give it a title.
Requirements:
1. Write the title in the language used in the conversation.
2. Keep it concise and specific (no more than 12 words); do not end it with a period.
3. Capture the task or topic rather than repeating the original wording; avoid vague words such as “help” or “question”.
4. Output only the title itself, without quotes, numbering, a prefix, or an explanation.`

/** 第一次就答非所问时的纠正提示：明确点出「你刚才在回话」，再问一次 */
const TITLE_RETRY_NOTE = `
5. ⚠️ Your previous response **answered the conversation** (or even asked a follow-up question); it was not a title. Output only one short title this time: do not explain, ask questions, request materials, or address the user.`

/**
 * 提示词的任务句与作答落点。
 *
 * 只有 system 指令不够：`prompt` 里是一段「用户：…」的转录，弱模型会把它当成一轮对话
 * 直接接着回话（实测：「还没有看到项目内容呢，方便把项目文件或代码贴给我看看吗？」）。
 * 所以任务句进 prompt 本身（离内容最近），末尾再给一个「【标题】」的落点 —— 模型顺着
 * 这个落点续写，比让它自己判断「现在该起名了」可靠得多。
 */
const TITLE_TASK =
  'Create a title for the beginning of the following conversation. Output only the title: do not answer questions, ask follow-up questions, request materials, or address the user.'
const TITLE_ANSWER_CUE = '[Title]'

export interface ConversationTitleSource {
  /** 用户侧内容：首轮就是这条消息 */
  userText?: string
  /** 助手侧内容（首轮触发时还没有回复，可以不给） */
  assistantText?: string
  /** 附件文件名：纯图片消息只有文件名能提供语义 */
  fileNames?: string[]
}

/** 按码点截断，避免把 emoji / 生僻字劈成半个代理对 */
function truncate(text: string, maxChars: number): string {
  const chars = [...text]
  return chars.length > maxChars ? chars.slice(0, maxChars).join('') : text
}

function tryParseJson(text: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(text)
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : undefined
  } catch {
    return undefined
  }
}

/** 去掉包裹的引号 / 书名号 / 反引号（模型爱给标题穿一层） */
function stripWrapped(value: string): string {
  return value
    .replace(/^[`"'“”‘’「」『』《》]+/u, '')
    .replace(/[`"'“”‘’「」『』《》]+$/u, '')
}

/**
 * 拆掉代码围栏、解出 JSON 里的 title，得到模型这次输出的**整段正文**（还没取首行）。
 * 清洗与「像不像回话」的判定都要先做这一步，两处口径必须一致。
 */
function extractText(raw: string): string {
  let text = raw.trim()
  if (!text) return ''
  // 整个输出被包在 ``` 里（模型以为自己在写代码块）
  const fenced = text.match(/^```[a-zA-Z]*\s*([\s\S]*?)\s*```$/)
  if (fenced?.[1]) text = fenced[1].trim()
  // 回了 JSON：{"title":"..."}，或 {"title":{"value":"..."}}
  if (text.startsWith('{')) {
    const parsed = tryParseJson(text)
    const value = parsed?.title ?? parsed?.name ?? parsed?.summary
    if (typeof value === 'string') text = value
    else if (value && typeof value === 'object' && typeof (value as { value?: unknown }).value === 'string') {
      text = (value as { value: string }).value
    }
  }
  return text.trim()
}

/** 第一条有内容的行：后面跟着解释、列表、空行都不算标题 */
function firstLine(text: string): string {
  return text.split(/\r?\n/).map((line) => line.trim()).find((line) => line.length > 0) ?? ''
}

/**
 * 这段输出像不像「在回话」而不是标题。只收高精度信号，宁缺毋滥：
 *
 * - **整段末尾**是问号（模型把用户的问题原样答回来 / 反问）；
 * - **整段末尾**是「吗 / 呢 / 吧」（中文口语问句；标题是名词性短语，不会用语气词收尾）；
 * - **首行开头**是道歉（「抱歉，我看不到项目文件」）。
 *
 * 末尾按**整段**判（不是首行）：回话常常写成两行（「还没有看到项目内容呢，」换行
 * 「方便把项目文件贴给我看看吗？」），只看首行会漏。
 *
 * ⚠️ 判定要**在去掉句末标点之前**做：清洗会把「？」当多余标点删掉，删完就再也认不出
 * 这是一句问话了（用户报的就是这个：标题变成了「…方便把项目文件贴给我看看吗」）。
 */
function isReply(raw: string): boolean {
  const text = extractText(raw)
  if (!text) return false
  const tail = text.replace(/\s+$/u, '')
  if (/(?:[?？]|[吗呢吧][。.!！~～…]*)$/u.test(tail)) return true
  return /^(?:抱歉|对不起|不好意思)/u.test(firstLine(text))
}

/** 模型的输出像不像「在回话」（供重问那一步判断该不该纠正，别再问一次空回复） */
export function looksLikeReply(raw: string): boolean {
  return isReply(raw)
}

/**
 * 把模型输出清洗成一条能直接落盘的标题。
 *
 * 处理顺序：拆围栏 / JSON 取 `title` → **回话式输出直接丢弃** → 第一行 →
 * 去 markdown 加粗与包裹引号 → 去「标题：」/「【标题】」前缀（去掉前缀后可能又露出
 * 引号，所以再去一次）→ 压空白 → 去尾句号 → 截断。清洗后为空返回 `undefined`。
 */
export function sanitizeConversationTitle(
  raw: string,
  maxChars: number = MAX_CONVERSATION_TITLE_CHARS
): string | undefined {
  // 答非所问就当没生成：保留截断标题（用户原话）远好于把一句回话挂到侧栏上
  if (isReply(raw)) return undefined
  let text = firstLine(extractText(raw))
  if (!text) return undefined

  // markdown 加粗 → 包裹引号 → 「标题：」/「【标题】」前缀 → 前缀后面可能又露出引号
  text = text.replace(/^\*\*(.+)\*\*$/u, '$1')
  text = stripWrapped(text)
  // 前缀必须带冒号或成对括号，否则「标题栏样式调整」这种正常标题会被啃掉开头
  text = text.replace(/^(?:【(?:会话)?标题】|(?:会话)?标题\s*[:：])\s*/u, '')
  text = text.replace(/^(?:thread\s+)?title\s*[:：]\s*/i, '')
  text = stripWrapped(text)
  text = text.replace(/\s+/g, ' ').trim()
  // 模型爱加的句末标点；标题不需要
  text = text.replace(/[。．.,，;；:：!！?？、~～]+$/u, '').trim()
  if (!text) return undefined

  const cut = truncate(text, maxChars).trim()
  return cut || undefined
}

/**
 * 组装命名请求。`prompt` 为空（没有任何可用内容）时调用方应跳过请求。
 *
 * 形状：**任务句 → 对话开头 → 作答落点**。内容仍以「用户：/ 助手：」
 * 分节（可读性最好），但外面套了一层任务框架，模型不会把它当聊天记录接着回话。
 */
export function buildConversationTitlePrompt(source: ConversationTitleSource): {
  system: string
  prompt: string
} {
  const sections: string[] = []
  const user = truncate(source.userText?.trim() ?? '', MAX_MESSAGE_CHARS)
  if (user) sections.push(`User:\n${user}`)
  const files = (source.fileNames ?? []).filter((name) => name.trim().length > 0)
  if (files.length > 0) sections.push(`Attachments: ${files.slice(0, 10).join(', ')}`)
  const assistant = truncate(source.assistantText?.trim() ?? '', MAX_MESSAGE_CHARS)
  if (assistant) sections.push(`Assistant:\n${assistant}`)

  // 一个字的正文都没有：不发请求（省一次计费，也别让模型对着空内容瞎编）
  if (sections.length === 0) return { system: TITLE_SYSTEM_PROMPT, prompt: '' }

  let body = sections.join('\n\n')
  if (body.length > MAX_CONTEXT_CHARS) {
    // 尾巴是助手那半段，先保用户与附件：截断后再补一句说明，让模型知道后面还有内容
    body = `${truncate(body, MAX_CONTEXT_CHARS)}\n(remaining content omitted)`
  }
  return {
    system: TITLE_SYSTEM_PROMPT,
    prompt: `Task: ${TITLE_TASK}\n\nConversation opening:\n${body}\n\n${TITLE_ANSWER_CUE}`
  }
}

/**
 * 让模型给会话起名。拿不到可用内容（没有文本也没有附件名）时不发请求，直接返回
 * `undefined` —— 省一次计费，也避免模型对着空内容瞎编。
 *
 * **像回话就纠正重问一次**：提示词已经是「任务 + 落点」的形状，弱模型偶尔仍会把
 * 「起名」当成「回话」（实测：「还没有看到项目内容呢，方便把项目文件贴给我看看吗？」）。
 * 明确点出「你刚才在回答对话、那不是标题」，第二次通常就只给标题了；还不行就返回
 * `undefined`，由调用方保留截断标题（用户原话），总比把一句回话挂到侧栏上强。
 * 输出预算包含思考 token，不能按标题的字数只给几十个 token。遇到 length 扩预算重问
 * 一次；仍截断 / 空正文时抛出可诊断错误，不能把「没有标题」静默当作成功。
 *
 * 失败（网络 / 鉴权 / 上游 5xx）**向上抛**：调用方是 fire-and-forget 的调度器，
 * 由它决定只记日志还是展示错误，这一层不吞异常。
 */
export async function generateConversationTitle(
  source: ConversationTitleSource & { model: AiModelConfig; abortSignal?: AbortSignal }
): Promise<string | undefined> {
  const { system, prompt } = buildConversationTitlePrompt(source)
  if (!prompt) return undefined
  const request = (systemPrompt: string, maxOutputTokens: number) =>
    completePiText({
      model: source.model,
      system: systemPrompt,
      prompt,
      // maxOutputTokens 包含思考；96 token 经常只够想、来不及输出标题。
      maxOutputTokens,
      // 不强设 temperature / 思考档：有些推理模型不接受采样参数或特定思考等级。
      ...(source.abortSignal ? { abortSignal: source.abortSignal } : {})
    })
  const first = await request(system, 2048)
  let result = first
  if (first.finishReason === 'length') {
    result = await request(system, 4096)
  } else if (looksLikeReply(first.text)) {
    result = await request(`${system}${TITLE_RETRY_NOTE}`, 2048)
  }
  if (result.finishReason === 'length') {
    throw new Error('标题生成的输出预算已耗尽（包含模型思考），未取得完整标题；请换用轻量标题模型')
  }
  if (!result.text.trim()) {
    throw new Error(`标题模型未返回标题正文（finishReason=${result.finishReason ?? 'unknown'}，outputTokens=${result.usage?.outputTokens ?? 'unknown'}）`)
  }
  return sanitizeConversationTitle(result.text)
}
