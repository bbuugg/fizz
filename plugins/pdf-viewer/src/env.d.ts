declare module '*?raw' {
  const content: string
  export default content
}

declare module 'virtual:pdfjs-assets' {
  export const cmaps: Record<string, string>
  export const standardFonts: Record<string, string>
}

declare module 'pdfjs-dist/legacy/build/pdf.mjs' {
  export * from 'pdfjs-dist'
}
