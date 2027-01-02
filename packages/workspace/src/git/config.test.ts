/** 防回归：Git 设置只解析白名单键；校验挡住未知键与非法枚举；取消设置的幂等语义。 */
import { describe, expect, it, vi } from 'vitest'
import type { GitExec } from './git-panel'
import {
  applyGitConfigUpdates,
  parseGitConfigList,
  readGitConfig,
  validateGitConfigUpdate
} from './config'

describe('parseGitConfigList', () => {
  it('解析 --null 输出并只保留白名单键', () => {
    const stdout = [
      'user.name\n张三',
      'remote.origin.url\nhttps://token@example.com/repo.git',
      'user.email\na@example.com',
      'user.name\n李四'
    ].join('\0') + '\0'
    expect(parseGitConfigList(stdout)).toEqual({
      'user.name': '李四',
      'user.email': 'a@example.com'
    })
  })

  it('没有换行的记录按空值处理，空串与空记录跳过', () => {
    expect(parseGitConfigList('pull.ff\0\0fetch.prune\0')).toEqual({
      'pull.ff': '',
      'fetch.prune': ''
    })
  })

  it('git --list 输出的全小写键名映射回白名单规范写法（含大写的两个键）', () => {
    expect(
      parseGitConfigList('init.defaultbranch\nmain\0push.autosetupremote\ntrue\0')
    ).toEqual({
      'init.defaultBranch': 'main',
      'push.autoSetupRemote': 'true'
    })
  })
})

describe('readGitConfig', () => {
  it('并行读取本地 / 全局 / 生效三层，失败的一层按空对象处理', async () => {
    const exec = vi.fn<GitExec>(async (_cwd, args) => {
      if (args.includes('--local')) {
        return { ok: true, stdout: 'user.name\n仓库名\0pull.rebase\ntrue\0', stderr: '' }
      }
      if (args.includes('--global')) return { ok: false, stdout: '', stderr: 'no global config' }
      return {
        ok: true,
        stdout: 'user.name\n仓库名\0user.email\ng@example.com\0http.extraheader\nsecret\0',
        stderr: ''
      }
    })
    await expect(readGitConfig('/repo', exec)).resolves.toEqual({
      local: { 'user.name': '仓库名', 'pull.rebase': 'true' },
      global: {},
      effective: { 'user.name': '仓库名', 'user.email': 'g@example.com' }
    })
    expect(exec.mock.calls.map(([, args]) => args)).toEqual(
      expect.arrayContaining([
        ['config', '--local', '--list', '--null'],
        ['config', '--global', '--list', '--null'],
        ['config', '--list', '--null']
      ])
    )
  })
})

describe('validateGitConfigUpdate', () => {
  it('只接受白名单键与作用域；null 表示取消设置', () => {
    expect(validateGitConfigUpdate({ scope: 'local', key: 'user.name', value: null })).toBeNull()
    expect(validateGitConfigUpdate({ scope: 'global', key: 'core.editor', value: 'vim' })).toContain(
      '不支持'
    )
    expect(validateGitConfigUpdate({ scope: 'system', key: 'user.name', value: 'x' })).toContain(
      '作用域'
    )
  })

  it('枚举键只接受规定字面量，文本键拒绝控制字符与过长值', () => {
    expect(validateGitConfigUpdate({ scope: 'local', key: 'pull.rebase', value: 'true' })).toBeNull()
    expect(validateGitConfigUpdate({ scope: 'local', key: 'pull.rebase', value: 'yes' })).toContain(
      '不合法'
    )
    expect(validateGitConfigUpdate({ scope: 'local', key: 'core.autocrlf', value: 'input' })).toBeNull()
    expect(
      validateGitConfigUpdate({ scope: 'local', key: 'user.name', value: 'a\nb' })
    ).toContain('控制字符')
    expect(
      validateGitConfigUpdate({ scope: 'local', key: 'user.name', value: 'x'.repeat(257) })
    ).toContain('过长')
    expect(
      validateGitConfigUpdate({ scope: 'global', key: 'init.defaultBranch', value: 'my branch' })
    ).toContain('空白')
  })
})

describe('applyGitConfigUpdates', () => {
  it('按作用域替换或取消设置，参数逐项传给 git', async () => {
    const exec = vi.fn<GitExec>(async () => ({ ok: true, stdout: '', stderr: '' }))
    await applyGitConfigUpdates(
      '/repo',
      [
        { scope: 'local', key: 'user.name', value: '-张三' },
        { scope: 'global', key: 'pull.rebase', value: null }
      ],
      exec
    )
    expect(exec.mock.calls.map(([, args]) => args)).toEqual([
      ['config', '--local', '--replace-all', 'user.name', '-张三'],
      ['config', '--global', '--unset-all', 'pull.rebase']
    ])
  })

  it('取消设置时键本来就不存在不算失败', async () => {
    const exec = vi.fn<GitExec>(async (_cwd, args) => {
      if (args.includes('--unset-all')) return { ok: false, stdout: '', stderr: '' }
      if (args.includes('--get-all')) return { ok: false, stdout: '', stderr: '' }
      return { ok: true, stdout: '', stderr: '' }
    })
    await expect(
      applyGitConfigUpdates('/repo', [{ scope: 'local', key: 'fetch.prune', value: null }], exec)
    ).resolves.toBeUndefined()
  })

  it('写入失败把 git 的原话抛出来', async () => {
    const exec = vi.fn<GitExec>(async () => ({
      ok: false,
      stdout: '',
      stderr: 'fatal: could not lock config file'
    }))
    await expect(
      applyGitConfigUpdates('/repo', [{ scope: 'local', key: 'user.email', value: 'a@b.c' }], exec)
    ).rejects.toThrow('fatal: could not lock config file')
  })
})
