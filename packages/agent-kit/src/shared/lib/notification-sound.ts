/** 会话音效。自动播放和试听共用同一个 AudioContext 和音量曲线。 */
import { normalizePref, type NOTIFY_STYLES, type NOTIFY_TIMINGS } from '@fizz/workspace/prefs'
import { readPref } from './prefs-sync'

export const SOUND_KEYS = {
  done: 'fizz.web.notifyDone',
  wait: 'fizz.web.notifyWait',
  error: 'fizz.web.notifyError'
} as const
export type SoundEvent = keyof typeof SOUND_KEYS
export type SoundStyle = (typeof NOTIFY_STYLES)[number]
export type SoundTiming = (typeof NOTIFY_TIMINGS)[number]
export interface SoundChoice {
  style: SoundStyle
  volume: number
  event: SoundEvent
}

export function chooseSound(event: SoundEvent | null, background: boolean, inView: boolean): SoundChoice | null {
  if (!event || readPref('fizz.web.notifySound') === '0' || readPref(SOUND_KEYS[event]) === '0') return null
  const timing = normalizePref('fizz.web.notifyTiming', readPref('fizz.web.notifyTiming'))
  if (!background && (timing === 'background' || (timing === 'unseen' && inView))) return null
  const volume = Number(normalizePref('fizz.web.notifyVolume', readPref('fizz.web.notifyVolume')))
  const style = normalizePref('fizz.web.notifyStyle', readPref('fizz.web.notifyStyle')) as SoundStyle
  return volume ? { style, volume, event } : null
}

let context: AudioContext | undefined

/** 只在真实手势里尝试解锁。浏览器禁止自动播放时，后台仍可让系统通知出声。 */
function unlock(): AudioContext | undefined {
  try {
    if (!context || context.state === 'closed') context = new AudioContext()
    if (context.state !== 'running') void context.resume().catch(() => {})
    return context
  } catch {
    return undefined
  }
}

export function listenForAudioUnlock(): () => void {
  function onGesture(): void {
    if (context?.state === 'running') return
    if (readPref('fizz.web.notify') !== '0' && readPref('fizz.web.notifySound') !== '0') unlock()
  }
  document.addEventListener('pointerup', onGesture, true)
  document.addEventListener('keydown', onGesture, true)
  return () => {
    document.removeEventListener('pointerup', onGesture, true)
    document.removeEventListener('keydown', onGesture, true)
  }
}

export function canPlaySound(): boolean {
  return context?.state === 'running'
}

/** 只保留一个本机文件。替换和删除都是单笔事务，失败时原音频仍可用。 */
function customFile(action: 'read' | 'delete' | File): Promise<File | null> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('fizz-notification-sound', 1)
    open.onupgradeneeded = () => open.result.createObjectStore('sounds')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction('sounds', action === 'read' ? 'readonly' : 'readwrite')
      const store = tx.objectStore('sounds')
      const request = action === 'read' ? store.get('custom')
        : action === 'delete' ? store.delete('custom') : store.put(action, 'custom')
      tx.oncomplete = () => resolve(request.result instanceof File ? request.result : null)
      tx.onabort = () => reject(tx.error)
      db.close()
    }
  })
}

export async function customSoundName(): Promise<string | null> {
  return (await customFile('read').catch(() => null))?.name ?? null
}

export async function saveCustomSound(file: File | null): Promise<'saved' | 'invalid' | 'unavailable'> {
  if (file) {
    if (!file.size || file.size > 1024 * 1024) return 'invalid'
    const audio = unlock()
    if (!audio) return 'unavailable'
    try {
      const buffer = await audio.decodeAudioData(await file.arrayBuffer())
      if (!(buffer.duration > 0 && buffer.duration <= 5)) return 'invalid'
    } catch {
      return 'invalid'
    }
  }
  try {
    await customFile(file ?? 'delete')
    return 'saved'
  } catch {
    return 'unavailable'
  }
}

// 完成上行，待办重复短促两声，错误下行。五套音色分别控制波形、音区、滑音、衰减与间距。
const notes = { done: [523, 784], wait: [659, 659], error: [392, 262] }
const voices = {
  glass:   { wave: 'sine',     pitch: 1.25, slide: 1,    duration: 0.45, gap: 0.13 },
  drop:    { wave: 'sine',     pitch: 1,    slide: 1.65, duration: 0.24, gap: 0.12 },
  wood:    { wave: 'triangle', pitch: 0.75, slide: 0.94, duration: 0.16, gap: 0.1 },
  digital: { wave: 'triangle', pitch: 1.5,  slide: 1,    duration: 0.21, gap: 0.16 },
  minimal: { wave: 'sine',     pitch: 0.85, slide: 1,    duration: 0.12, gap: 0.07 }
} as const

function synthesize(audio: AudioContext, output: GainNode, style: keyof typeof voices, event: SoundEvent): void {
  const voice = voices[style]
  const now = audio.currentTime
  notes[event].forEach((hz, index) => {
    const start = now + index * voice.gap
    const end = start + voice.duration
    const osc = audio.createOscillator()
    const gain = audio.createGain()
    osc.type = voice.wave
    osc.frequency.setValueAtTime(hz * voice.pitch, start)
    osc.frequency.exponentialRampToValueAtTime(hz * voice.pitch * voice.slide, start + 0.06)
    gain.gain.setValueAtTime(0, start)
    gain.gain.linearRampToValueAtTime(0.28, start + 0.008)
    gain.gain.exponentialRampToValueAtTime(0.0001, end)
    osc.connect(gain).connect(output)
    osc.start(start)
    osc.stop(end)
  })
}

let lastOutput: GainNode | undefined
let sequence = 0

/** 新试听打断旧音频。自定义文件只在本机，其他设备缺文件或无法解码时回落到轻盈。 */
export async function playSound({ style, volume, event }: SoundChoice, preview = false): Promise<boolean> {
  const audio = preview ? unlock() : context
  if (!audio || !volume || (!preview && audio.state !== 'running')) return false
  const current = ++sequence
  try {
    let buffer: AudioBuffer | undefined
    if (style === 'custom') {
      try {
        const file = await customFile('read')
        if (file) buffer = await audio.decodeAudioData(await file.arrayBuffer())
      } catch { /* 使用内置音色 */ }
    }
    if (sequence !== current) return false
    lastOutput?.disconnect()
    const output = audio.createGain()
    lastOutput = output
    output.gain.value = volume / 100
    output.connect(audio.destination)
    if (buffer) {
      const source = audio.createBufferSource()
      source.buffer = buffer
      source.connect(output)
      source.start(0, 0, 5)
    } else {
      synthesize(audio, output, style === 'custom' ? 'glass' : style, event)
    }
    return true
  } catch {
    return false
  }
}
