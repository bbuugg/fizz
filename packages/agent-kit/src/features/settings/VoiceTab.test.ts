/** 防回归：识别服务 / 识别语言是单选行内弹出层，不再跳二级页面。 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = readFileSync(new URL('./VoiceTab.tsx', import.meta.url), 'utf8')
const choicePopover = readFileSync(new URL('../../../../ui/src/settings-choice-popover.tsx', import.meta.url), 'utf8')

describe('语音设置的单选弹出层', () => {
  it('识别服务与识别语言使用带勾选的弹出菜单', () => {
    expect(source).toContain('<SettingsChoicePopover')
    expect(choicePopover).toContain('role="listbox"')
    expect(choicePopover).toContain('aria-selected={selected}')
    expect(choicePopover).toContain('<Check aria-hidden')
  })

  it('麦克风子页是上方演示动画 + 下方配置卡片', () => {
    expect(source).toContain('fizz-voice-demo')
    expect(source).toContain('rounded-3xl')
    expect(source).toContain("import '@fizz/agent-kit/features/settings/voice-mic-demo.css'")
  })

  it('不再为识别服务和识别语言压入更深页面', () => {
    expect(source).not.toContain("openSubpage('provider'")
    expect(source).not.toContain("openSubpage('language'")
    expect(source).not.toContain("subpage === 'provider'")
    expect(source).not.toContain("subpage === 'language'")
  })
})
