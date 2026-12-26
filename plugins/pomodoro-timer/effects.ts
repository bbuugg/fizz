/** 短促的气泡和铃铛音效。首次点击时解锁 Web Audio，不读取外部音频。 */
export function createEffects() {
  let context: AudioContext | undefined
  function stop() {
    if (context) void context.close().catch(() => {})
    context = undefined
  }
  function play(effect: 'start' | 'pause' | 'done' | 'reset') {
    try {
      const audio = context ??= new AudioContext()
      if (audio.state === 'suspended') void audio.resume().catch(() => {})
      const at = audio.currentTime
      function tone(delay: number, from: number, to: number, duration: number, level: number) {
        const osc = audio.createOscillator(), gain = audio.createGain()
        const start = at + delay
        osc.frequency.setValueAtTime(from, start)
        osc.frequency.exponentialRampToValueAtTime(to, start + duration * .7)
        gain.gain.setValueAtTime(0, start)
        gain.gain.linearRampToValueAtTime(level, start + .009)
        gain.gain.exponentialRampToValueAtTime(.0001, start + duration)
        osc.connect(gain).connect(audio.destination)
        osc.start(start); osc.stop(start + duration)
      }
      if (effect === 'done') {
        for (const delay of [0, .36]) {
          tone(delay, 940, 935, 1.1, .16)
          tone(delay, 2150, 2110, .42, .045)
        }
      } else if (effect === 'start') tone(0, 370, 1150, .22, .14)
      else if (effect === 'pause') tone(0, 720, 290, .19, .12)
      else tone(0, 520, 410, .09, .09)
    } catch { /* 不支持音频时保留完整倒计时与视觉提醒 */ }
  }
  return { play, stop }
}
