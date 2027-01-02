/** 终端与 SSH 终端的 WebSocket 路径常量与拼装助手。 */

/**
 * 终端 WebSocket 端点：
 * `ws(s)://<host>/api/terminal?token=<token>&cwd=<工作区绝对路径>&cols=&rows=[&shell=<id>]`。
 *
 * 对话走 SSE（单向流就够），终端必须双向（输入要往回写），所以这里用 WS。
 * token 放查询参数是 WS 的现实约束：浏览器端 `WebSocket` 带不了自定义请求头。
 *
 * `shell` 是 `ShellProfile.id`（清单见 `/api/terminal/shells`）；不传 = 平台默认。
 * 服务端**认不出这个 id 时回落到默认**而不是拒连 —— 客户端存的选择可能对应一个
 * 已经卸载的 shell，那时开一条默认终端比弹「找不到 pwsh」有用。
 */
export const TERMINAL_WS_PATH = "/api/terminal";

/**
 * SSH 终端 WebSocket 地址：`/api/ssh/terminal`。
 *
 * 协议与 `/api/terminal` **逐条相同**（客户端 → JSON 控制帧 input / resize / ping；
 * 服务端 → 二进制输出帧 + JSON `exit` / `pong`），只有定位方式不同：这里用
 * `?hostId=` 指定服务端存的一台 SSH 主机（凭据不回传渲染端，由服务端解密后连接），
 * 而不是 `?cwd=` 起一条本机 shell。
 *
 * `?token=` 同为查询参数（浏览器 `WebSocket` 带不了自定义请求头，见 `TERMINAL_WS_PATH`）。
 */
export const SSH_TERMINAL_WS_PATH = "/api/ssh/terminal";

/**
 * 拼一条 SSH 终端 WS 的路径 + 查询串（不含 token，由各宿主自行补）。
 * 路径拼装收在这里，web 兜底与 desktop 桥两处共用一份，免得写歪。
 */
export function sshTerminalWsPath(options: {
  hostId: string;
  cols: number;
  rows: number;
  /** 打开后要切到的目录（远端 POSIX 绝对路径）；缺省 = 登录目录 */
  cwd?: string;
}): string {
  const cwd = options.cwd ? `&cwd=${encodeURIComponent(options.cwd)}` : "";
  return (
    `${SSH_TERMINAL_WS_PATH}?hostId=${encodeURIComponent(options.hostId)}` +
    `&cols=${options.cols}&rows=${options.rows}${cwd}`
  );
}
