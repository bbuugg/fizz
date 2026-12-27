/** Fixed, hash-pinned ONNX model files. Files are downloaded only after a user action. */
export interface LocalTtsFile {
  path: string
  bytes: number
  sha256: string
}

export interface LocalTtsVoice {
  /** 稳定 id：Kokoro 用音色名，VITS 用说话人编号字符串 */
  id: string
  sid: number
  /** i18n 文案 key（服务端按当前语言翻译后下发） */
  label: string
  vars?: Record<string, string>
}

export type LocalTtsKind = 'kokoro' | 'vits'

export interface LocalTtsModel {
  id: string
  name: string
  description: string
  license: string
  recommended: boolean
  repo: string
  revision: string
  bytes: number
  kind: LocalTtsKind
  modelFile: string
  tokensFile: string
  voicesFile?: string
  lexiconFiles: readonly string[]
  ruleFsts: readonly string[]
  languages: readonly string[]
  voices: readonly LocalTtsVoice[]
  defaultVoice: string
  files: readonly LocalTtsFile[]
}

/** Kokoro v1.1 的 103 个说话人：speaker id → 音色名 */
const KOKORO_SPEAKERS: ReadonlyArray<readonly [number, string]> = [
  [0, 'af_maple'], [1, 'af_sol'], [2, 'bf_vale'],
  [3, 'zf_001'], [4, 'zf_002'], [5, 'zf_003'], [6, 'zf_004'], [7, 'zf_005'], [8, 'zf_006'],
  [9, 'zf_007'], [10, 'zf_008'], [11, 'zf_017'], [12, 'zf_018'], [13, 'zf_019'], [14, 'zf_021'],
  [15, 'zf_022'], [16, 'zf_023'], [17, 'zf_024'], [18, 'zf_026'], [19, 'zf_027'], [20, 'zf_028'],
  [21, 'zf_032'], [22, 'zf_036'], [23, 'zf_038'], [24, 'zf_039'], [25, 'zf_040'], [26, 'zf_042'],
  [27, 'zf_043'], [28, 'zf_044'], [29, 'zf_046'], [30, 'zf_047'], [31, 'zf_048'], [32, 'zf_049'],
  [33, 'zf_051'], [34, 'zf_059'], [35, 'zf_060'], [36, 'zf_067'], [37, 'zf_070'], [38, 'zf_071'],
  [39, 'zf_072'], [40, 'zf_073'], [41, 'zf_074'], [42, 'zf_075'], [43, 'zf_076'], [44, 'zf_077'],
  [45, 'zf_078'], [46, 'zf_079'], [47, 'zf_083'], [48, 'zf_084'], [49, 'zf_085'], [50, 'zf_086'],
  [51, 'zf_087'], [52, 'zf_088'], [53, 'zf_090'], [54, 'zf_092'], [55, 'zf_093'], [56, 'zf_094'],
  [57, 'zf_099'],
  [58, 'zm_009'], [59, 'zm_010'], [60, 'zm_011'], [61, 'zm_012'], [62, 'zm_013'], [63, 'zm_014'],
  [64, 'zm_015'], [65, 'zm_016'], [66, 'zm_020'], [67, 'zm_025'], [68, 'zm_029'], [69, 'zm_030'],
  [70, 'zm_031'], [71, 'zm_033'], [72, 'zm_034'], [73, 'zm_035'], [74, 'zm_037'], [75, 'zm_041'],
  [76, 'zm_045'], [77, 'zm_050'], [78, 'zm_052'], [79, 'zm_053'], [80, 'zm_054'], [81, 'zm_055'],
  [82, 'zm_056'], [83, 'zm_057'], [84, 'zm_058'], [85, 'zm_061'], [86, 'zm_062'], [87, 'zm_063'],
  [88, 'zm_064'], [89, 'zm_065'], [90, 'zm_066'], [91, 'zm_068'], [92, 'zm_069'], [93, 'zm_080'],
  [94, 'zm_081'], [95, 'zm_082'], [96, 'zm_089'], [97, 'zm_091'], [98, 'zm_095'], [99, 'zm_096'],
  [100, 'zm_097'], [101, 'zm_098'], [102, 'zm_100']
]

function kokoroVoice(sid: number, name: string): LocalTtsVoice {
  if (name === 'af_maple' || name === 'af_sol' || name === 'bf_vale') {
    const display = name.slice(3).replace(/^./, (char) => char.toUpperCase())
    return { id: name, sid, label: '英语女声 {name}', vars: { name: display } }
  }
  if (name.startsWith('zf_')) return { id: name, sid, label: '中文女声 {n}', vars: { n: name.slice(3) } }
  if (name.startsWith('zm_')) return { id: name, sid, label: '中文男声 {n}', vars: { n: name.slice(3) } }
  return { id: name, sid, label: name }
}

const KOKORO_VOICES: readonly LocalTtsVoice[] = KOKORO_SPEAKERS.map(([sid, name]) => kokoroVoice(sid, name))

