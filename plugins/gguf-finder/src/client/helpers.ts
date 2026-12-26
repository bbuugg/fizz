import type { MirrorBase } from '../shared/types'

type Translate = (key: string, vars?: Record<string, string | number>) => string

const MIRROR_LABEL_KEYS: Record<MirrorBase, string> = {
  'https://hf-mirror.com': 'HF-Mirror（国内推荐）',
  'https://modelscope.cn': 'ModelScope（魔搭）',
  'https://huggingface.co': 'Hugging Face（官方）',
  'https://hf.co': 'HF.co（官方直连）'
}

const MIRROR_SHORT_LABELS: Record<MirrorBase, string> = {
  'https://hf-mirror.com': 'HF-Mirror',
  'https://modelscope.cn': 'ModelScope',
  'https://huggingface.co': 'Hugging Face',
  'https://hf.co': 'HF.co'
}

const PIPELINE_LABEL_KEYS: Record<string, string> = {
  'text-generation': '文本生成',
  'image-text-to-text': '图文问答',
  'any-to-any': '任意转任意',
  'image-to-text': '看图生文',
  'text-to-image': '文生图',
  'image-to-image': '图生图',
  'text-to-video': '文生视频',
  'text-to-speech': '语音合成',
  'automatic-speech-recognition': '语音识别',
  'feature-extraction': '文本向量'
}

export function mirrorLabel(t: Translate, base: MirrorBase): string {
  return t(MIRROR_LABEL_KEYS[base] ?? base)
}

export function mirrorShortLabel(base: MirrorBase): string {
  return MIRROR_SHORT_LABELS[base] ?? base
}

export function pipelineLabel(t: Translate, tag: string): string {
  const key = PIPELINE_LABEL_KEYS[tag]
  return key ? t(key) : tag
}

/** 复制文本：优先 Clipboard API，非安全上下文退回隐藏 textarea。 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // 权限被拒或非安全上下文时继续走兜底
  }
  try {
    if (typeof document === 'undefined') return false
    const textarea = document.createElement('textarea')
    textarea.value = text
    textarea.setAttribute('readonly', 'true')
    textarea.style.position = 'fixed'
    textarea.style.top = '-1000px'
    textarea.style.opacity = '0'
    document.body.appendChild(textarea)
    textarea.select()
    const ok = document.execCommand('copy')
    textarea.remove()
    return ok
  } catch {
    return false
  }
}
