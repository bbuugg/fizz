/** 登录记录独立存放，不参与配置导出。文件中不存 JWT。 */
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { LoginSession } from '@fizz/contracts/agent-api'

export class LoginSessionStore {
  private readonly file: string
  constructor(dataDir: string) {
    this.file = join(dataDir, 'login-sessions.json')
  }

  read(context: string): LoginSession[] {
    try {
      const data = JSON.parse(readFileSync(this.file, 'utf8'))
      if (data?.context !== context || !Array.isArray(data.sessions)) return []
      return data.sessions.filter((row: LoginSession) => row && typeof row.id === 'string' &&
        typeof row.client === 'string' && typeof row.ip === 'string' && Number.isSafeInteger(row.createdAt) &&
        Number.isSafeInteger(row.lastActiveAt) && Number.isSafeInteger(row.expiresAt))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT' || error instanceof SyntaxError) return []
      throw error
    }
  }

  write(context: string, sessions: LoginSession[]) {
    const tmp = `${this.file}.tmp`
    writeFileSync(tmp, JSON.stringify({ context, sessions }), { mode: 0o600, flush: true })
    renameSync(tmp, this.file)
  }
}
