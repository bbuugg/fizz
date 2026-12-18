/**
 * 页面内 JS 写剪贴板的捕获（把 headless Chromium 里的复制同步到外层系统剪贴板）。
 *
 * 为什么需要注入脚本：`navigator.clipboard.writeText()` / `document.execCommand('copy')`
 * 只作用于 Playwright 启动的 headless Chromium 自己的剪贴板，不会自动落到用户系统剪贴板。
 * 这里在页面上下文里包装几条写入口，把内容通过 Playwright binding 报回 Node 侧。
 *
 * 覆盖的入口：
 * - `navigator.clipboard.writeText(text)`
 * - `navigator.clipboard.write(items)`（读取 text/plain 与 text/html）
 * - `document.execCommand('copy' | 'cut')`（老式隐藏 textarea + execCommand 方案）
 *
 * ⚠️ 包装后会把原始实现抛出的拒绝吞掉并 resolve：headless 页面可能因权限 / 焦点问题
 * 失败，但外层同步已经完成；不吞掉的话站点会提示「复制失败」而用户剪贴板其实已经有了。
 */

/** Playwright binding 名（Node 侧 exposeBinding 与页面脚本共用） */
export const CLIPBOARD_BINDING = '__fizzClipboardWrite'

/** 单次同步的最大字符数，防止异常页面把超大内容塞进 WS / 渲染端 */
export const CLIPBOARD_MAX_CHARS = 2_000_000

/** 注入到页面里的脚本：幂等（同一文档只挂一次），所有失败静默不影响页面 */
export const CLIPBOARD_INIT_SCRIPT = String.raw`(() => {
  const w = window;
  if (w.__fizzClipboardHooked) return;
  w.__fizzClipboardHooked = true;
  const report = (payload) => {
    try {
      const fn = w.__fizzClipboardWrite;
      if (typeof fn !== 'function') return;
      const result = fn(payload);
      if (result && typeof result.catch === 'function') result.catch(() => {});
    } catch {}
  };
  const selectionText = () => {
    try {
      const el = document.activeElement;
      if (el && (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT')) {
        if (el.type === 'password') return '';
        const start = el.selectionStart;
        const end = el.selectionEnd;
        if (typeof start === 'number' && typeof end === 'number') {
          return String(el.value || '').slice(start, end);
        }
      }
      const sel = w.getSelection ? w.getSelection() : null;
      return sel ? String(sel) : '';
    } catch { return ''; }
  };
  const patch = (target, key, original) => {
    if (!target || !original) return;
    const wrapped = function () {
      const args = Array.prototype.slice.call(arguments);
      let value = '';
      if (key === 'writeText') {
        value = args[0] == null ? '' : String(args[0]);
        if (value) report({ text: value });
        try {
          return Promise.resolve(original.call(this, value)).catch(() => undefined);
        } catch {
          return Promise.resolve();
        }
      }
      let nativeResult;
      try {
        nativeResult = original.apply(this, args);
      } catch {}
      const capture = (async () => {
        let text = '';
        let html = '';
        const list = Array.isArray(args[0]) ? args[0] : [];
        for (const item of list) {
          const types = item && Array.isArray(item.types) ? item.types : [];
          if (!text && types.indexOf('text/plain') >= 0) {
            try {
              const blob = await item.getType('text/plain');
              text = await blob.text();
            } catch {}
          }
          if (!html && types.indexOf('text/html') >= 0) {
            try {
              const blob = await item.getType('text/html');
              html = await blob.text();
            } catch {}
          }
        }
        if (!text && html) {
          try {
            const doc = new DOMParser().parseFromString(html, 'text/html');
            text = doc && doc.body ? (doc.body.textContent || '') : '';
          } catch { text = ''; }
        }
        if (text || html) report(html ? { text: text, html: html } : { text: text });
      })();
      return capture.then(() => Promise.resolve(nativeResult).catch(() => undefined)).catch(() => undefined);
    };
    try {
      Object.defineProperty(target, key, {
        value: wrapped,
        configurable: true,
        writable: true
      });
    } catch {
      try { target[key] = wrapped; } catch {}
    }
  };
  try {
    const proto = typeof Clipboard !== 'undefined' && Clipboard.prototype ? Clipboard.prototype : null;
    const fallback = (() => { try { return navigator.clipboard || null; } catch { return null; } })();
    const target = proto && typeof proto.writeText === 'function'
      ? proto
      : (fallback && typeof fallback.writeText === 'function' ? fallback : null);
    if (target) {
      patch(target, 'writeText', target.writeText);
      if (typeof target.write === 'function') patch(target, 'write', target.write);
    }
  } catch {}
  try {
    const docProto = typeof Document !== 'undefined' && Document.prototype ? Document.prototype : null;
    if (docProto && typeof docProto.execCommand === 'function') {
      const origExec = docProto.execCommand;
      Object.defineProperty(docProto, 'execCommand', {
        configurable: true,
        writable: true,
        value: function (command) {
          const args = Array.prototype.slice.call(arguments);
          const name = String(command || '').toLowerCase();
          const before = name === 'cut' ? selectionText() : '';
          let result;
          try {
            result = origExec.apply(this, args);
          } catch (err) {
            throw err;
          }
          try {
            if ((name === 'copy' || name === 'cut') && result) {
              const text = name === 'cut' ? before : selectionText();
              if (text) report({ text: text });
            }
          } catch {}
          return result;
        }
      });
    }
  } catch {}
})();`

export interface BrowserClipboardPayload {
  text: string
  html?: string
}

/** 校验 / 裁剪页面绑定回传的载荷；非法或空内容返回 null（不更新剪贴板） */
export function clipboardPayloadOf(raw: unknown): BrowserClipboardPayload | null {
  if (!raw || typeof raw !== 'object') return null
  const value = raw as { text?: unknown; html?: unknown }
  const text =
    typeof value.text === 'string' ? value.text.slice(0, CLIPBOARD_MAX_CHARS) : ''
  const html =
    typeof value.html === 'string' && value.html
      ? value.html.slice(0, CLIPBOARD_MAX_CHARS)
      : ''
  if (!text && !html) return null
  return html ? { text, html } : { text }
}
