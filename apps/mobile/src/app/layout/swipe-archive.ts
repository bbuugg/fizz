/** 归档手势分开视觉阈值和提交阈值；零宽度 / 回弹不能触发归档。 */
export function archiveSwipeProgress(offset: number, width: number) {
  const progress = width > 0 ? Math.max(0, Math.min(1, offset / width)) : 0
  return { ready: progress >= 0.28, commit: progress >= 0.55 }
}
