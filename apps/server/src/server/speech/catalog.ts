/**
 * 语音模型目录：可下载的 GGUF 模型 + Silero 静音检测模型 + 平台支持判定。
 *
 * 目录是**手写的常量表**，不是「去 HuggingFace 现拉一份清单」：
 * - 只有校验过 sha256 的模型才敢放进来自动下载（错一个字节，推理会崩在原生层）；
 * - 清单里还要写清「这个模型支不支持流式 / 翻译 / 哪些语言」，那些是产品决策，
 *   不是仓库元数据。
 *
 * 模型来自 `handy-computer/*` 的 GGUF 转换（transcribe.cpp 的官方模型集合，
 * 许可证逐条标在 `license` 里 —— CC-BY / Apache / other，随包不重新分发，只在用户点了
 * 「下载」之后落到本机数据目录）。
 */
import type { SpeechModelInfo } from '@fizz/contracts'

/** 目录里的一个模型（静态定义） */
export interface SpeechModelDefinition {
  /** `组织/名字-版本`，同时是 HuggingFace 仓库 id */
  id: string
  /** HuggingFace 的固定 revision（**别用 main**：分支一动 sha256 就对不上） */
  revision: string
  name: string
  description: string
  filename: string
  /** 字节数（下载进度与「装没装」的判据都用它） */
  size: number
  sha256: string
  license: string
  languages: readonly string[]
  recommended: boolean
  supportsStreaming: boolean
  supportsLanguageDetection: boolean
  supportsTranslation: boolean
}

/**
 * 目录。默认推荐 **Nemotron Streaming 3.5**（支持中文 + 流式），
 * 英文听写用 Parakeet（更快更准但不支持中文），Whisper Medium 语言最全但慢。
 */
export const SPEECH_MODELS: readonly SpeechModelDefinition[] = [
  {
    id: 'handy-computer/nemotron-3.5-asr-streaming-0.6b-gguf',
    revision: '6d44e540bc31b0de1dbe174a3cea87f53a7f22fb',
    name: 'Nemotron Streaming 3.5',
    description: '支持中文等多语言，边说边出字（推荐）',
    filename: 'nemotron-3.5-asr-streaming-0.6b-Q8_0.gguf',
    size: 751_094_240,
    sha256: 'b94545b313b3223fda7b2857a52681da813935c2127643d1e9ff0c23d988089c',
    license: 'other',
    languages: [
      'en', 'es', 'fr', 'it', 'pt', 'nl', 'de', 'tr', 'ru', 'ar', 'hi', 'ja', 'ko',
      'vi', 'uk', 'pl', 'sv', 'cs', 'nb', 'da', 'bg', 'fi', 'hr', 'sk', 'zh', 'hu',
      'ro', 'et'
    ],
    recommended: true,
    supportsStreaming: true,
    supportsLanguageDetection: true,
    supportsTranslation: false
  },
  {
    id: 'handy-computer/parakeet-unified-en-0.6b-gguf',
    revision: '7e948f21b7bdbac698d3318db9d350f1096f3b6c',
    name: 'Parakeet Unified English 0.6B',
    description: '纯英文听写，速度最快、准确率最高',
    filename: 'parakeet-unified-en-0.6b-Q8_0.gguf',
    size: 731_357_568,
    sha256: '4b50b6dd862bf6e346929aaf4f5eaacec003bfa3f56462d6c874b41ef2f38795',
    license: 'cc-by-4.0',
    languages: ['en'],
    recommended: false,
    supportsStreaming: true,
    supportsLanguageDetection: false,
    supportsTranslation: false
  },
  {
    id: 'handy-computer/whisper-medium-gguf',
    revision: 'ec78f06fded51aa82cde751678b78f76f78c8b7f',
    name: 'Whisper Medium',
    description: '语言最全（99 种），支持翻译成英文，速度偏慢',
    filename: 'whisper-medium-Q8_0.gguf',
    size: 831_538_144,
    sha256: '09e6a65e7de377aa5b10bae24608bc6f8ca2ed04b3993ef10d4a02bcd9a82adf',
    license: 'apache-2.0',
    languages: [
      'af', 'am', 'ar', 'as', 'az', 'ba', 'be', 'bg', 'bn', 'bo', 'br', 'bs', 'ca', 'cs',
      'cy', 'da', 'de', 'el', 'en', 'es', 'et', 'eu', 'fa', 'fi', 'fo', 'fr', 'gl', 'gu',
      'haw', 'ha', 'he', 'hi', 'hr', 'ht', 'hu', 'hy', 'id', 'is', 'it', 'ja', 'jw', 'ka',
      'kk', 'km', 'kn', 'ko', 'la', 'lb', 'ln', 'lo', 'lt', 'lv', 'mg', 'mi', 'mk', 'ml',
      'mn', 'mr', 'ms', 'mt', 'my', 'ne', 'nl', 'nn', 'no', 'oc', 'pa', 'pl', 'ps', 'pt',
      'ro', 'ru', 'sa', 'sd', 'si', 'sk', 'sl', 'sn', 'so', 'sq', 'sr', 'su', 'sv', 'sw',
      'ta', 'te', 'tg', 'th', 'tk', 'tl', 'tr', 'tt', 'uk', 'ur', 'uz', 'vi', 'yi', 'yo',
      'zh'
    ],
    recommended: false,
    supportsStreaming: false,
    supportsLanguageDetection: true,
    supportsTranslation: true
  }
]

