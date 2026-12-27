/**
 * 生成承载 js-dos 6.22.60（DOSBox WASM）的 iframe HTML。
 *
 * js-dos 的 wdosbox.js / wdosbox.wasm.js 由插件服务端经 RPC 返回；
 * iframe 内把运行时文件映射为 Blob URL，并拦截 XMLHttpRequest 的相对路径请求，
 * 游戏压缩包则作为 Blob URL 交给 js-dos 的 DosFS.extract 解压。
 */
import { runtimeControlsHtml, runtimeControlsCss, runtimeControlsScript } from './runtime-controls'

const SCRIPT_CLOSE = /<\/script/gi

function escapeForScript(source: string): string {
  return source.replace(SCRIPT_CLOSE, '<\\/script')
}

const CSP = "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob:; style-src 'unsafe-inline' blob:; worker-src blob:; connect-src blob: data:; img-src blob: data:; media-src blob: data:; font-src data: blob:"

let cachedHtml: string | null = null

export function getDosHtml(): string {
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
      script.onerror = function () { reject(new Error('无法加载 DOS 运行时')); };
      document.head.appendChild(script);
    });
  }
  function walk(FS, dir, prefix, out) {
    var entries;
    try { entries = FS.readdir(dir); } catch (e) { return; }
    for (var i = 0; i < entries.length; i++) {
      var name = entries[i];
      if (name === '.' || name === '..') continue;
      var full = dir === '/' ? '/' + name : dir + '/' + name;
      var stat;
      try { stat = FS.stat(full); } catch (e) { continue; }
      var rel = prefix ? prefix + '/' + name : name;
      if (FS.isDir(stat.mode)) {
        if (!prefix && /^(home|dev|tmp|proc)$/i.test(name)) continue;
        walk(FS, full, rel, out);
      } else {
        out.push({ path: rel, name: name });
      }
    }
  }
  function parseAutoexec(text) {
    var lines = String(text || '').split(/\\r?\\n/);
    var inAuto = false;
    var cmds = [];
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (!line || line.charAt(0) === '#') continue;
      if (/^\\[.*\\]$/.test(line)) { inAuto = /^\\[autoexec\\]$/i.test(line); continue; }
      if (!inAuto) continue;
      var lower = line.toLowerCase();
      if (/^@?echo\\b/.test(lower) || /^mount\\b/.test(lower) || /^[a-z]:$/.test(lower) || /^exit\\b/.test(lower) || /^cls\\b/.test(lower)) continue;
      cmds.push(line);
    }
    return cmds;
  }
  function launchArgs(fs, gameName) {
    var FS = fs.fs || (fs.em && fs.em.FS);
    if (!FS) return [];
    var files = [];
    walk(FS, '/', '', files);
    var lowerGame = String(gameName || '').replace(/\\.[^.]+$/, '').toLowerCase();
    function readText(path) {
      try { return FS.readFile(path, { encoding: 'utf8' }); } catch (e) { return ''; }
    }
    var confPath = files.some(function (f) { return f.path.toLowerCase() === '.jsdos/dosbox.conf'; })
      ? '/.jsdos/dosbox.conf'
      : files.some(function (f) { return f.path.toLowerCase() === 'dosbox.conf'; }) ? '/dosbox.conf' : '';
    if (confPath) {
      var cmds = parseAutoexec(readText(confPath));
      if (cmds.length) {
        var args = [];
        for (var i = 0; i < cmds.length; i++) { args.push('-c'); args.push(cmds[i]); }
        return args;
      }
    }
    var candidates = files.filter(function (f) { return /\\.(exe|com|bat)$/i.test(f.path); });
    if (!candidates.length) return [];
    function score(file) {
      var base = file.name.toLowerCase();
      var lower = file.path.toLowerCase();
      var value = 0;
      if (!/\\.(exe|com)$/i.test(base)) value -= 1;
      if (!file.path.includes('/')) value += 2;
      if (lowerGame && (base === lowerGame || base.indexOf(lowerGame) >= 0)) value += 5;
      if (/(start|play|run|game|main|launch|begin)/.test(base)) value += 3;
      if (/^(setup|install|uninst|readme|config|dos4gw|sound|snd|vga|mouse|keyb|himem|emm386)/.test(base)) value -= 10;
      return value;
    }
    candidates.sort(function (a, b) { return score(b) - score(a); });
    var target = candidates[0].path;
    var slash = target.lastIndexOf('/');
    var dir = slash >= 0 ? target.slice(0, slash) : '';
    var file = slash >= 0 ? target.slice(slash + 1) : target;
    var args = [];
    if (dir) { args.push('-c', 'cd ' + dir.replace(/\\//g, '\\\\')); }
    args.push('-c', file);
    return args;
  }
  function boot(data) {
    try {
      var files = data.files || {};
      if (!files['js-dos.js'] || !files['wdosbox.js'] || !files['wdosbox.wasm.gz']) throw new Error('DOS 运行时文件不完整');
      if (!(data.rom instanceof ArrayBuffer) || !data.rom.byteLength) throw new Error('Empty ROM');
      var wasmBytes, jsBlob, jsDosBlob;
      Promise.resolve()
        .then(function () { return gunzip(files['wdosbox.wasm.gz']); })
        .then(function (wasm) {
          wasmBytes = wasm;
          var wasmBlobUrl = blobUrl(wasm, 'application/wasm');
          jsBlob = blobUrl(files['wdosbox.js'], 'text/javascript');
          jsDosBlob = blobUrl(files['js-dos.js'], 'text/javascript');
          // js-dos 6.22 通过 XHR 相对路径取 wdosbox.js / wdosbox.wasm.js，把两者映射到 Blob URL。
          var nativeOpen = XMLHttpRequest.prototype.open;
          XMLHttpRequest.prototype.open = function (method, url) {
            var mapped = url;
            if (typeof url === 'string') {
              var base = url.split(/[?#]/)[0].split('/').pop();
              if (base === 'wdosbox.wasm.js' || base === 'wdosbox.wasm') mapped = wasmBlobUrl;
              else if (base === 'wdosbox.js') mapped = jsBlob;
            }
            var args = Array.prototype.slice.call(arguments);
            args[1] = mapped;
            return nativeOpen.apply(this, args);
          };
          return loadScript(jsDosBlob);
        })
        .then(function () {
          var canvas = document.getElementById('dos');
          var romUrl = blobUrl(data.rom, 'application/zip');
          var dosPromise = window.Dos(canvas, {
            wdosboxUrl: 'wdosbox.js',
            cycles: 'auto',
            autolock: false,
            splashScreen: false,
            // 自行渲染启动界面，避免 js-dos 内置 DosUi 往宿主 DOM 里塞覆盖层。
            onprogress: function () {}
          });
          return dosPromise.ready(function (fs, main) {
            Promise.resolve().then(function () {
              return fs.extract(romUrl);
            }).then(function () {
              URL.revokeObjectURL(romUrl);
              var args = launchArgs(fs, data.name);
              if (!args.length) throw new Error('未找到可执行的 DOS 程序（.exe / .com / .bat）');
              return Promise.resolve(main(args)).then(function (ci) {
                window.__setEmulatorKeySink(function (key, pressed) { ci.simulateKeyEvent(key.keyCode, pressed); });
                post('started');
              });
            }).catch(function (error) {
              post('error', { message: error && error.message ? error.message : String(error) });
            });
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
<title>DOS · js-dos</title>
<style>
html, body { margin: 0; width: 100%; height: 100%; overflow: hidden; background: #000; }
#dos { width: 100%; height: 100%; display: block; }
${runtimeControlsCss}
</style>
</head>
<body>
<div id="runtime-stage"><div id="runtime-screen"><canvas id="dos"></canvas></div>${runtimeControlsHtml}</div>
<script>${escapeForScript(runtimeControlsScript)}</script>
<script>${escapeForScript(bootstrap)}</script>
</body>
</html>`
  return cachedHtml
}
