/** 独立于可导出的工作台配置。单进程内低频同步提交，写盘成功后才能签发登录凭证。 */
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { JsonStore } from './store'

export interface AuthFactor {
  encryptedSecret: string
  lastStep: number
  recoveryHashes: string[]
}

export interface AuthFactorState {
  /** 关闭验证后也保留版本，防止旧凭证重新生效。 */
  revision: string
  factor: AuthFactor | null
}

export class AuthFactorStore {
  private readonly path: string
  constructor(private readonly store: JsonStore) {
    this.path = join(store.dataDir, 'auth-totp.json')
  }

  read(): AuthFactorState {
    let raw: string
    try {
      raw = readFileSync(this.path, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { revision: '', factor: null }
      throw error
    }
    const state: AuthFactorState = JSON.parse(raw)
    const factor = state?.factor
    if (typeof state?.revision !== 'string' || !state.revision || (factor !== null && (
      !factor?.encryptedSecret?.startsWith('enc:v1:') || !Number.isSafeInteger(factor.lastStep) ||
      !Array.isArray(factor.recoveryHashes) || !factor.recoveryHashes.every(h => /^[a-f0-9]{64}$/.test(h))
    ))) throw new Error('双重验证配置损坏')
    return state
  }

  write(state: AuthFactorState): void {
    const tmp = `${this.path}.tmp`
    writeFileSync(tmp, JSON.stringify(state), { mode: 0o600, flush: true })
    renameSync(tmp, this.path)
  }

  encrypt(secret: string): string {
    return this.store.encryptSecret(secret)!
  }

  decrypt(cipher: string): string {
    return this.store.decryptSecret(cipher)!
  }
}
