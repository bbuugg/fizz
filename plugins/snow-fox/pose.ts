export type Pose = 'idle' | 'pet' | 'eat' | 'paw' | 'ball' | 'sleep' | 'wake' | 'dance'
export type Action = Exclude<Pose, 'idle'>
export type Work = 'idle' | 'working' | 'approval' | 'finished'
export type WalkDirection = 'left' | 'right' | ''

/** 各互动姿态自动回到 idle 的时长（毫秒）；sleep 需要手动叫醒 */
export const poseTimes: Record<Exclude<Pose, 'idle' | 'sleep'>, number> = {
  pet: 1900,
  eat: 2200,
  ball: 2900,
  paw: 1700,
  wake: 1200,
  dance: 10000
}
