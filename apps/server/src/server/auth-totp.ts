import { AuthFactorStore } from '@fizz/workspace'
import { TotpService } from '../lib/auth-totp'
import { store } from './state'

/** HTTP、WebSocket、桌面进程内设置共享同一个认证版本和一次性挑战池。 */
export const totp = new TotpService(new AuthFactorStore(store))
