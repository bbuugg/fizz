/**
 * 工具卡抬头：标题、图标与停止能力都要看来源，防止 ACP 同名工具误用内置停止入口。
 *
 * ## 防的是什么
 *
 * 外部 Agent（ACP）常常不报工具名（落成占位名 `"tool"`），真正的信息在 `kind` 里。
 * 抬头文案早就按类别兜底了（「读取」/「编辑文件」……），但卡片图标只认工具名 ——
 * 于是出现「文字写『读取』、图标是扳手」。修法是把类别从抬头一路带到头部
 * （`toolCardHead` → `ToolCallCard` → `ToolHeader` → `toolHeadIcon` 的兜底档），
 * 这里钉住第一步：抬头必须**把类别一起交出来**，否则后面几跳拿不到它。
 * 流式编辑预览还必须只解一层 JSON；转义跨增量时不能闪出乱码或误改正文里的字面反斜杠。
 */
import { describe, expect, it } from 'vitest'
import type { AgentMessagePart } from '@fizz/workspace/message-types'
import {
  applyEvent,
  clipboardHtmlOf,
  isAwaitingApproval,
  isCommandRunning,
  isStoppableToolRunning,
  isBlankText,
  isBlankPart,
  isDuplicateToolErrorText,
  partialJsonString,
  streamingToolPreview,
  toolCardHead,
  toolDetailOf,
  toolLabel,
  toolState,
  type ToolCallPart
} from './parts'

const toolCall = (toolName: string, acpKind?: string): ToolCallPart =>
  ({
    type: 'tool-call',
    toolCallId: 'call-1',
    toolName,
    ...(acpKind ? { acpKind } : {}),
    input: {}
  }) as ToolCallPart

describe('单条停止按工具来源判断', () => {
  it.each(['run_command', 'web_fetch', 'agent-review'])('只有内置 %s 可单独停止', (name) => {
    const part = toolCall(name)
    expect(isStoppableToolRunning(part)).toBe(true)
    expect(isStoppableToolRunning({ ...part, toolAdapterId: 'acp:open_code' })).toBe(false)
    expect(isStoppableToolRunning(toolCall(name, 'execute'))).toBe(false)
  })

  it('外部同名命令不进入内置实时输出区', () => {
    const part = toolCall('run_command')
    expect(isCommandRunning({ ...part, toolAdapterId: 'builtin' })).toBe(true)
    expect(isCommandRunning({ ...part, toolAdapterId: 'acp:open_code' })).toBe(false)
  })
})

describe('partialJsonString · 流式正文只解一层 JSON', () => {
  it.each([
    '第一行\n\t第二行\r\n第三行',
    String.raw`const value = "a\nb"; const path = "C:\new\test";`,
    '引号 " 与反斜杠 \\，中文与 😀',
    '<script>not HTML</script>\n  保留缩进',
    '',
  ])('完整与未闭合正文都还原成原始内容：%j', (content) => {
    const raw = JSON.stringify({ new_string: content })
    expect(partialJsonString(raw, 'new_string')).toBe(content)
    expect(partialJsonString(raw.slice(0, -2), 'new_string')).toBe(content)
  })

  it('识别 Unicode 编码的换行、制表符与中文，但不递归解码正文里的转义', () => {
    expect(partialJsonString(String.raw`{"new_string":"a\u000ab\u0009\u4e2d\u6587`, 'new_string'))
      .toBe('a\nb\t中文')
    expect(partialJsonString(String.raw`{"new_string":"a\\nb`, 'new_string')).toBe(String.raw`a\nb`)
    expect(partialJsonString(String.raw`{"new_string":"\\u000a`, 'new_string')).toBe(String.raw`\u000a`)
  })

  it('在每个增量边界等待未完成的转义与代理对，不闪出半个字符', () => {
    const raw = String.raw`{"new_string":"a\n\u4e2d\ud83d\ude00\\n"}`
    const content = 'a\n中😀\\n'
    for (let end = raw.indexOf(':') + 2; end <= raw.length; end += 1) {
      const value = partialJsonString(raw.slice(0, end), 'new_string')
      expect(value).toBeDefined()
      expect(content.startsWith(value!)).toBe(true)
      expect(value).not.toMatch(/[\ud800-\udbff]$/)
    }
    expect(partialJsonString(raw, 'new_string')).toBe(content)
  })

  it('只定位顶层属性，不把旧正文、嵌套对象或普通字符串误认成字段', () => {
    expect(partialJsonString('{"old_string":"new_string","new_string":"a\\nb"}', 'new_string')).toBe('a\nb')
    expect(partialJsonString('{"meta":{"new_string":"wrong"},"new_string":"right"}', 'new_string')).toBe('right')
    expect(partialJsonString('{"old_string":"new_string"', 'new_string')).toBeUndefined()
    expect(partialJsonString('{"new_string":null}', 'new_string')).toBeUndefined()
    expect(partialJsonString('{"new_string" "wrong"}', 'new_string')).toBeUndefined()
  })
})

