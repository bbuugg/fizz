/** 外部站点的根路径资源改成插件内资源，按需要创建 URL，并在卸载时释放。 */
import gifSource from '../assets/gif.worker.js?raw'
let gifUrl: string | undefined
export function gifWorkerUrl(): string {
  return gifUrl ??= URL.createObjectURL(new Blob([gifSource], { type: 'text/javascript' }))
}
export function disposeAssets() {
  if (gifUrl) URL.revokeObjectURL(gifUrl)
  gifUrl = undefined
}

let flacPromise: Promise<any> | undefined
export function loadFlacLibrary(): Promise<any> {
  return flacPromise ??= import('../assets/libflac.min.js?raw').then(({ default: source }) => new Promise((resolve, reject) => {
    // 旧版 UMD 会包装 root.fetch。提供私有 root，不污染宿主 fetch / AMD / window.Flac。
    const root = { fetch: globalThis.fetch.bind(globalThis), Flac: undefined as any }
    const flac = new Function('self', 'define', 'module', 'exports', `${source}\n;return self.Flac;`)(root, undefined, undefined, undefined)
    if (!flac) { reject(new Error('无法加载 FLAC 编码器')); return }
    if (flac.isReady()) resolve(flac)
    else { flac.on('ready', () => resolve(flac)); flac.on('error', reject) }
  })).catch(error => { flacPromise = undefined; throw error })
}
