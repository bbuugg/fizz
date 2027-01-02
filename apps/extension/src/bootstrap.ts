/**
 * 宿主注册与服务端地址注入**必须先于一切 UI / store 模块求值**（与 `apps/mobile/src/bootstrap.ts`
 * 同因同果）。
 *
 * ESM 里 import 先于模块体执行：`main.tsx` 里就算把 `setAgentHost()` 写在实际代码最前面，
 * 只要它上面还有 `import '@fizz/agent-kit'`，agent-kit 的 store 就已经在**模块求值**时
 * 建好、`connection` 初值也当场从宿主读过了 —— 那一刻宿主还没注入，读的是浏览器兜底
 * （`fizz.web.connection`）。地址同理：`createApi` 在创建时定格 `serverBase`，晚一步注入
 * 会先按 `chrome-extension://` 同源缓存一个打不通的 api。
 *
 * 所以拆成独立模块、由 `main.tsx` **第一行 import**：这里的模块体先跑完，后面才轮到
 * agent-kit 求值。
 *
 * 服务端地址优先级与手机版一致：
 *
 * 1. `?server=http://host:port`：调试用，这一次打开生效；
 * 2. `localStorage` 里的 `fizz.ext.serverUrl`（登录页填写，见 `server-url.ts`）；
 * 3. 已保存连接里的 `serverBase`：老记录兜底。
 *
 * 都没有 = 未配置，登录页会要求先填（`ConnectGate` 里那条「扩展页必须填」的判断）。
 */
import { setAgentHost, setServerBase } from '@fizz/agent-client/host'
import { normalizeServerBase } from '@fizz/agent-client/api'
import { loadServerUrl } from './server-url'
import { loadRemoteConnection } from './runtime/remote-connection'
import { extensionHost } from './host'

const queryServer = normalizeServerBase(new URLSearchParams(location.search).get('server'))
const base = queryServer ?? loadServerUrl()
// 没填地址时读原始连接记录（用其中存下的 serverBase 兜底）；填了地址则只认同地址的身份。
const storedConnection = loadRemoteConnection(base)
const serverBase = base ?? normalizeServerBase(storedConnection?.serverBase) ?? null
setServerBase(serverBase)
setAgentHost(extensionHost)
