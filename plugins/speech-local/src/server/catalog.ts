/** Fixed, hash-pinned model files. Model files are downloaded only after a user action. */
export interface LocalSpeechFile {
  path: string
  bytes: number
  sha256: string
}

interface LocalSpeechModelBase {
  id: string
  name: string
  description: string
  bytes: number
  license: string
  recommended: boolean
  languages: readonly string[]
  streaming: boolean
}

interface TranscribeCppModel extends LocalSpeechModelBase {
  engine: 'transcribe-cpp'
  filename: string
  url: string
  sha256: string
}

export type SherpaModelKind = 'zipformer2-ctc' | 'transducer'

export interface SherpaOnnxModel extends LocalSpeechModelBase {
  engine: 'sherpa-onnx'
  kind: SherpaModelKind
  repo: string
  revision: string
  tokensFile: string
  modelFile?: string
  encoderFile?: string
  decoderFile?: string
  joinerFile?: string
  files: readonly LocalSpeechFile[]
}

export type LocalSpeechModel = TranscribeCppModel | SherpaOnnxModel

const sumBytes = (files: readonly LocalSpeechFile[]): number =>
  files.reduce((sum, file) => sum + file.bytes, 0)

const ZH_CTC_FILES: readonly LocalSpeechFile[] = [
  {
    path: 'model.int8.onnx',
    bytes: 26342340,
    sha256: '68c9c943840f7d9cf3e8a4970ba50f404feb5277f611fa82b7e72267786fa84a'
  },
  {
    path: 'tokens.txt',
    bytes: 13366,
    sha256: '6fed8c6c248516f38e7faa19404b57413e8ce259f1cbc1fa4aebc86eac32fdfd'
  }
]

const ZH_TRANSDUCER_FILES: readonly LocalSpeechFile[] = [
  {
    path: 'decoder.onnx',
    bytes: 5165083,
    sha256: '06522ad63cec0fdf6809f4e1db9bb4f7d710c34582e3b35db62ac60eccafac7e'
  },
  {
    path: 'encoder.int8.onnx',
    bytes: 161141793,
    sha256: '5ac51e27981bb4dab01bb9be4958453ba50c3b61c063ddda0eab23fd3671aa4f'
  },
  {
    path: 'joiner.int8.onnx',
    bytes: 1033416,
    sha256: 'b34584dc6f561089e1d747fedebb3765f2caa72c927ef54d7ca55e5ae40a814b'
  },
  {
    path: 'tokens.txt',
    bytes: 20628,
    sha256: '6193c7ea1c96d0d9a1e9652789b40d13a8a913b434a5451e93158f5a09fd6652'
  }
]

const BILINGUAL_ZH_EN_FILES: readonly LocalSpeechFile[] = [
  {
    path: 'decoder-epoch-99-avg-1.int8.onnx',
    bytes: 13091040,
    sha256: '1a70c593d71e53f023f5f55b0b4cfff5055abb786ee3992e5f63dc2e273cc4fa'
  },
  {
    path: 'encoder-epoch-99-avg-1.int8.onnx',
    bytes: 181895032,
    sha256: '8fa764187a261844f859d7143ebaa563af5d10adfece4c18a8f414c88cba2a9b'
  },
  {
    path: 'joiner-epoch-99-avg-1.int8.onnx',
    bytes: 3228404,
    sha256: '1ed689c5ed19dbaa725d9d191bb4822b5f4855a39e1ffd28cbc1f340d25b2ee0'
  },
  {
    path: 'tokens.txt',
    bytes: 56317,
    sha256: 'a8e0e4ec53810e433789b54a5c0134a7eaa2ffca595a6334d54c00da858841d3'
  }
]

