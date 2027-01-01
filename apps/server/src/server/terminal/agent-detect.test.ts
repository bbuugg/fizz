/** 钉住从进程命令行 / 终端标题 / OSC 7501 app 识别 agent 身份的规则。 */
import { describe, expect, it } from 'vitest'
import {
  mapProgramStatusApp,
  normalizeProcessName,
  recognizeAgentFromCommandLine,
  recognizeAgentFromTitle,
  tokenizeCommandLine
} from './agent-detect'

describe('cli agent detection', () => {
  it('从常见可执行名 / 解释器包装识别 agent', () => {
    expect(recognizeAgentFromCommandLine('/usr/local/bin/claude')).toBe('claude')
    expect(recognizeAgentFromCommandLine('C:\\Users\\me\\AppData\\Roaming\\npm\\claude.cmd --continue')).toBe('claude')
    expect(recognizeAgentFromCommandLine('node /usr/lib/node_modules/@anthropic-ai/claude-code/cli.js')).toBe('claude')
    expect(recognizeAgentFromCommandLine('npx @openai/codex --full-auto')).toBe('codex')
    expect(recognizeAgentFromCommandLine('codex-0.20.0 --foo')).toBe('codex')
    expect(recognizeAgentFromCommandLine('codebuddy')).toBe('codebuddy')
    expect(recognizeAgentFromCommandLine('node .../node_modules/@tencent-ai/codebuddy-code/cli.js')).toBe('codebuddy')
    expect(recognizeAgentFromCommandLine('/usr/local/bin/codebuddy-code --help')).toBe('codebuddy')
    expect(recognizeAgentFromCommandLine('opencode')).toBe('opencode')
    expect(recognizeAgentFromCommandLine('gemini')).toBe('gemini')
    expect(recognizeAgentFromCommandLine('cursor-agent')).toBe('cursor-agent')
    expect(recognizeAgentFromCommandLine('pi')).toBe('pi')
  })

  it('普通 shell / 编辑器 / 无关命令不误认', () => {
    expect(recognizeAgentFromCommandLine('/bin/bash --login -i')).toBeNull()
    expect(recognizeAgentFromCommandLine('node server.js')).toBeNull()
    expect(recognizeAgentFromCommandLine('git commit -m "claude fix"')).toBeNull()
    expect(recognizeAgentFromCommandLine('vim /home/codex/app.ts')).toBeNull()
  })

  it('包管理器安装 / 卸载 agent 包不误认，显式运行包仍识别', () => {
    expect(recognizeAgentFromCommandLine('npm i opencode-ai')).toBeNull()
    expect(recognizeAgentFromCommandLine('npm install -g @anthropic-ai/claude-code')).toBeNull()
    expect(recognizeAgentFromCommandLine('pnpm add opencode-ai')).toBeNull()
    expect(recognizeAgentFromCommandLine('yarn remove @openai/codex')).toBeNull()
    expect(recognizeAgentFromCommandLine('bun add opencode-ai')).toBeNull()
    expect(recognizeAgentFromCommandLine('npm view opencode-ai version')).toBeNull()
    expect(recognizeAgentFromCommandLine('node /x/node_modules/opencode-ai/postinstall.mjs')).toBeNull()
    expect(recognizeAgentFromCommandLine('node /home/codex/app/server.js')).toBeNull()
    expect(recognizeAgentFromCommandLine('npx opencode-ai')).toBe('opencode')
    expect(recognizeAgentFromCommandLine('pnpm dlx opencode-ai')).toBe('opencode')
    expect(recognizeAgentFromCommandLine('npm exec @openai/codex -- --full-auto')).toBe('codex')
  })

  it('命令行分词和进程名归一化', () => {
    expect(tokenizeCommandLine('node "/a b/claude.js" --flag')).toEqual(['node', '/a b/claude.js', '--flag'])
    expect(normalizeProcessName('"C:\\Program Files\\Claude.CMD"')).toBe('claude')
  })

  it('终端标题按整词识别，排除 cwd 路径里的名字', () => {
    expect(recognizeAgentFromTitle('✳ Claude Code')).toBe('claude')
    expect(recognizeAgentFromTitle('Claude Code - action required')).toBe('claude')
    expect(recognizeAgentFromTitle('✳')).toBe('claude')
    expect(recognizeAgentFromTitle('✳ CodeBuddy')).toBe('codebuddy')
    expect(recognizeAgentFromTitle('CodeBuddy Code - working')).toBe('codebuddy')
    expect(recognizeAgentFromTitle('Gemini CLI')).toBe('gemini')
    expect(recognizeAgentFromTitle('OpenCode')).toBe('opencode')
    expect(recognizeAgentFromTitle('user@host: /home/claude/project')).toBeNull()
    expect(recognizeAgentFromTitle('/home/codex/project')).toBeNull()
    expect(recognizeAgentFromTitle('bash')).toBeNull()
  })

  it('OSC 7501 app 字段映射到 Fizz agent id', () => {
    expect(mapProgramStatusApp('claude-code')).toBe('claude')
    expect(mapProgramStatusApp('codebuddy')).toBe('codebuddy')
    expect(mapProgramStatusApp('codebuddy-code')).toBe('codebuddy')
    expect(mapProgramStatusApp('gemini-cli')).toBe('gemini')
    expect(mapProgramStatusApp('my-custom-agent')).toBe('my-custom-agent')
    expect(mapProgramStatusApp('bad app')).toBeUndefined()
    expect(mapProgramStatusApp(undefined)).toBeUndefined()
  })
})
