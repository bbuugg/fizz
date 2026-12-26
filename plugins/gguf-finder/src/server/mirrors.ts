import type { MirrorBase } from '../shared/types'

const HF_MIRROR: MirrorBase = 'https://hf-mirror.com'
const HF_OFFICIAL: MirrorBase = 'https://huggingface.co'
const HF_SHORT: MirrorBase = 'https://hf.co'

/** 先尝试用户选择的源，失败时依次回退到 HF-Mirror / Hugging Face 官方源。 */
export function buildResponseMirror(requested: MirrorBase): MirrorBase[] {
  const order: MirrorBase[] =
    requested === 'https://modelscope.cn'
      ? ['https://modelscope.cn', HF_MIRROR, HF_OFFICIAL]
      : [requested, HF_MIRROR, HF_OFFICIAL]
  if (requested !== HF_SHORT) order.push(HF_SHORT)
  const seen = new Set<MirrorBase>()
  return order.filter((base) => {
    if (seen.has(base)) return false
    seen.add(base)
    return true
  })
}
