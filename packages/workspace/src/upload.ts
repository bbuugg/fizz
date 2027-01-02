/** 对话附件 / 工作区 / 文件管理器 / SFTP 的上传限制、MIME 归一化与消息 parts 拼装。 */
import type { AgentMessagePart, UploadFileRef } from './message-types'

/** 单个附件的大小上限：10MB（base64 解码后按字节判） */
export const UPLOAD_MAX_BYTES = 10 * 1024 * 1024;

/**
 * 允许上传的 MIME **精确集合**（不是 `image/*` 前缀）：刻意排除 `image/svg+xml` ——
 * SVG 可以内嵌 `<script>`，而 GET 路由在公开白名单里（`<img>` 带不了鉴权头），
 * 直出 SVG 等于自己开 XSS 面。
 */
export const UPLOAD_EXT_BY_MIME: Readonly<Record<string, string>> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "text/plain": "txt",
  "text/markdown": "md",
  "text/csv": "csv",
  "application/json": "json",
};

export const UPLOAD_ALLOWED_MIME: ReadonlySet<string> = new Set(Object.keys(UPLOAD_EXT_BY_MIME));

export const UPLOAD_IMAGE_ACCEPT = ".png,.jpg,.jpeg,.webp,.gif,image/png,image/jpeg,image/webp,image/gif";

export const UPLOAD_DOCUMENT_ACCEPT = ".docx,.txt,.md,.markdown,.csv,.json,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,text/markdown,text/csv,application/json";

/** 浏览器可能不给 MIME，或把 DOCX / CSV 标成 ZIP / Excel；只按已知扩展名兜底。 */
export function normalizeUploadMediaType(name: string, mediaType: unknown): string | null {
  const mime = typeof mediaType === "string" ? mediaType.split(";")[0].trim().toLowerCase() : "";
  const dot = name.lastIndexOf(".");
  const ext = dot < 0 ? "" : name.slice(dot + 1).toLowerCase();
  const byExtension = ext === "jpeg" ? "image/jpeg" : ext === "markdown" ? "text/markdown"
    : Object.entries(UPLOAD_EXT_BY_MIME).find(([, value]) => value === ext)?.[0];
  if (mime === "text/x-markdown" && (ext === "md" || ext === "markdown")) return "text/markdown";
  if (mime === "application/vnd.ms-excel" && ext === "csv") return "text/csv";
  if ((!mime || mime === "application/octet-stream" || (mime === "application/zip" && ext === "docx")) && byExtension) return byExtension;
  if (mime === "text/plain" && byExtension && ["text/markdown", "text/csv", "application/json"].includes(byExtension)) return byExtension;
  return isUploadAllowedMime(mime) ? mime : null;
}

/** 这些文档先提取文字；图片以外的二进制文件不再接受上传。 */
export function isTextDocumentMime(mediaType: string): boolean {
  return ["text/plain", "text/markdown", "text/csv", "application/json",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document"].includes(mediaType);
}

export function isUploadAllowedMime(mediaType: string): boolean {
  return UPLOAD_ALLOWED_MIME.has(mediaType);
}

/**
 * 单次上传到工作区的文件大小上限：20MB（base64 解码后按字节判）。
 *
 * 比对话附件的 10MB 宽：这里的用途是「把本机的文件搬进工作区」（截图 / 素材 / 压缩包），
 * 不是喂给模型。base64 会让请求体大 1/3，20MB → ~27MB JSON 体，一次性传输。
 */
export const FS_UPLOAD_MAX_BYTES = 20 * 1024 * 1024;

/**
 * 工作区文件分片上传的单片字节数（原始字节）。超过 `FS_UPLOAD_MAX_BYTES` 的文件
 * 客户端自动改走 `workspaceFileUploadChunk`，单片 base64 后约 5.3 MiB。
 */
export const FS_UPLOAD_CHUNK_BYTES = 4 * 1024 * 1024;

/**
 * 单次分片请求携带的字节数（上传一片、下载一段都是它）。
 *
 * ⚠️ 它是**分片粒度**，不是大小上限 —— 文件多大都能传。旧有的 `SFTP_UPLOAD_MAX_BYTES`
 * （100MB）已经删除：那条线是被「一条请求传整份 + JSON + base64」逼出来的，
 * 分片之后它就没有存在理由了。
 *
 * 4MB 的取法：base64 后约 5.3MB 的请求体，两端峰值内存各只多这一片的量级；
 * 再大则单请求的编解码停顿开始能被看见，再小则往返次数白涨。
 *
 * 服务端只按它校验**单片**上限（挡畸形请求），不限制总量。
 */
export const SFTP_CHUNK_BYTES = 4 * 1024 * 1024;

/**
 * 用户消息的 parts 拼装：**file parts 在前、text part 在后**（附件展示在文本上方，
 * 与 ainav 交互一致；模型 content 顺序同理）。客户端乐观消息与服务端落盘共用这一份，
 * `text` 为空串也照放 text part —— 落盘形状稳定（file-only 轮次不会凭空少一个 part）。
 */
export function buildUserParts(
  text: string,
  files?: UploadFileRef[],
): AgentMessagePart[] {
  return [
    ...(files ?? []).map((f) => ({
      type: "file" as const,
      url: f.url,
      mediaType: f.mediaType,
      name: f.name,
    })),
    { type: "text" as const, text },
  ];
}

/**
 * 文件管理器分片上传的**单片字节数**。
 *
 * 一次性把整个文件 base64 塞进 JSON 只在小文件上成立：700MB 的文件会变成近 1GB 的
 * 单个字符串，超过 V8 的字符串上限（约 5 亿字符），`FileReader` / `JSON.stringify`
 * 直接失败；就算勉强发出去，服务端也要把整份内容读进内存。所以大文件一律切片。
 */
export const FM_UPLOAD_CHUNK_BYTES = 4 * 1024 * 1024;

/**
 * 一次性上传（`/api/files/upload`）的字节上限：超过它客户端改走分片（`uploadChunk`），
 * 服务端也按这个数拒绝 —— 否则一个误传的 GB 级文件会让两边各咬出一块大内存。
 */
export const FM_UPLOAD_INLINE_MAX_BYTES = 8 * 1024 * 1024;
