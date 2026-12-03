/**
 * 文件名 → 语言 id（Monaco / Shiki 通用那一套）。
 *
 * 单独成模块是为了**不给 diff 高亮拖进整个 Monaco**：`MonacoEditor.tsx` 里只要能按
 * 后缀认语言的这张表，而 diff 的语法高亮只需要这张表 + 语言 id，不需要编辑器本身。
 */
const EXT_TO_LANGUAGE: Record<string, string> = {
  json: 'json',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  jsx: 'javascript',
  ts: 'typescript',
  tsx: 'typescript',
  html: 'html',
  htm: 'html',
  css: 'css',
  scss: 'scss',
  less: 'less',
  xml: 'xml',
  svg: 'xml',
  md: 'markdown',
  markdown: 'markdown',
  yml: 'yaml',
  yaml: 'yaml',
  ini: 'ini',
  properties: 'ini',
  conf: 'ini',
  env: 'ini',
  sh: 'shell',
  bash: 'shell',
  zsh: 'shell',
  bat: 'bat',
  cmd: 'bat',
  ps1: 'powershell',
  sql: 'sql',
  py: 'python',
  go: 'go',
  rs: 'rust',
  java: 'java',
  c: 'cpp',
  h: 'cpp',
  cpp: 'cpp',
  hpp: 'cpp',
  cc: 'cpp',
  cs: 'csharp',
  rb: 'ruby',
  php: 'php',
  lua: 'lua',
  vue: 'html',
  toml: 'ini',
  dockerfile: 'dockerfile'
}

/** 按文件名推断语言；认不出返回 `'plaintext'` */
export function languageOfFile(fileName: string | null): string {
  if (!fileName) return 'plaintext'
  const lower = fileName.toLowerCase()
  if (lower === 'dockerfile') return 'dockerfile'
  if (lower === 'makefile') return 'makefile'
  const ext = lower.includes('.') ? lower.slice(lower.lastIndexOf('.') + 1) : ''
  return EXT_TO_LANGUAGE[ext] ?? 'plaintext'
}
