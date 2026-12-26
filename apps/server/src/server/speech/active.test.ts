/** 防止重挂单个插件时连带中断其他插件的语音识别和合成。 */
import { expect, it, vi } from 'vitest'
import { registerActiveSpeechSession, cancelAllActiveSpeechSessions } from './active'
import { registerActiveTtsRequest, cancelAllActiveTtsRequests } from '../tts/active'

it('按插件取消后，其余请求仍保留到全局清理', async () => {
  const a = { pluginId: 'a', cancel: vi.fn() }
  const b = { pluginId: 'b', cancel: vi.fn() }
  for (const item of [a, b]) {
    registerActiveSpeechSession(item)
    registerActiveTtsRequest(item)
  }
  await cancelAllActiveSpeechSessions('changed', 'a')
  await cancelAllActiveTtsRequests('changed', 'a')
  expect(a.cancel).toHaveBeenCalledTimes(2)
  expect(b.cancel).not.toHaveBeenCalled()
  await cancelAllActiveSpeechSessions('shutdown')
  await cancelAllActiveTtsRequests('shutdown')
  expect(b.cancel).toHaveBeenCalledTimes(2)
  expect(a.cancel).toHaveBeenCalledTimes(2)
})
