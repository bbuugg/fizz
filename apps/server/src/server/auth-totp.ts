import { AuthFactorStore, LoginSessionStore } from '@fizz/workspace'
import { LoginSessions } from '../lib/login-sessions'
import { TotpService } from '../lib/auth-totp'
import { store } from './state'

/** HTTP、WebSocket、桌面进程内设置共享同一个认证版本和一次性挑战池。 */
export const totp = new TotpService(new AuthFactorStore(store))
export const loginSessions = new LoginSessions(new LoginSessionStore(store.dataDir), totp)
totp.onRotation(() => loginSessions.sync())
