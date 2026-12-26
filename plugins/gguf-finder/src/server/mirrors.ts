import type { MirrorBase } from '../shared/types'

const HF_MIRROR: MirrorBase = 'https://hf-mirror.com'
const MODELSCOPE: MirrorBase = 'https://modelscope.cn'
const HF_OFFICIAL: MirrorBase = 'https://huggingface.co'
const HF_SHORT: MirrorBase = 'https://hf.co'

/**
 * 文件树 / README 的源候选顺序：先用户选择的源，失败后优先切到国内可用的另一家
 * （ModelScope 会按需镜像 Hugging Face 仓库，直链可用），最后才尝试官方源。
 */
export function buildResponseMirror(requested: MirrorBase): MirrorBase[] {
  let order: MirrorBase[]
  if (requested === MODELSCOPE) {
    order = [MODELSCOPE, HF_MIRROR, HF_OFFICIAL]
  } else if (requested === HF_MIRROR) {
    order = [HF_MIRROR, MODELSCOPE, HF_OFFICIAL]
  } else if (requested === HF_OFFICIAL) {
    order = [HF_OFFICIAL, HF_MIRROR, MODELSCOPE]
  } else {
    order = [HF_SHORT, HF_MIRROR, MODELSCOPE, HF_OFFICIAL]
  }
  const seen = new Set<MirrorBase>()
  return order.filter((base) => {
    if (seen.has(base)) return false
    seen.add(base)
    return true
  })
}