describe('streamingToolPreview · 编辑文件的流式正文', () => {
  it('只展示新正文并保留真实换行，不展示 JSON 外壳或旧正文', () => {
    const content = 'const value = "a\\nb";\n  下一行 😀'
    const raw = JSON.stringify({ file_path: 'src/a.ts', old_string: '不要显示旧正文', new_string: content })
    let parts: AgentMessagePart[] = []
    for (const chunk of raw) {
      parts = applyEvent(parts, {
        type: 'tool-call-delta', toolCallId: 'edit-1', toolName: 'edit',
        toolAdapterId: 'builtin', inputTextDelta: chunk,
      })
      const preview = streamingToolPreview(parts[0])
      if (preview?.text !== undefined) expect(content.startsWith(preview.text)).toBe(true)
    }
    expect(streamingToolPreview(parts[0])).toEqual({ detail: 'src/a.ts', text: content })
    expect((parts[0] as ToolCallPart).inputText).toBe(raw)
  })

  it('也预览写入正文，保留开头的换行与缩进', () => {
    expect(streamingToolPreview({
      ...toolCall('write'), toolAdapterId: 'builtin',
      inputText: String.raw`{"file_path":"a.ts","content":"\n  `,
    })).toEqual({ detail: 'a.ts', text: '\n  ' })
  })

  it('正式参数到达后结束流式预览，不再次解码已经解析的字符串', () => {
    const input = { file_path: 'a.ts', new_string: 'a\\nb\nnext' }
    const parts = applyEvent([], {
      type: 'tool-call', toolCallId: 'edit-1', toolName: 'edit', toolAdapterId: 'builtin', input,
    })
    expect(streamingToolPreview(parts[0])).toBeNull()
    expect((parts[0] as ToolCallPart).input).toEqual(input)
  })

  it('未知外部工具不猜正文 schema，也不尝试反复解码任意输出', () => {
    expect(streamingToolPreview({
      ...toolCall('edit', 'edit'), toolAdapterId: 'acp:custom',
      inputText: String.raw`{"new_string":"a\nb`,
    })).toBeNull()
  })
})

describe('toolCardHead · 类别随抬头一起出去', () => {
  it('ACP 工具（只有类别）：acpKind 原样带出', () => {
    expect(toolCardHead(toolCall('tool', 'read'), undefined).acpKind).toBe('read')
  })

  it('内置工具：没有类别就不凭空造一个', () => {
    expect(toolCardHead(toolCall('run_command'), undefined).acpKind).toBeUndefined()
  })

  it('插件工具声明的 label/icon：标题与图标一起带出', () => {
    const head = toolCardHead({
      ...toolCall('hello_world_greet'),
      toolLabel: '打个招呼',
      toolIcon: 'message'
    })
    expect(head.title).toBe('打个招呼')
    expect(head.toolIcon).toBe('message')
  })

  it('步骤标题（intent）仍优先于插件声明标题，插件标题退到明细', () => {
    const head = toolCardHead({
      ...toolCall('hello_world_greet'),
      label: '向用户问好',
      toolLabel: '打个招呼'
    })
    expect(head.title).toBe('向用户问好')
    expect(head.detail).toBe('打个招呼')
  })

  it('声明的 toolIcon 随流事件落到 part 上（tool-call-delta 与收口都保留）', () => {
    let parts = applyEvent([], {
      type: 'tool-call-delta',
      toolCallId: 'call-1',
      toolName: 'hello_world_greet',
      inputTextDelta: '{"name":',
      toolLabel: '打个招呼',
      toolIcon: 'message'
    })
    expect(parts[0]).toMatchObject({ toolLabel: '打个招呼', toolIcon: 'message' })
    parts = applyEvent(parts, {
      type: 'tool-call',
      toolCallId: 'call-1',
      toolName: 'hello_world_greet',
      input: { name: 'World' }
    })
    expect(parts[0]).toMatchObject({ toolLabel: '打个招呼', toolIcon: 'message' })
  })
})

