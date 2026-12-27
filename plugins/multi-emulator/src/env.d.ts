declare module 'virtual:multi-emulator-assets' {
  export interface EmulatorAssets {
    scripts: string[]
    css: string
    locale: string
    extract7z: string
    extractzip: string
  }
  export const emulatorAssets: EmulatorAssets
}
