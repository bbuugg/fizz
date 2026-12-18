/** 防止把未暂存内容、私密文件或已过期的暂存区送去生成提交信息。只使用模拟 GitExec。 */
import { describe, expect, it, vi } from 'vitest'
import { stagedContext } from './staged-context'

const entry = (name: string, oid = 'abc') => `:100644 100644 def ${oid} M\0${name}\0`
function fixture(initial = entry('src/[a].ts'), patch = '+hello') {
  let raw = initial
  const log = vi.fn()
  const controller = new AbortController()
  const exec = vi.fn(async (_cwd: string, args: string[]) => ({
    ok: args[0] !== 'log', stderr: '',
    stdout: args[0] === 'log' ? '' : args.includes('--raw') ? raw : patch
  }))
  return { exec, log, controller, change: (next: string) => { raw = next },
    load: () => stagedContext('/project/sub', exec, controller.signal, log) }
}

describe('stagedContext', () => {
  it('首次提交可无历史，限定子目录且使用字面路径，仅从暂存区提取补丁', async () => {
    const test = fixture()
    const staged = await test.load()
    expect(staged.context).toContain('+hello')
    for (const [cwd, args] of test.exec.mock.calls) {
      expect(cwd).toBe('/project/sub')
      if (args[0] === 'log') continue
      expect(args).toEqual(expect.arrayContaining(['diff', '--cached', '--no-ext-diff', '--no-textconv', '--relative']))
      expect(args.at(-1)).toBe(args.includes('--raw') ? '.' : ':(literal)src/[a].ts')
    }
    expect(JSON.stringify(test.log.mock.calls)).not.toContain('hello')
  })
  it('跳过敏感文件和锁文件补丁，屏蔽凭据并限制模型输入', async () => {
    const test = fixture(entry('.env.local') + entry('src/private.pem') + entry('yarn.lock') + entry('app.ts'),
      '+apiKey = "sensitive"\n-password: secretValue\n+https://user:pwd@example.org\n' + 'x'.repeat(30000))
    const { context } = await test.load()
    expect(context).not.toMatch(/\.env|pem|sensitive|secretValue|user:pwd/)
    expect(context).toContain('yarn.lock')
    expect(context.length).toBeLessThan(21000)
    const patch = test.exec.mock.calls.find(([, args]) => args.includes('--unified=2'))![1]
    expect(patch.slice(patch.indexOf('--') + 1)).toEqual([':(literal)app.ts'])
  })
  it('同路径内容重新暂存后拒绝回填', async () => {
    const test = fixture()
    const staged = await test.load()
    test.change(entry('src/[a].ts', 'changed'))
    await expect(staged.check()).rejects.toThrow('暂存区已变化')
  })
  it('空暂存区、只有敏感文件或发生冲突时中止', async () => {
    for (const raw of ['', entry('sub/.env'), entry('a').replace(' M\0', ' U\0')]) {
      const test = fixture(raw)
      await expect(test.load()).rejects.toThrow()
      expect(test.exec).toHaveBeenCalledTimes(1)
    }
  })
  it('预先取消后不再读取工作区', async () => {
    const test = fixture()
    test.controller.abort()
    await expect(test.load()).rejects.toThrow()
    expect(test.exec).not.toHaveBeenCalled()
  })
})
