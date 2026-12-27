/** Fixed, hash-pinned GGUF files. Model files are downloaded only after a user action. */
export const MODELS = [
  {
    id: 'nemotron-3.5-asr-streaming-0.6b-q8',
    name: 'Nemotron Streaming 3.5 · Q8',
    description: '多语言（含中文），支持边说边出字；推荐',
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
    filename: 'Fun-ASR-Nano-2512-Q8_0.gguf',
    url: 'https://huggingface.co/handy-computer/Fun-ASR-Nano-2512-gguf/resolve/3f66330195d91d51e9a70703bd21e570bdb19d75/Fun-ASR-Nano-2512-Q8_0.gguf',
    bytes: 891271072,
    sha256: 'ae53d84740fafc1ed5ab1703a3dde994926a2be3ea8bf0ec40588dfea44a245f',
    license: 'other',
    recommended: false,
    languages: ['zh', 'en', 'ja'],
    streaming: false
  }
] as const

export type LocalSpeechModel = (typeof MODELS)[number]
