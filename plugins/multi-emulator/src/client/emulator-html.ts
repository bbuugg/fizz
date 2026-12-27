/**
 * 生成承载 EmulatorJS（WASM 版 RetroArch 核心）的 iframe HTML。
 *
 * 为什么要把全部资源内联进 srcdoc：
 * - 插件前端 bundle 是 `new Function` 执行的单文件，没有相对 URL 可 fetch；
 * - 内联后离线可玩，也不会向第三方 CDN 发请求（ROM 文件只留在用户浏览器里）。
 *
 * 启动脚本不加载 EmulatorJS 的 loader.js，而是按 loader 的顺序直接内联各个源码文件；
 * 所选平台的核心（含 7z 包）与构建报告由父页面经插件 RPC 从服务端取来，随 boot 消息传入，
 * 再映射为 iframe 内部的 Blob URL，EmulatorJS 的 downloadFile 会直接走 fetch(blob:)。
 */
import { emulatorAssets } from 'virtual:multi-emulator-assets'

const SCRIPT_CLOSE = /<\/script/gi
const STYLE_CLOSE = /<\/style/gi

function escapeForScript(source: string): string {
  return source.replace(SCRIPT_CLOSE, '<\\/script')
}

function escapeForStyle(source: string): string {
  return source.replace(STYLE_CLOSE, '<\\/style')
}

function escapeJsonForScript(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c')
}

export function acceptsEmulatorOrigin(eventOrigin: string, hostOrigin: string): boolean {
  if (hostOrigin === 'file://' || hostOrigin === 'null') {
    return eventOrigin === 'null' || (hostOrigin === 'file://' && eventOrigin === 'file://')
  }
  return eventOrigin === hostOrigin
}

let cachedHtml: string | null = null