/** VITS 多说话人模型：没有公开的音色名，用 1 起始的说话人编号展示 */
function speakerVoices(count: number): readonly LocalTtsVoice[] {
  return Array.from({ length: count }, (_, sid) => ({
    id: String(sid),
    sid,
    label: '说话人 {n}',
    vars: { n: String(sid + 1) }
  }))
}

const KOKORO_FILES: readonly LocalTtsFile[] = [
  {
    path: 'model.onnx',
    bytes: 325561476,
    sha256: '99db0bc8fd0c5033d249fe922db16768b71b4a6b26cfd93d206fbf66c76efb5f'
  },
  {
    path: 'voices.bin',
    bytes: 53790720,
    sha256: 'e64a5a581d8c2a350d848f51c3121657cd83aa07ed6109172177345874a7244c'
  },
  {
    path: 'tokens.txt',
    bytes: 1111,
    sha256: '931ab2df2400cd65d580a22402024c2347ced8ae9ea300e545144b1aacc48e14'
  },
  {
    path: 'lexicon-us-en.txt',
    bytes: 5956885,
    sha256: '7daaab53a181be9885b853a8582bf1838186317e5dadacbcef9c426d6fa0da14'
  },
  {
    path: 'lexicon-zh.txt',
    bytes: 2122145,
    sha256: 'b8a5355d282c26b2e6b739c79dcf9a899f92abd7af3361f4039684b384da9486'
  },
  {
    path: 'date-zh.fst',
    bytes: 59154,
    sha256: 'eb8aa079ae3cb81d8f4404992f39d61a0cb990947512b5b8d1e54d1f6980e718'
  },
  {
    path: 'number-zh.fst',
    bytes: 64482,
    sha256: '743f402181fcfebf76cc2f0546b71fa26476e626fbe4e460fb7b4c3a7a8bd5bd'
  },
  {
    path: 'phone-zh.fst',
    bytes: 88630,
    sha256: '1ac2b6fa56b1442320c4de7db08353bab8963a2b57f365eebcdd3a2d3562f8d7'
  }
]

const MELO_FILES: readonly LocalTtsFile[] = [
  {
    path: 'model.onnx',
    bytes: 170429550,
    sha256: 'bf30582eb1b012250a35b1a4a80e7dfbcf8485e7bb9de0d95efbbeef0e4ad86d'
  },
  {
    path: 'tokens.txt',
    bytes: 655,
    sha256: 'd18664a7e12bd7ea1022ddaf951e534e136815016c5a809d6b64156bffb4369d'
  },
  {
    path: 'lexicon.txt',
    bytes: 6837671,
    sha256: '7236884b02435ac5d10cf69b4be40a61b45aa676b5300f0e412f185748fee528'
  },
  {
    path: 'date.fst',
    bytes: 59154,
    sha256: 'eb8aa079ae3cb81d8f4404992f39d61a0cb990947512b5b8d1e54d1f6980e718'
  },
  {
    path: 'number.fst',
    bytes: 64482,
    sha256: '743f402181fcfebf76cc2f0546b71fa26476e626fbe4e460fb7b4c3a7a8bd5bd'
  },
  {
    path: 'phone.fst',
    bytes: 88630,
    sha256: '1ac2b6fa56b1442320c4de7db08353bab8963a2b57f365eebcdd3a2d3562f8d7'
  },
  {
    path: 'new_heteronym.fst',
    bytes: 21974,
    sha256: 'ca14b2127e27baa571664e4bb791e143e7425f56a6bc29db08d74f97e6aa4e29'
  }
]

const FANCHEN_FILES: readonly LocalTtsFile[] = [
  {
    path: 'vits-zh-hf-fanchen-C.onnx',
    bytes: 121266652,
    sha256: '77c4bf60602d7d83f0e320063d15655e3bfc51d25b728d727203cd13e77521ab'
  },
  {
    path: 'tokens.txt',
    bytes: 331,
    sha256: '34b035b9aeb070df6188b022f29c00e0e142c7ade9f25611ced65db5e9cc8402'
  },
  {
    path: 'lexicon.txt',
    bytes: 2457843,
    sha256: '9af2824e49e731bf615927c768fdc36bbbe894cac57d8e0088d9c94331b07320'
  },
  {
    path: 'date.fst',
    bytes: 59154,
    sha256: 'eb8aa079ae3cb81d8f4404992f39d61a0cb990947512b5b8d1e54d1f6980e718'
  },
  {
    path: 'number.fst',
    bytes: 64482,
    sha256: '743f402181fcfebf76cc2f0546b71fa26476e626fbe4e460fb7b4c3a7a8bd5bd'
  },
  {
    path: 'phone.fst',
    bytes: 88630,
    sha256: '1ac2b6fa56b1442320c4de7db08353bab8963a2b57f365eebcdd3a2d3562f8d7'
  },
  {
    path: 'new_heteronym.fst',
    bytes: 21974,
    sha256: 'ca14b2127e27baa571664e4bb791e143e7425f56a6bc29db08d74f97e6aa4e29'
  }
]

