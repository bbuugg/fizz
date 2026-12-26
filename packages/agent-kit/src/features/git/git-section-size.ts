export type GitSectionId = 'changes' | 'history' | 'stashes'
export type SectionWeights = Record<GitSectionId, number>

export function resizeSections(weights: SectionWeights, above: GitSectionId, below: GitSectionId, bodyHeight: number, delta: number): SectionWeights {
  if (bodyHeight <= 0) return weights
  const total = weights[above] + weights[below]
  // 为两边各留至少一行正文；极矮时允许均分。标题不参与分配。
  const min = Math.min(0.5, 28 / bodyHeight)
  const fraction = Math.max(min, Math.min(1 - min, weights[above] / total + delta / bodyHeight))
  return { ...weights, [above]: total * fraction, [below]: total * (1 - fraction) }
}