/** 构造一次后缓存：去掉 ROM 数据前的 iframe 文档最大也就 ~4MB，父组件重渲染不重复拼。 */
export function getEmulatorHtml(): string {
  if (cachedHtml) return cachedHtml

  let locale: unknown = {}
  try {
    locale = JSON.parse(emulatorAssets.locale)
  } catch {
    locale = {}
  }

  const config = {
    locale,
    extract7z: emulatorAssets.extract7z,
    extractzip: emulatorAssets.extractzip
  }

  const bootstrap = `
(function () {
  var CONFIG = __CONFIG__;
  var state = { started: false };

  // 权限策略可能拒绝 gamepad（srcdoc 沙箱 / file:// 宿主），navigator.getGamepads() 会抛 SecurityError；
  // EmulatorJS 构造 GamepadHandler 时同步轮询手柄，一处抛出会让整个游戏启动失败。兜底为无手柄。
  (function () {
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return;
    var original = navigator.getGamepads.bind(navigator);
    try {
      Object.defineProperty(navigator, 'getGamepads', {
        configurable: true,
        value: function () {
          try { return original(); } catch (e) { return []; }
        }
      });
    } catch (e) {}
  })();

  function post(type, payload) {
    try {
      parent.postMessage(Object.assign({ source: 'multi-emulator-frame', type: type }, payload || {}), '*');
    } catch (e) {}
  }

  // srcdoc / 沙箱环境里的 localStorage 可能不持久；改为由宿主页面持久化快照，
  // 每次启动传入，写入时上报（只接管 EmulatorJS 的 ejs-* 键）。
  function installStorage(initial) {
    var data = {};
    if (initial && typeof initial === 'object') {
      Object.keys(initial).forEach(function (key) {
        if (typeof initial[key] === 'string' && key.indexOf('ejs-') === 0) data[key] = initial[key];
      });
    }
    if (!Object.keys(data).length) {
      try {
        var native = window.localStorage;
        if (native) {
          for (var i = 0; i < native.length; i++) {
            var key = native.key(i);
            if (typeof key === 'string' && key.indexOf('ejs-') === 0) {
              var value = native.getItem(key);
              if (typeof value === 'string') data[key] = value;
            }
          }
        }
      } catch (e) {}
    }
    function sync() {
      post('storage', { entries: data });
    }
    var shim = {
      getItem: function (key) {
        key = String(key);
        return Object.prototype.hasOwnProperty.call(data, key) ? data[key] : null;
      },
      setItem: function (key, value) {
        key = String(key);
        data[key] = String(value);
        sync();
      },
      removeItem: function (key) {
        key = String(key);
        if (Object.prototype.hasOwnProperty.call(data, key)) {
          delete data[key];
          sync();
        }
      },
      clear: function () {
        Object.keys(data).forEach(function (key) { delete data[key]; });
        sync();
      },
      key: function (index) {
        var keys = Object.keys(data);
        return index >= 0 && index < keys.length ? keys[index] : null;
      }
    };
    Object.defineProperty(shim, 'length', {
      get: function () { return Object.keys(data).length; }
    });
    try {
      Object.defineProperty(window, 'localStorage', { configurable: true, get: function () { return shim; } });
    } catch (e) {
      try { window.localStorage = shim; } catch (e2) {}
    }
  }

  window.addEventListener('error', function (event) {
    post('error', { message: (event && event.message) || 'Unknown error' });
  });
  window.addEventListener('unhandledrejection', function (event) {
    var reason = event && event.reason;
    var message = (reason && reason.message) || '';
    // WASM 核心会尝试保持屏幕常亮；嵌入页权限被拒绝不代表游戏启动失败。
    if (state.started && reason && reason.name === 'NotAllowedError' && /wake[ -]?lock/i.test(message)) {
      event.preventDefault();
      post('warning', { message: message });
      return;
    }
    // 宿主权限策略拒绝全屏时 EJS 的内置按钮会留下未处理的 Promise 拒绝，降级为警告避免盖住游戏。
    if (state.started && /permissions policy/i.test(message) && /fullscreen|全屏/i.test(message)) {
      event.preventDefault();
      post('warning', { message: message });
      return;
    }
    post('error', { message: reason && reason.message ? reason.message : String(reason || 'Unknown error') });
  });

  function textToBlobUrl(text, type) {
    return URL.createObjectURL(new Blob([text], { type: type }));
  }

  function boot(data) {
    try {
      installStorage(data.storage);
      if (typeof window.EmulatorJS !== 'function') throw new Error('EmulatorJS runtime not loaded');
      var romBytes = data.rom instanceof ArrayBuffer ? new Uint8Array(data.rom) : data.rom;
      if (!romBytes || !romBytes.length) throw new Error('Empty ROM');
      var coreBytes = data.coreBytes instanceof ArrayBuffer ? new Uint8Array(data.coreBytes) : data.coreBytes;
      if (!coreBytes || !coreBytes.length) throw new Error('Empty core');
      var coreName = String(data.core || '');
      var system = String(data.system || 'nes');
      if (!coreName) throw new Error('Missing core name');

      var coreUrl = URL.createObjectURL(new Blob([coreBytes], { type: 'application/octet-stream' }));
      var filePaths = {};
      // EmulatorJS 固定按 basename 在 filePaths 里查本地资源；forceLegacyCores 只取 legacy 文件，
      // 这里把两个候选名都指向同一份核心，避免上游回落到 CDN。
      filePaths[coreName + '.json'] = textToBlobUrl(data.report || '{}', 'application/json');
      filePaths[coreName + '-legacy-wasm.data'] = coreUrl;
      filePaths[coreName + '-wasm.data'] = coreUrl;
      filePaths['extract7z.js'] = textToBlobUrl(CONFIG.extract7z, 'application/javascript');
      filePaths['extractzip.js'] = textToBlobUrl(CONFIG.extractzip, 'application/javascript');

      // 禁止上游在 localhost 上自动联网检查更新，版本由插件更新管理。
      class OfflineEmulator extends window.EmulatorJS {
        checkForUpdates() {}
        // 4.2.3 的 blob 分支读取 type，而调用方传 responseType；同时传入避免 JSON 被当作二进制。
        downloadFile(path, progress, notWithPath, opts) {
          opts = opts || {};
          return super.downloadFile(path, progress, notWithPath, Object.assign({}, opts, { type: opts.responseType }));
        }
      }
      var emulator = new OfflineEmulator('#game', {
        gameUrl: romBytes,
        dataPath: '',
        system: system,
        gameName: data.name || 'game',
        color: '#22c55e',
        startOnLoad: false,
        volume: 0.7,
        threads: false,
        forceLegacyCores: true,
        disableDatabases: true,
        language: data.language === 'en' ? 'en-US' : 'zh-CN',
        langJson: data.language === 'en' ? {} : CONFIG.locale,
        filePaths: filePaths,
        defaultControllers: data.defaultControllers,
        alignStartButton: 'center',
        backgroundColor: '#05070d',
        startBtnName: data.language === 'en' ? 'Start Game' : '开始游戏'
      });
      window.EJS_emulator = emulator;

      emulator.on('ready', function () { post('ready'); });
      emulator.on('start', function () { state.started = true; post('started'); });
      emulator.on('exit', function () { post('exited'); });

      var originalError = emulator.startGameError.bind(emulator);
      emulator.startGameError = function (message) {
        post('error', { message: String(message || '') });
        return originalError(message);
      };
    } catch (error) {
      post('error', { message: error && error.message ? error.message : String(error) });
    }
  }

  function acceptsHostOrigin(eventOrigin, hostOrigin) {
    // 桌面端 file:// 下 location.origin 与 MessageEvent.origin 可能分别为 "file://" 与 "null"。
    if (hostOrigin === 'file://' || hostOrigin === 'null') {
      return eventOrigin === 'null' || (hostOrigin === 'file://' && eventOrigin === 'file://');
    }
    return eventOrigin === hostOrigin;
  }

  window.addEventListener('message', function onMessage(event) {
    // srcdoc 的 location.origin 是 "null"，安全源通过 window.origin 继承宿主。
    if (event.source !== parent || !acceptsHostOrigin(event.origin, window.origin)) return;
    var data = event.data;
    if (!data || data.source !== 'multi-emulator-parent' || data.type !== 'boot') return;
    window.removeEventListener('message', onMessage);
    clearInterval(readyTimer);
    boot(data);
  });

  var readyTimer = setInterval(function () { post('frame-ready'); }, 250);
  post('frame-ready');
})();
`.replace('__CONFIG__', escapeJsonForScript(config))

  const scriptTags = emulatorAssets.scripts
    .map((source) => `<script>${escapeForScript(source)}</script>`)
    .join('\n')

  cachedHtml = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob:; style-src 'unsafe-inline'; worker-src blob:; connect-src blob: data:; img-src blob: data:; media-src blob: data:; font-src data:">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Multi-platform Emulator · WASM</title>
<style>
html, body { margin: 0; width: 100%; height: 100%; overflow: hidden; background: #05070d; }
#game { width: 100%; height: 100%; }
</style>
<style>${escapeForStyle(emulatorAssets.css)}</style>
</head>
<body>
<div id="game"></div>
${scriptTags}
<script>${escapeForScript(bootstrap)}</script>
</body>
</html>`

  return cachedHtml
}
