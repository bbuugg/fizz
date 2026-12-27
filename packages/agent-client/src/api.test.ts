/**
 * 错误文案的解析（`httpErrorMessage`）。
 *
 * 这条测试在防一个真实回归：502 / 504 是前面的反向代理直接回的，正文是一整页 HTML。
 * 以前把正文前 200 字当消息，前端就把它 toast 出来（用户看到 `<!DOCTYPE html>...`）。
 * 非 JSON 的正文一律只报状态码 + 人话，只有 `{ error }` / `{ message }` 才透传。
 */
import { describe, expect, it, vi } from "vitest";
import { createApi, httpErrorMessage } from "./api";

vi.mock('./download-file', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./download-file')>()
  return { ...actual, downloadFile: vi.fn(async (url: string, _name: string, options: import('./download-file').DownloadFileOptions) => {
    await options.fetchImpl!(url, { headers: options.headers })
  }) }
})

/** 防回归：公开 API 仍走鉴权 / serverBase，但搜索取消不能只转发传输层 signal。 */
it('会话搜索经任务协议且每步保留连接配置', async () => {
  const hits = [{ conversationId: 'c', where: 'title' }]
  const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
    if (init?.method === 'POST') return Response.json({ taskId: JSON.parse(init.body as string).id }, { status: 202 })
    if (init?.method === 'DELETE') return Response.json({})
    return Response.json(hits)
  })
  const api = createApi({ token: 'test', serverBase: 'https://example.com/fizz' }, fetcher)
  expect(await api.searchConversations('needle', 12, new AbortController().signal)).toEqual(hits)
  expect(fetcher.mock.calls.map(([, init]) => init?.method ?? 'GET')).toEqual(['POST', 'GET', 'DELETE'])
  expect(String(fetcher.mock.calls[0]![0])).toBe('https://example.com/fizz/api/conversations/search')
  expect(fetcher.mock.calls.every(([url, init]) => String(url).startsWith('https://example.com/fizz/') &&
    new Headers(init?.headers).get('authorization') === 'Bearer test' && !init?.signal)).toBe(true)
})

const HTML_502 =
  '<!DOCTYPE html><html><head><title>502 Bad Gateway</title></head><body><h1>502 Bad Gateway</h1></body></html>';

describe("httpErrorMessage", () => {
  it("代理回 HTML 时只报状态码文案，HTML 不进消息", () => {
    const message = httpErrorMessage(502, HTML_502);
    expect(message).toBe("HTTP 502 网关错误，后端服务可能没起来");
    expect(message).not.toContain("<");
  });

  it("正文为空时按状态码兜底", () => {
    expect(httpErrorMessage(504, "")).toBe(
      "HTTP 504 网关超时，后端服务没有响应",
    );
  });

  it("本服务的 { error } 原样透出", () => {
    expect(httpErrorMessage(400, JSON.stringify({ error: "工作区不存在" }))).toBe(
      "工作区不存在",
    );
  });

  it("JSON 里的 { message } 也认", () => {
    expect(httpErrorMessage(400, JSON.stringify({ message: "参数不对" }))).toBe(
      "参数不对",
    );
  });

  it("未知状态码只报数字", () => {
    expect(httpErrorMessage(418, "")).toBe("HTTP 418");
  });
});

/** 显式包含忽略项的选择不能在 API 层丢失；失败原因要原样提示而不是只显示 HTTP 409。 */
describe('工作区压缩下载', () => {
  it('默认过滤，只有目录请求显式选择时才带 includeIgnored=1', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => new Response('zip'))
    const api = createApi({ token: 'test', serverBase: 'https://example.com' }, fetcher)
    await api.downloadWorkspaceFile('ws', '.vscode', '.vscode.zip', true)
    await api.downloadWorkspaceFile('ws', '.vscode', '.vscode.zip', true, true)
    await api.downloadWorkspaceFile('ws', '.env', '.env', false, true)
    expect(fetcher.mock.calls.map(([url]) => String(url))).toEqual([
      'https://example.com/api/workspaces/ws/files?zip=.vscode',
      'https://example.com/api/workspaces/ws/files?zip=.vscode&includeIgnored=1',
      'https://example.com/api/workspaces/ws/media?path=.env',
    ])
  })

  it('409 的说明可见，401 仍按统一未授权回调收场', async () => {
    const unauthorized = vi.fn()
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ error: '请选择包含被忽略项' }, { status: 409 }))
      .mockResolvedValueOnce(Response.json({ error: '未登录' }, { status: 401 }))
    const api = createApi({ token: 'test' }, fetcher, unauthorized)
    expect(await api.downloadWorkspaceFile('ws', '.vscode', 'test.zip', true)).toBe('请选择包含被忽略项')
    expect(await api.downloadWorkspaceFile('ws', '.vscode', 'test.zip', true)).toBe('未登录')
    expect(unauthorized).toHaveBeenCalledTimes(1)
  })
})
