declare module 'virtual:nes-emulator-assets' {
  export interface EmulatorAssets {
    scripts: string[]
    css: string
    locale: string
    extract7z: string
    extractzip: string
    coreBase64: string
    report: string
  }
  export const emulatorAssets: EmulatorAssets
}
