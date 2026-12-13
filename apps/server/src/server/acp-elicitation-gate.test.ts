/**
 * 防回归：ACP elicitation 的 form schema 必须映射成现成的提问卡，答复必须回填成
 * agent 认得的 `accept.content`。能力广告由协议层测试覆盖，这里只钉住双向映射：
 * 题 id 用 property 名（content 的 key 才有处可去）、enum/oneOf/multi-select 不丢。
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
          { label: 'conservative' },
          { label: 'balanced' },
          { label: 'aggressive' }
        ],
        multiSelect: false
      },
      {
        id: 'extras',
        question: '额外项',
        header: '额外项',
        options: [{ label: 'tests' }, { label: 'docs' }],
        multiSelect: true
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
      { label: 'PostgreSQL', description: '带 pgvector' },
      { label: 'MySQL' }
    ])
    expect(followup?.questions[0].multiSelect).toBe(false)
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

  it('单选回标量、多选回数组；「其他」优先于预设项；空答案不占位', () => {
    const answer: AskFollowupAnswer = {
      answers: [
        { id: 'strategy', question: '', selected: ['balanced', 'aggressive'] },
        { id: 'extras', question: '', selected: ['tests'], other: 'lint' },
        { id: 'ignored', question: '', selected: [] }
      ]
    }
    expect(followupAnswerToElicitationContent(answer, questions)).toEqual({
      strategy: 'balanced',
      extras: ['lint']
    })
  })
})
