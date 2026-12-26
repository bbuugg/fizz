/** 固定外壳 + 可信构建脚本；文档内容只能经 MessagePort 传递，绝不插入 srcdoc。 */
export function officeSandboxDocument(renderer: string, nonce: string, parentOrigin: string): string {
  if (!/^[A-Za-z0-9+/=_-]+$/.test(nonce)) throw new Error('Invalid CSP nonce')
  const originLiteral = JSON.stringify(parentOrigin).replace(/</g, '\\u003c')
  const script = `globalThis.__OFFICE_PARENT_ORIGIN__=${originLiteral};globalThis.__OFFICE_CONNECT_TOKEN__=${JSON.stringify(nonce)};\n${renderer}`.replace(/<\/script/gi, '<\\/script')
  // style-src 允许解析器生成的页内排版；脚本仅放行这段可信构建产物，禁止远程资源和文档脚本。
  const policy = `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src data: blob:; font-src data: blob:; connect-src 'none'; media-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'`
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><meta name="referrer" content="no-referrer"><meta name="viewport" content="width=device-width,initial-scale=1"><style>
:root{color-scheme:light;font:14px/1.5 system-ui,sans-serif;color:#171717;background:#f5f5f5}
body{margin:0}*{box-sizing:border-box}
.sheet-scroll{overflow:auto;height:100vh;background:white}table{border-collapse:separate;border-spacing:0;min-width:100%;font-size:13px}caption{text-align:left;padding:8px;font-weight:600}th,td{border-right:1px solid #e5e5e5;border-bottom:1px solid #e5e5e5;padding:5px 8px;min-width:64px;max-width:480px;white-space:pre-wrap;overflow-wrap:anywhere;vertical-align:top}th{background:#f5f5f5;font-weight:500}thead th{position:sticky;top:0;z-index:1}tbody th{position:sticky;left:0}.slides{overflow:auto;min-height:540px}.office-docx-wrapper{padding:16px!important}.office-docx{color:#171717;background:white}
</style></head><body><main id="content"></main><script nonce="${nonce}">${script}</script></body></html>`
}