export const MODELS: readonly LocalSpeechModel[] = [
  {
    id: 'nemotron-3.5-asr-streaming-0.6b-q8',
    name: 'Nemotron Streaming 3.5 · Q8',
    description: '多语言（含中文），支持边说边出字；推荐',
    engine: 'transcribe-cpp',
    filename: 'nemotron-3.5-asr-streaming-0.6b-Q8_0.gguf',
    url: 'https://huggingface.co/handy-computer/nemotron-3.5-asr-streaming-0.6b-gguf/resolve/6d44e540bc31b0de1dbe174a3cea87f53a7f22fb/nemotron-3.5-asr-streaming-0.6b-Q8_0.gguf',
    bytes: 751094240,
    sha256: 'b94545b313b3223fda7b2857a52681da813935c2127643d1e9ff0c23d988089c',
    license: 'other',
    recommended: true,
    languages: ['en', 'es', 'fr', 'it', 'pt', 'nl', 'de', 'tr', 'ru', 'ar', 'hi', 'ja', 'ko', 'vi', 'uk', 'pl', 'sv', 'cs', 'nb', 'da', 'bg', 'fi', 'hr', 'sk', 'zh', 'hu', 'ro', 'et'],
    streaming: true
  },
  {
    id: 'whisper-medium-q8',
    name: 'Whisper Medium · Q8',
    description: '支持 99 种语言；资源占用较高、无实时中间结果',
    engine: 'transcribe-cpp',
    filename: 'whisper-medium-Q8_0.gguf',
    url: 'https://huggingface.co/handy-computer/whisper-medium-gguf/resolve/ec78f06fded51aa82cde751678b78f76f78c8b7f/whisper-medium-Q8_0.gguf',
    bytes: 831538144,
    sha256: '09e6a65e7de377aa5b10bae24608bc6f8ca2ed04b3993ef10d4a02bcd9a82adf',
    license: 'apache-2.0',
    recommended: false,
    languages: ['af', 'am', 'ar', 'as', 'az', 'ba', 'be', 'bg', 'bn', 'bo', 'br', 'bs', 'ca', 'cs', 'cy', 'da', 'de', 'el', 'en', 'es', 'et', 'eu', 'fa', 'fi', 'fo', 'fr', 'gl', 'gu', 'haw', 'ha', 'he', 'hi', 'hr', 'ht', 'hu', 'hy', 'id', 'is', 'it', 'ja', 'jw', 'ka', 'kk', 'km', 'kn', 'ko', 'la', 'lb', 'ln', 'lo', 'lt', 'lv', 'mg', 'mi', 'mk', 'ml', 'mn', 'mr', 'ms', 'mt', 'my', 'ne', 'nl', 'nn', 'no', 'oc', 'pa', 'pl', 'ps', 'pt', 'ro', 'ru', 'sa', 'sd', 'si', 'sk', 'sl', 'sn', 'so', 'sq', 'sr', 'su', 'sv', 'sw', 'ta', 'te', 'tg', 'th', 'tk', 'tl', 'tr', 'tt', 'uk', 'ur', 'uz', 'vi', 'yi', 'yo', 'zh'],
    streaming: false
  },
  {
    id: 'qwen3-asr-0.6b-q8',
    name: 'Qwen3-ASR 0.6B · Q8',
    description: '中文与方言准确率高，自动识别 30 种语言；无实时中间结果',
    engine: 'transcribe-cpp',
    filename: 'Qwen3-ASR-0.6B-Q8_0.gguf',
    url: 'https://huggingface.co/handy-computer/Qwen3-ASR-0.6B-gguf/resolve/7e7c69a577fa2725dfedbe34b5e999336e30a19b/Qwen3-ASR-0.6B-Q8_0.gguf',
    bytes: 850423456,
    sha256: 'f081b2d5e23bd669d92cc331d722a8a0681943b8e6f34b48996fd5c319b5acd8',
    license: 'apache-2.0',
    recommended: false,
    languages: ['zh', 'en', 'yue', 'ar', 'de', 'fr', 'es', 'pt', 'id', 'it', 'ko', 'ru', 'th', 'vi', 'ja', 'tr', 'hi', 'ms', 'nl', 'sv', 'da', 'fi', 'pl', 'cs', 'fil', 'fa', 'el', 'ro', 'hu', 'mk'],
    streaming: false
  },
  {
    id: 'qwen3-asr-1.7b-q8',
    name: 'Qwen3-ASR 1.7B · Q8',
    description: '精度更高，自动识别 30 种语言；体积与资源占用较大，无实时中间结果',
    engine: 'transcribe-cpp',
    filename: 'Qwen3-ASR-1.7B-Q8_0.gguf',
    url: 'https://huggingface.co/handy-computer/Qwen3-ASR-1.7B-gguf/resolve/0e0a596e3959c3f3f2ab7d443a5b6f0f4a4bba6f/Qwen3-ASR-1.7B-Q8_0.gguf',
    bytes: 2185030624,
    sha256: '9a0d81792dfea2d5f278b8a63deb3ea6e02139ce42c2301f32ea19c4f77526b7',
    license: 'apache-2.0',
    recommended: false,
    languages: ['zh', 'en', 'yue', 'ar', 'de', 'fr', 'es', 'pt', 'id', 'it', 'ko', 'ru', 'th', 'vi', 'ja', 'tr', 'hi', 'ms', 'nl', 'sv', 'da', 'fi', 'pl', 'cs', 'fil', 'fa', 'el', 'ro', 'hu', 'mk'],
    streaming: false
  },
  {
    id: 'fun-asr-nano-2512-q8',
    name: 'Fun-ASR-Nano 2512 · Q8',
    description: '中英日与中文方言、口音识别；无实时中间结果',
    engine: 'transcribe-cpp',
    filename: 'Fun-ASR-Nano-2512-Q8_0.gguf',
    url: 'https://huggingface.co/handy-computer/Fun-ASR-Nano-2512-gguf/resolve/3f66330195d91d51e9a70703bd21e570bdb19d75/Fun-ASR-Nano-2512-Q8_0.gguf',
    bytes: 891271072,
    sha256: 'ae53d84740fafc1ed5ab1703a3dde994926a2be3ea8bf0ec40588dfea44a245f',
    license: 'other',
    recommended: false,
    languages: ['zh', 'en', 'ja'],
    streaming: false
  },
  {
    id: 'sherpa-zipformer-small-ctc-zh',
    name: 'Sherpa Zipformer 中文轻量 · 流式',
    description: '轻量中文流式模型，支持边说边出字',
    engine: 'sherpa-onnx',
    kind: 'zipformer2-ctc',
    modelFile: 'model.int8.onnx',
    tokensFile: 'tokens.txt',
    repo: 'csukuangfj/sherpa-onnx-streaming-zipformer-small-ctc-zh-int8-2025-04-01',
    revision: '763e4e5169ede1a08c65ee03b20ee6adb797ad0a',
    bytes: sumBytes(ZH_CTC_FILES),
    license: 'apache-2.0',
    recommended: false,
    languages: ['zh'],
    streaming: true,
    files: ZH_CTC_FILES
  },
  {
    id: 'sherpa-zipformer-zh',
    name: 'Sherpa Zipformer 中文 · 流式',
    description: '中文流式模型，识别更准；支持边说边出字',
    engine: 'sherpa-onnx',
    kind: 'transducer',
    encoderFile: 'encoder.int8.onnx',
    decoderFile: 'decoder.onnx',
    joinerFile: 'joiner.int8.onnx',
    tokensFile: 'tokens.txt',
    repo: 'csukuangfj/sherpa-onnx-streaming-zipformer-zh-int8-2025-06-30',
    revision: 'a65c41b60ff6b0a4da38b0e64eabf038861c2318',
    bytes: sumBytes(ZH_TRANSDUCER_FILES),
    license: 'apache-2.0',
    recommended: false,
    languages: ['zh'],
    streaming: true,
    files: ZH_TRANSDUCER_FILES
  },
  {
    id: 'sherpa-zipformer-bilingual-zh-en',
    name: 'Sherpa Zipformer 中英 · 流式',
    description: '中英文流式模型，支持边说边出字',
    engine: 'sherpa-onnx',
    kind: 'transducer',
    encoderFile: 'encoder-epoch-99-avg-1.int8.onnx',
    decoderFile: 'decoder-epoch-99-avg-1.int8.onnx',
    joinerFile: 'joiner-epoch-99-avg-1.int8.onnx',
    tokensFile: 'tokens.txt',
    repo: 'csukuangfj/sherpa-onnx-streaming-zipformer-bilingual-zh-en-2023-02-20',
    revision: '98590b7ed6443e77b714204da2757d75e1a642f4',
    bytes: sumBytes(BILINGUAL_ZH_EN_FILES),
    license: 'apache-2.0',
    recommended: false,
    languages: ['zh', 'en'],
    streaming: true,
    files: BILINGUAL_ZH_EN_FILES
  }
]