describe('工具流式入参展示来源', () => {
  it('内置 read 的流式路径只使用内置 schema 字段', () => {
    const parts = applyEvent([], {
      type: 'tool-call-delta',
      toolCallId: 'call-1',
      toolName: 'read',
      toolAdapterId: 'builtin',
      inputTextDelta: '{"file_path":"src/app.ts"}'
    })
    expect(parts[0]).toMatchObject({
      type: 'tool-call',
      toolAdapterId: 'builtin'
    })
    expect(toolDetailOf(parts[0] as ToolCallPart)).toBe('src/app.ts')
  })

  it('未知 ACP 来源不会从同名工具的任意 path 字段推断明细', () => {
    const parts = applyEvent([], {
      type: 'tool-call-delta',
      toolCallId: 'call-1',
      toolName: 'read',
      toolAdapterId: 'acp:custom',
      inputTextDelta: '{"path":"src/app.ts"}'
    })
    expect(toolDetailOf(parts[0] as ToolCallPart)).toBeUndefined()
  })

  it('保留正文中看起来像工具路由的普通文本', () => {
    const parts = applyEvent([], {
      type: 'text-delta',
      delta: '说明文字：assistant to=read file_path=notes.txt'
    })
    expect(parts).toEqual([{ type: 'text', text: '说明文字：assistant to=read file_path=notes.txt' }])
  })
})

/**
 * 插件工具（待办清单 / MCP 渐进加载等）的标签与图标归插件注册元数据，
 * 宿主静态表不再硬编码这些工具名；没有元数据时按原名兜底。
 */
describe('插件工具名 · 宿主不再硬编码标签', () => {
  it('插件工具名没有宿主静态标签，元数据由事件 / part 携带', () => {
    expect(toolLabel('todowrite')).toBe('todowrite')
    expect(toolLabel('tool_search')).toBe('tool_search')
    const head = toolCardHead({
      ...toolCall('todowrite'),
      toolLabel: '更新待办清单',
      toolIcon: 'list'
    })
    expect(head.title).toBe('更新待办清单')
    expect(head.toolIcon).toBe('list')
  })

  it('toolPluginId 随流事件落到 part 上（delta 与收口都保留）', () => {
    let parts = applyEvent([], {
      type: 'tool-call-delta',
      toolCallId: 'call-1',
      toolName: 'todowrite',
      inputTextDelta: '{"todos":',
      toolPluginId: 'todowrite'
    })
    expect(parts[0]).toMatchObject({ toolPluginId: 'todowrite' })
    parts = applyEvent(parts, {
      type: 'tool-call',
      toolCallId: 'call-1',
      toolName: 'todowrite',
      input: { todos: [] }
    })
    expect(parts[0]).toMatchObject({ toolPluginId: 'todowrite' })
  })
})

/** 终端助手的四个客户端工具必须有中文名：漏一个，卡片标题就会是 `run_in_terminal`。 */
describe('终端助手工具名', () => {
  it('四个工具都有中文标签', () => {
    expect(toolLabel('run_in_terminal')).toBe('在终端执行')
    expect(toolLabel('read_terminal_output')).toBe('读取终端输出')
    expect(toolLabel('send_keys')).toBe('发送按键')
    expect(toolLabel('list_terminal_sessions')).toBe('列出终端会话')
  })
})

/**
 * 审批挂起期间的工具卡状态。
 *
 * 防的是：工具在等审批时还没有 output，`toolState` 会算成 `input-available`（执行中），
 * 卡片上那颗转圈和「命令运行中，暂无输出」都在说「命令已经在跑」。渲染层靠
 * `isAwaitingApproval` 把这档换成「等待审批」——这里钉住映射本身：只按审批表里的
 * `toolCallId` 命中，不误伤别的工具卡。
 */