/**
 * Silero VAD（语音活动检测）：静音过滤与长音频切分都要它。
 *
 * 只有 1.2MB，但仍然**按需下载**（见 `fizz.agent.speechSilenceFilter` 默认关）：
 * 没开静音过滤的用户不该为它多等一次网络。
 */
export const SILERO_VAD: SpeechModelDefinition = {
  id: 'handy-computer/silero-vad-v6.2-gguf',
  revision: '97bbd75179f535e4708bccdf61e9278b8b60dfc7',
  name: 'Silero VAD v6.2',
  description: '语音活动检测：滤掉静音、把长录音切在停顿处',
  filename: 'silero-vad-v6.2-F32.gguf',
  size: 1_241_056,
  sha256: '0d871a800c420fdd5d1b17a3aea4296d1c39608f0ff4a9295eb76457eb1c88e6',
  license: 'MIT',
  languages: [],
  recommended: false,
  supportsStreaming: true,
  supportsLanguageDetection: false,
  supportsTranslation: false
}

/** 按 id 找目录项（认不出返回 null —— 路由层据此回 404） */
export function getSpeechModel(id: string): SpeechModelDefinition | null {
  return SPEECH_MODELS.find((model) => model.id === id) ?? null
}

/** 模型文件的下载地址（HuggingFace 的固定 revision） */
export function speechModelUrl(model: SpeechModelDefinition): string {
  return `https://huggingface.co/${model.id}/resolve/${model.revision}/${model.filename}`
}

/**
 * 这台机器的平台标识（`${platform}-${arch}`）。
 *
 * 与 `transcribe-cpp` 的预编译包一一对应：`darwin-arm64` / `darwin-x64` /
 * `win32-x64` / `linux-x64` / `linux-arm64`。
 */
export function speechPlatform(): string {
  return `${process.platform}-${process.arch}`
}

/**
 * 能不能在这台机器上跑本机转写。
 *
 * 只判**平台白名单**（预编译库的存在与否由加载时暴露，见 `service.ts` 的 status）：
 * 这里回答「值不值得给用户显示语音入口」，答 false 时设置页会直接把整个面板标成不可用。
 *
 * Linux 还要求 glibc（预编译包是 gnu 版）：musl（Alpine）上 dlopen 会失败 ——
 * 那种环境由加载失败那条路兜住，不在这里猜。
 */
export function isSpeechPlatformSupported(): boolean {
  return (
    process.platform === 'darwin' ||
    process.platform === 'win32' ||
    process.platform === 'linux'
  ) && (process.arch === 'x64' || process.arch === 'arm64')
}

/** 目录项 → 接口返回的模型视图（安装 / 下载 / 选中状态由调用方补） */
export function toModelInfo(
  model: SpeechModelDefinition,
  flags: Pick<SpeechModelInfo, 'installed' | 'selected' | 'download'>
): SpeechModelInfo {
  return {
    id: model.id,
    name: model.name,
    description: model.description,
    filename: model.filename,
    sizeBytes: model.size,
    sha256: model.sha256,
    license: model.license,
    languages: model.languages,
    streaming: model.supportsStreaming,
    translation: model.supportsTranslation,
    recommended: model.recommended,
    installed: flags.installed,
    selected: flags.selected,
    ...(flags.download ? { download: flags.download } : {})
  }
}
