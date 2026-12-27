/** 防止语音临时文本游离于反馈区、快速识别没有操作入口，以及禁用状态下误开录音。布局用静态自检，不模拟浏览器像素。 */
import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { UseVoiceCaptureResult } from '@fizz/agent-kit/shared/hooks/useVoiceCapture'
import { idleCapture } from '@fizz/agent-kit/shared/lib/voice-adapters/capture-queue'
import { VoiceStatus } from './VoiceStatus'

vi.mock('@fizz/agent-kit/shared/lib/language', () => ({
  useT: () => (text: string, args?: Record<string, unknown>) => text.replace(/\{(\w+)\}/g, (_, key) => String(args?.[key] ?? ''))
}))

function render(overrides: Partial<UseVoiceCaptureResult> = {}, disabled = false) {
  const voice: UseVoiceCaptureResult = {
    ...idleCapture, supported: true, listening: false, processing: false, showSpinner: false,
    busy: () => false, start: () => true, stop: () => {}, cancel: () => {}, engine: 'browser', ...overrides
  }
  return renderToStaticMarkup(<VoiceStatus voice={voice} disabled={disabled} />)
}

describe('VoiceStatus', () => {
  it('空闲不保留空白反馈区', () => {
    expect(render()).toBe('')
  })

  it('临时文字在语音反馈区内部展示', () => {
    const html = render({ phase: 'listening', listening: true, interim: '这是一段临时识别文字' })
    expect(html).toContain('正在聆听…')
    expect(html).toContain('这是一段临时识别文字')
    expect(html).toContain('停止录音')
  })

  it('识别中即使旋转动画尚未显示，也能继续录音', () => {
    const html = render({ phase: 'processing', pendingCount: 1, processingSince: Date.now() })
    expect(html).toContain('正在识别语音…')
    expect(html).toContain('继续录音')
  })

  it('录音和识别并行时同时呈现主状态与排队数', () => {
    const html = render({ phase: 'listening', listening: true, pendingCount: 2, processingSince: Date.now(), showSpinner: true })
    expect(html).toContain('正在聆听…')
    expect(html).toContain('识别中：2 段')
    expect(html).not.toContain('继续录音')
  })

  it('禁用期间不允许继续开启录音', () => {
    const html = render({ phase: 'processing', pendingCount: 1 }, true)
    expect(html).toMatch(/<button[^>]*disabled=""/)
  })

  it('主输入禁用时仍能停止已经开启的录音', () => {
    const html = render({ phase: 'listening', listening: true }, true)
    expect(html).toContain('停止录音')
    expect(html).not.toContain('disabled=""')
  })
})