describe('isAwaitingApproval · 审批挂起按 toolCallId 命中', () => {
  it('命中：同一 toolCallId 在审批表里', () => {
    const part = toolCall('run_command')
    // 它同时也是「会被误判成执行中」的那一档，这正是要修的前提
    expect(toolState(part).state).toBe('input-available')
    expect(isAwaitingApproval(part, new Set(['call-1']))).toBe(true)
  })

  it('未命中 / 没有审批现场：不误伤别的工具卡', () => {
    const part = toolCall('run_command')
    expect(isAwaitingApproval(part, new Set(['call-2']))).toBe(false)
    expect(isAwaitingApproval(part, undefined)).toBe(false)
  })

  it('非 tool-call：永远不是待审批', () => {
    const part = { type: 'text', text: 'hi' } as const
    expect(isAwaitingApproval(part, new Set(['call-1']))).toBe(false)
  })
})

/**
 * ACP 命令失败时，过程更新里的 content 文本和最终 rawOutput 可能是同一份错误正文。
 * 前者在直显内容里、后者在统一错误块里各渲染一次；这里防止相同错误被重复展示。
 */
describe('isDuplicateToolErrorText · ACP 错误正文去重', () => {
  it('识别与最终错误输出相同的过程文本，包括嵌套 rawOutput', () => {
    expect(isDuplicateToolErrorText('permission denied', 'permission denied')).toBe(true)
    expect(isDuplicateToolErrorText('permission denied', { content: 'permission denied' })).toBe(true)
  })

  it('不隐藏与错误输出不同的过程文本', () => {
    expect(isDuplicateToolErrorText('partial stdout', { error: 'command failed' })).toBe(false)
  })
})

/**
 * 防回归：只有零宽字符的文本 part 不能被当成「有正文」渲染。
 *
 * `'\u200b'.trim()` 还是它自己（零宽空格不算空白字符），于是这种 part 会渲染成一个空
 * `<p>`，并作为 MessageContent 的 flex 子项吃掉一个 gap —— 表现就是「工具条下面多出一段
 * 空白」（ACP 会话里实测出现过）。
 */
describe('isBlankText', () => {
  it('空白与零宽字符都算空', () => {
    expect(isBlankText('')).toBe(true)
    expect(isBlankText('\n\n  ')).toBe(true)
    expect(isBlankText('\u200b')).toBe(true)
    expect(isBlankText('\u200b\n\u200b')).toBe(true)
    expect(isBlankText('\ufeff')).toBe(true)
  })

  it('有真内容就不算空（零宽字符夹在正文里照常保留）', () => {
    expect(isBlankText('a')).toBe(false)
    expect(isBlankText('\u200b可\u200b')).toBe(false)
    expect(isBlankText(' 好的 ')).toBe(false)
  })
})

/**
 * 防回归：工具调用之间的**零宽文本 part** 必须被当成空，否则会打断连续工具调用的
 * stepgroup 分组 —— 一轮里全是工具调用时，用户看到的是被切成好几个折叠条。
 * ACP 会话在工具间吐 `\u200b`，而 `message-parts.tsx` 早先本地用 `!text.trim()` 判空，
 * 不认零宽，于是零宽 part 成了「可见正文」把两组工具切开。判空统一走这里。
 */
describe('isBlankPart · 零宽文本不算可見正文', () => {
  const textPart = (text: string): AgentMessagePart => ({ type: 'text', text })

  it('零宽 / 纯空白 text part 算空', () => {
    expect(isBlankPart(textPart('\u200b'))).toBe(true)
    expect(isBlankPart(textPart('\n\n  '))).toBe(true)
    expect(isBlankPart(textPart('\ufeff'))).toBe(true)
  })

  it('有内容的 text part 不算空', () => {
    expect(isBlankPart(textPart('hi'))).toBe(false)
    expect(isBlankPart(textPart('\u200b可\u200b'))).toBe(false)
  })

  it('非 text part（工具调用 / 思考）一律不算空文本', () => {
    expect(isBlankPart(toolCall('read'))).toBe(false)
    expect(isBlankPart({ type: 'reasoning', text: '' })).toBe(false)
  })
})

/**
 * 防回归：消息下方那颗「复制」只写纯文本，带图的消息复制完再粘进输入框就把图丢了。
 *
 * `clipboardHtmlOf` 负责把图按 `<img src>` 一起交出去（正文要转义、换行要留），
 * 粘贴侧再由 `clipboardImageUrls` 认出来重新挂成附件。
 */
