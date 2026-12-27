/**
 * 生成承载 Ruffle（Flash WASM 运行时）的 iframe HTML。
 *
 * ruffle.js 与压缩后的 WASM 由插件服务端经 RPC 返回；
 * iframe 内解压 WASM 并把 Ruffle 的 WASM 请求重定向到 Blob URL，
 * SWF 作为 Blob URL 交给 player.load，CSP 禁止外部网络访问。
 */
import { runtimeControlsHtml, runtimeControlsCss, runtimeControlsScript } from './runtime-controls'

const SCRIPT_CLOSE = /<\/script/gi

function escapeForScript(source: string): string {
  return source.replace(SCRIPT_CLOSE, '<\\/script')
}

const CSP = "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob:; style-src 'unsafe-inline' blob:; worker-src blob:; connect-src blob: data:; img-src blob: data:; media-src blob: data:; font-src data: blob:"

let cachedHtml: string | null = null

export function getFlashHtml(): string {
  if (cachedHtml) return cachedHtml
  const bootstrap = `
(function () {
  function post(type, payload) {
    try { parent.postMessage(Object.assign({ source: 'multi-emulator-frame', type: type }, payload || {}), '*'); } catch (e) {}
  }
  window.addEventListener('error', function (event) {
    post('error', { message: (event && event.message) || 'Unknown error' });
  });
  window.addEventListener('unhandledrejection', function (event) {
    var reason = event && event.reason;
    post('error', { message: reason && reason.message ? reason.message : String(reason || 'Unknown error') });
  });
  function acceptsHostOrigin(eventOrigin, hostOrigin) {
    if (hostOrigin === 'file://' || hostOrigin === 'null') {
      return eventOrigin === 'null' || (hostOrigin === 'file://' && eventOrigin === 'file://');
    }
    return eventOrigin === hostOrigin;
  }
  function blobUrl(bytes, type) {
    return URL.createObjectURL(new Blob([bytes], { type: type || 'application/octet-stream' }));
  }
  function gunzip(bytes) {
    if (typeof DecompressionStream !== 'function') return Promise.reject(new Error('当前浏览器不支持解压运行时'));
    return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  }
  function loadScript(url) {
    return new Promise(function (resolve, reject) {
      var script = document.createElement('script');
      script.src = url;
      script.onload = function () { resolve(); };
      script.onerror = function () { reject(new Error('无法加载 Flash 运行时')); };
      document.head.appendChild(script);
    });
  }
  function boot(data) {
    try {
      var files = data.files || {};
      if (!files['ruffle.js'] || !files['ruffle_web_bg.wasm.gz']) throw new Error('Flash 运行时文件不完整');
      if (!(data.rom instanceof ArrayBuffer) || !data.rom.byteLength) throw new Error('Empty ROM');
      var romUrl = blobUrl(data.rom, 'application/x-shockwave-flash');
      gunzip(files['ruffle_web_bg.wasm.gz'])
        .then(function (wasm) {
          var wasmBlob = new Blob([wasm], { type: 'application/wasm' });
          var nativeFetch = window.fetch ? window.fetch.bind(window) : null;
          // Ruffle 先按 publicPath 解析出 wasm 文件名，再全局 fetch；这里按文件名命中并返回本地 WASM。
          window.fetch = function (input, init) {
            var url = typeof input === 'string' ? input : (input && (input.url || input.href)) || '';
            var base = url.split(/[?#]/)[0].split('/').pop();
            if (/^ruffle_web.*\\.wasm$/i.test(base)) {
              return Promise.resolve(new Response(wasmBlob, {
                status: 200,
                statusText: 'OK',
                headers: { 'Content-Type': 'application/wasm', 'Content-Length': String(wasmBlob.size) }
              }));
            }
            if (nativeFetch) return nativeFetch(input, init);
            return Promise.reject(new Error('fetch unavailable'));
          };
          // 必须在 ruffle.js 执行前给出绝对 publicPath：脚本本身来自 Blob URL，相对路径无法解析。
          window.RufflePlayer = window.RufflePlayer || {};
          window.RufflePlayer.config = Object.assign({}, window.RufflePlayer.config || {}, {
            publicPath: 'https://ruffle.local/'
          });
          return loadScript(blobUrl(files['ruffle.js'], 'text/javascript'));
        })
        .then(function () {
          var api = window.RufflePlayer && window.RufflePlayer.newest ? window.RufflePlayer.newest() : null;
          if (!api) throw new Error('Ruffle 未初始化');
          window.RufflePlayer.config = Object.assign({}, window.RufflePlayer.config || {}, {
            publicPath: 'https://ruffle.local/',
            allowFullscreen: true,
            showSwfDownload: false,
            splashScreen: false
          });
          var container = document.getElementById('ruffle-container');
          var player = api.createPlayer();
          player.style.width = '100%';
          player.style.height = '100%';
          container.appendChild(player);
          player.tabIndex = 0;
          window.__setEmulatorKeySink(function (key, pressed) {
            if (pressed && key.focus) player.focus();
            player.dispatchEvent(new KeyboardEvent(pressed ? 'keydown' : 'keyup', {
              key: key.key, code: key.code, keyCode: key.keyCode, which: key.keyCode,
              bubbles: true, composed: true, cancelable: true
            }));
          });
          try {
            player.addEventListener('FSCommand:navigate', function (event) {
              event.preventDefault();
              event.stopPropagation();
            });
          } catch (e) {}
          function blockNavigation(event) {
            var target = event && event.target;
            if (target && target.tagName === 'A') {
              event.preventDefault();
              event.stopPropagation();
            }
          }
          player.addEventListener('click', blockNavigation, true);
          container.addEventListener('click', blockNavigation, true);
          return player.load({
            url: romUrl,
            autoplay: 'on',
            unmuteOverlay: 'hidden',
            allowNetworking: 'internal',
            allowScriptAccess: false,
            allowFullscreen: true,
            fullscreenEnabled: true
          }).then(function () {
            post('ready');
            post('started');
          });
        })
        .catch(function (error) {
          post('error', { message: error && error.message ? error.message : String(error) });
        });
    } catch (error) {
      post('error', { message: error && error.message ? error.message : String(error) });
    }
  }
  window.addEventListener('message', function onMessage(event) {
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
`
  cachedHtml = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Flash · Ruffle</title>
<style>
html, body { margin: 0; width: 100%; height: 100%; overflow: hidden; background: #000; }
#ruffle-container { width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; }
#ruffle-container ruffle-player { width: 100% !important; height: 100% !important; display: block; }
${runtimeControlsCss}
</style>
</head>
<body>
<div id="runtime-stage"><div id="runtime-screen"><div id="ruffle-container"></div></div>${runtimeControlsHtml}</div>
<script>${escapeForScript(runtimeControlsScript)}</script>
<script>${escapeForScript(bootstrap)}</script>
</body>
</html>`
  return cachedHtml
}