const ZHLL_FILES: readonly LocalTtsFile[] = [
  {
    path: 'model.onnx',
    bytes: 121100803,
    sha256: '6c349bdd73dc928234dd7bc86929748bba32cd5264d32d915bf7b7aa0595965b'
  },
  {
    path: 'tokens.txt',
    bytes: 331,
    sha256: '34b035b9aeb070df6188b022f29c00e0e142c7ade9f25611ced65db5e9cc8402'
  },
  {
    path: 'lexicon.txt',
    bytes: 376868,
    sha256: 'b3a82f16b286c424953dea3686039e7ab465fa8e15d87ef8abd0ec69175beb21'
  },
  {
    path: 'date.fst',
    bytes: 59154,
    sha256: 'eb8aa079ae3cb81d8f4404992f39d61a0cb990947512b5b8d1e54d1f6980e718'
  },
  {
    path: 'number.fst',
    bytes: 64482,
    sha256: '743f402181fcfebf76cc2f0546b71fa26476e626fbe4e460fb7b4c3a7a8bd5bd'
  },
  {
    path: 'phone.fst',
    bytes: 88630,
    sha256: '1ac2b6fa56b1442320c4de7db08353bab8963a2b57f365eebcdd3a2d3562f8d7'
  },
  {
    path: 'new_heteronym.fst',
    bytes: 21974,
    sha256: 'ca14b2127e27baa571664e4bb791e143e7425f56a6bc29db08d74f97e6aa4e29'
  }
]

const sumBytes = (files: readonly LocalTtsFile[]): number => files.reduce((sum, file) => sum + file.bytes, 0)

export const MODELS: readonly LocalTtsModel[] = [
  {
    id: 'kokoro-multi-lang-v1_1',
    name: 'Kokoro v1.1 · 多语言',
    description: '支持中英文，103 个音色；推荐',
    license: 'apache-2.0',
    recommended: true,
    repo: 'csukuangfj/kokoro-multi-lang-v1_1',
    revision: 'ab6064781289267ddf04cba00aeb701911449da0',
    bytes: sumBytes(KOKORO_FILES),
    kind: 'kokoro',
    modelFile: 'model.onnx',
    tokensFile: 'tokens.txt',
    voicesFile: 'voices.bin',
    lexiconFiles: ['lexicon-us-en.txt', 'lexicon-zh.txt'],
    ruleFsts: ['date-zh.fst', 'number-zh.fst', 'phone-zh.fst'],
    languages: ['zh', 'en'],
    voices: KOKORO_VOICES,
    defaultVoice: 'zf_001',
    files: KOKORO_FILES
  },
  {
    id: 'vits-melo-tts-zh_en',
    name: 'MeloTTS · 中英双语',
    description: 'MyShell 开源中英双语模型，单个女声，44.1 kHz',
    license: 'mit',
    recommended: false,
    repo: 'csukuangfj/vits-melo-tts-zh_en',
    revision: 'a0d5c6a264c0ef92d70d8661d8cc502d79627cd6',
    bytes: sumBytes(MELO_FILES),
    kind: 'vits',
    modelFile: 'model.onnx',
    tokensFile: 'tokens.txt',
    lexiconFiles: ['lexicon.txt'],
    ruleFsts: ['date.fst', 'number.fst', 'phone.fst', 'new_heteronym.fst'],
    languages: ['zh', 'en'],
    voices: [{ id: '0', sid: 0, label: '默认女声' }],
    defaultVoice: '0',
    files: MELO_FILES
  },
  {
    id: 'vits-zh-hf-fanchen-C',
    name: 'VITS 中文 · 187 音色',
    description: '中文多音色，187 个说话人，速度快',
    license: 'other',
    recommended: false,
    repo: 'csukuangfj/vits-zh-hf-fanchen-C',
    revision: 'a2beb33fb9dd3f20861a7ee09823b2fe0cee7a6d',
    bytes: sumBytes(FANCHEN_FILES),
    kind: 'vits',
    modelFile: 'vits-zh-hf-fanchen-C.onnx',
    tokensFile: 'tokens.txt',
    lexiconFiles: ['lexicon.txt'],
    ruleFsts: ['date.fst', 'number.fst', 'phone.fst', 'new_heteronym.fst'],
    languages: ['zh'],
    voices: speakerVoices(187),
    defaultVoice: '0',
    files: FANCHEN_FILES
  },
  {
    id: 'sherpa-onnx-vits-zh-ll',
    name: 'VITS 中文 · 5 音色',
    description: '中文，5 个说话人，体积小、速度快',
    license: 'other',
    recommended: false,
    repo: 'csukuangfj/sherpa-onnx-vits-zh-ll',
    revision: '7ddf37bcacf05ed56afee360d96835be633a5265',
    bytes: sumBytes(ZHLL_FILES),
    kind: 'vits',
    modelFile: 'model.onnx',
    tokensFile: 'tokens.txt',
    lexiconFiles: ['lexicon.txt'],
    ruleFsts: ['date.fst', 'number.fst', 'phone.fst', 'new_heteronym.fst'],
    languages: ['zh'],
    voices: speakerVoices(5),
    defaultVoice: '0',
    files: ZHLL_FILES
  }
]
