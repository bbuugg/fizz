/** 钉住 appLog.init 的并发幂等与「init 完成后写入的日志接续旧序号并落盘」。 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { appLog } from './app-log'

describe('appLog.init', () => {
  it('并发 init 只回填一次旧日志；init 后写入的日志接续 seq 并落盘', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'fizz-applog-'))
    try {
      await mkdir(join(dir, 'logs'), { recursive: true })
      const old = { seq: 5, ts: 1, scope: 'terminal', level: 'info', message: '旧日志' }
      await writeFile(join(dir, 'logs', 'app.log'), `${JSON.stringify(old)}\n`, 'utf8')

      await Promise.all([appLog.init(dir), appLog.init(dir)])
      expect(appLog.list().map((e) => e.seq)).toEqual([5])

      const entry = appLog.info('terminal', '终端 agent hook 回调已监听：http://127.0.0.1:7803')
      expect(entry.seq).toBe(6)
      await appLog.flush()
      const raw = await readFile(join(dir, 'logs', 'app.log'), 'utf8')
      expect(raw).toContain('终端 agent hook 回调已监听：http://127.0.0.1:7803')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