describe('clipboardHtmlOf', () => {
  it('图片附件带 src，非图片附件不带；正文转义且保留换行', () => {
    expect(
      clipboardHtmlOf({
        id: 'm-1',
        role: 'user',
        createdAt: 1,
        parts: [
          { type: 'file', url: '/api/uploads/a.png', mediaType: 'image/png', name: 'a.png' },
          { type: 'file', url: '/api/uploads/b.pdf', mediaType: 'application/pdf', name: 'b.pdf' },
          { type: 'text', text: '看图 <b>别当真</b>\n第二行' }
        ]
      })
    ).toBe(
      '<p><img src="/api/uploads/a.png" alt="a.png"></p>' +
        '<p>看图 &lt;b&gt;别当真&lt;/b&gt;<br>第二行</p>'
    )
  })

  it('只有空白正文时不产出段落', () => {
    expect(
      clipboardHtmlOf({
        id: 'm-2',
        role: 'assistant',
        createdAt: 1,
        parts: [{ type: 'text', text: '\u200b\n' }]
      })
    ).toBe('')
  })
})

// 防回归：Pi 重试只撤销失败的单次请求，不得吞掉已完成的纯文本步骤或插话分段。
it('原生重试回滚到本次请求前，保留此前文本、工具和插话现场', () => {
  let parts: AgentMessagePart[] = [{ type: 'text', text: '已完成的分析' },
    { type: 'tool-call', toolCallId: 'done', toolName: 'read', input: {}, output: 'ok' }]
  const emit = (event: import('@fizz/agent/types').AgentStreamEvent) => {
    parts = applyEvent(parts, event)
  }
  emit({ type: 'request-start' })
  emit({ type: 'text-delta', delta: '失败输出' })
  emit({ type: 'tool-call-delta', toolCallId: 'pending', toolName: 'write', inputTextDelta: '{' })
  emit({ type: 'retry', attempt: 1, maxRetries: 2, message: '503', resume: true })
  expect(parts).toEqual([{ type: 'text', text: '已完成的分析' },
    { type: 'tool-call', toolCallId: 'done', toolName: 'read', input: {}, output: 'ok' }])
  emit({ type: 'request-start' })
  emit({ type: 'text-delta', delta: '成功的新回复' })
  emit({ type: 'request-start' })
  emit({ type: 'text-delta', delta: '再次失败' })
  emit({ type: 'retry', attempt: 1, maxRetries: 2, message: '503', resume: true })
  expect(parts.at(-1)).toEqual({ type: 'text', text: '成功的新回复' })
})

// 防回归：流里的 error 事件是通知（前端转 toast），不是对话内容，不得写进消息 parts。
it('错误事件不生成 ⚠️ 文本 part（错误只走 toast）', () => {
  let parts: AgentMessagePart[] = [{ type: 'text', text: '已生成的正文' }]
  parts = applyEvent(parts, { type: 'error', message: '未能压缩上下文，已保留原始历史。' })
  expect(parts).toEqual([{ type: 'text', text: '已生成的正文' }])
})


// 防回归：子智能体内部重试只回滚它自己的过程记录，父正文与进度摘要都要跟着回退。
it('子智能体嵌套 request-start / retry 回滚失败输出并保留之前步骤', () => {
  let parts: AgentMessagePart[] = []
  parts = applyEvent(parts, { type: 'text-delta', delta: '父正文' })
  parts = applyEvent(parts, { type: 'tool-call', toolCallId: 'p', toolName: 'agent-explorer', input: {} })
  parts = applyEvent(parts, {
    type: 'subagent-start', toolCallId: 'p', subagentId: 'explorer', task: '找入口'
  })
  const inner = (event: Extract<import('@fizz/agent/types').AgentStreamEvent, { type: 'subagent-event' }>['event']) => {
    parts = applyEvent(parts, { type: 'subagent-event', toolCallId: 'p', event })
  }
  inner({ type: 'text-delta', delta: '已完成步骤' })
  inner({ type: 'request-start' })
  inner({ type: 'text-delta', delta: '失败尝试' })
  inner({ type: 'tool-call', toolCallId: 'failed', toolName: 'read', input: {} })
  inner({ type: 'retry', attempt: 1, maxRetries: 2, message: '503', resume: true })
  expect(parts[0]).toEqual({ type: 'text', text: '父正文' })
  const card = parts[1]
  expect(card?.type).toBe('tool-call')
  if (card?.type === 'tool-call') {
    expect(card.delegation?.parts).toEqual([{ type: 'text', text: '已完成步骤' }])
    expect(card.subagentText).toBe('已完成步骤')
    expect(card.subagentTool).toBeUndefined()
    expect(card.subagentToolCount).toBe(0)
  }
})
