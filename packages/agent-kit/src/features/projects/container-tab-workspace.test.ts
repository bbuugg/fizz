/** 防回归：新会话在发送前就必须按自己的草稿项目过容器门，不能等建成会话才拦。 */
import { describe, expect, it } from 'vitest'
import { containerWorkspaceOfTab } from './container-tab-workspace'

const conversations = [{ id: 'conversation', workspaceId: 'existing-project' }]

describe('容器门的标签工作区', () => {
  it('新会话使用本标签草稿选择的项目，发送前就能检查容器', () => {
    expect(containerWorkspaceOfTab(null, conversations, 'container-project')).toBe('container-project')
  })

  it('两个草稿各查自己的项目，不随焦点串台', () => {
    expect(containerWorkspaceOfTab(null, conversations, 'project-a')).toBe('project-a')
    expect(containerWorkspaceOfTab(null, conversations, 'project-b')).toBe('project-b')
  })

  it('已建会话仍以会话归属为准，不回落到草稿或其他项目', () => {
    expect(containerWorkspaceOfTab('conversation', conversations, 'draft-project')).toBe('existing-project')
    expect(containerWorkspaceOfTab('missing', conversations, 'draft-project')).toBeNull()
  })

  it('未选项目的草稿与非会话工具标签不受容器门影响', () => {
    expect(containerWorkspaceOfTab(null, conversations, null)).toBeNull()
    expect(containerWorkspaceOfTab(null, conversations, undefined)).toBeNull()
    expect(containerWorkspaceOfTab(undefined, conversations, 'container-project')).toBeNull()
  })
})
