/**
 * 防回归：ACP elicitation 的 form schema 必须映射成现成的提问卡，答复必须回填成
 * agent 认得的 `accept.content`。能力广告由协议层测试覆盖，这里只钉住双向映射：
 * 题 id 用 property 名（content 的 key 才有处可去）、enum/oneOf/multi-select 不丢。
 * 同时防止显示标题代替 const 回传，以及填写补充后覆盖多选答案。
 */
import { describe, expect, it } from 'vitest'
import type { AcpElicitationRequest } from '@fizz/acp'
import type { AskFollowupAnswer } from '@fizz/contracts/types'
import {
  elicitationToFollowup,
  followupAnswerToElicitationContent
} from './acp-elicitation-gate'

const form = (schema: unknown): AcpElicitationRequest => ({
  mode: 'form',
  message: '怎么继续？',
  schema
})

describe('elicitationToFollowup', () => {
  it('固定选项不追加自由答案，独立文本补充保留为可选文本字段', () => {
    const followup = elicitationToFollowup(form({
      type: 'object',
      properties: {
        choice: { type: 'string', enum: ['A', 'B'] },
        notes: { type: 'string', title: '继续补充' }
      },
      required: ['choice']
    }), 'r')
    expect(followup?.questions[0]).toMatchObject({ id: 'choice', allowOther: false, optional: false })
    expect(followup?.questions[1]).toMatchObject({ id: 'notes', input: 'text', optional: true })
  })

  it('选项标题只用于显示，答复必须带回 const；选择和补充两个字段都保留', () => {
    const followup = elicitationToFollowup(form({
      type: 'object',
      properties: {
        choice: {
          type: 'string',
          oneOf: [{ const: 'implement', title: '开始实现' }, { const: 'discuss', title: '先讨论' }]
        },
        notes: { type: 'string', title: '继续补充' }
      }
    }), 'r')!
    const answer: AskFollowupAnswer = {
      answers: [
        { id: 'choice', question: '', selected: ['开始实现'] },
        { id: 'notes', question: '', selected: [], other: '保留现有接口' }
      ]
    }
    expect(followupAnswerToElicitationContent(answer, followup.questions)).toEqual({
      choice: 'implement', notes: '保留现有接口'
    })
  })

  it('property 名当题 id，enum 单选、array 多选，标题截断成短标签', () => {
    const followup = elicitationToFollowup(form({
      type: 'object',
      properties: {
        strategy: {
          type: 'string',
          title: '重构策略',
          description: '选一种做法',
          enum: ['conservative', 'balanced', 'aggressive']
        },
        extras: {
          type: 'array',
          title: '额外项',
          items: { type: 'string', enum: ['tests', 'docs'] }
        }
      },
      required: ['strategy']
    }), 'req-1')
    expect(followup).not.toBeNull()
    expect(followup?.title).toBe('怎么继续？')
    expect(followup?.requestId).toBe('req-1')
    expect(followup?.questions).toEqual([
      {
        id: 'strategy',
        question: '选一种做法',
        header: '重构策略',
        options: [
          { label: 'conservative', value: 'conservative' },
          { label: 'balanced', value: 'balanced' },
          { label: 'aggressive', value: 'aggressive' }
        ],
        multiSelect: false,
        allowOther: false,
        optional: false
      },
      {
        id: 'extras',
        question: '额外项',
        header: '额外项',
        options: [{ label: 'tests', value: 'tests' }, { label: 'docs', value: 'docs' }],
        multiSelect: true,
        allowOther: false,
        optional: true
      }
    ])
  })

  it('oneOf 用 title 标注选项，缺省 toolCallId 补占位（前端按它索引卡片）', () => {
    const followup = elicitationToFollowup(form({
      type: 'object',
      properties: {
        db: {
          type: 'string',
          oneOf: [
            { const: 'pg', title: 'PostgreSQL', description: '带 pgvector' },
            { const: 'mysql', title: 'MySQL' }
          ]
        }
      }
    }), 'req-2')
    expect(followup?.toolCallId).toMatch(/^elicitation-/)
    expect(followup?.questions[0].options).toEqual([
      { label: 'PostgreSQL', value: 'pg', description: '带 pgvector' },
      { label: 'MySQL', value: 'mysql' }
    ])
    expect(followup?.questions[0].multiSelect).toBe(false)
  })

  it('enumNames 的标题与值分开，多选仍回传所有协议值', () => {
    const followup = elicitationToFollowup(form({
      type: 'object',
      properties: {
        extras: {
          type: 'array',
          items: { type: 'string', enum: ['tests', 'docs'], enumNames: ['测试', '文档'] }
        }
      }
    }), 'r')!
    expect(followupAnswerToElicitationContent({ answers: [
      { id: 'extras', question: '', selected: ['测试', '文档'] }
    ] }, followup.questions)).toEqual({ extras: ['tests', 'docs'] })
  })

  it('没有可渲染的题目时不发空卡', () => {
    expect(elicitationToFollowup(form(undefined), 'r')).toBeNull()
    expect(elicitationToFollowup(form({ type: 'object' }), 'r')).toBeNull()
    expect(elicitationToFollowup(form({ type: 'object', properties: {} }), 'r')).toBeNull()
  })
})

describe('followupAnswerToElicitationContent', () => {
  const questions = [
    { id: 'strategy', question: '', header: '', options: [], multiSelect: false },
    { id: 'extras', question: '', header: '', options: [], multiSelect: true }
  ]

  it('单选回标量、多选回数组；多选补充不能覆盖预设项；空答案不占位', () => {
    const answer: AskFollowupAnswer = {
      answers: [
        { id: 'strategy', question: '', selected: ['balanced', 'aggressive'] },
        { id: 'extras', question: '', selected: ['tests'], other: 'lint' },
        { id: 'ignored', question: '', selected: [] }
      ]
    }
    expect(followupAnswerToElicitationContent(answer, questions)).toEqual({
      strategy: 'balanced',
      extras: ['tests', 'lint']
    })
  })
})
