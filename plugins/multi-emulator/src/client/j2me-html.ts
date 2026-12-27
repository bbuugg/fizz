/**
 * 生成承载 J2ME 运行时（j2me.js / pluotsorbet 派生）的 iframe HTML。
 *
 * 运行时文件由插件服务端经 RPC 返回；iframe 内建立「相对路径 -> Blob URL」映射，
 * 拦截 XHR / fetch / 动态 script、link、worker、AudioWorklet 等加载入口，使运行时仍按原始相对路径工作。
 * 少数以 import.meta.url / document.currentScript 推导自身路径的资源（LibAdlMidi）在生成 Blob 前改写。
 * 游戏 JAR 以 Blob URL 写入 window.javaGameConfig.jars，不离开用户浏览器。
 */
const SCRIPT_CLOSE = /<\/script/gi

function escapeForScript(source: string): string {
  return source.replace(SCRIPT_CLOSE, '<\\/script')
}

const CSP = "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob:; style-src 'unsafe-inline' blob:; worker-src blob:; connect-src blob: data:; img-src blob: data:; media-src blob: data:; font-src data: blob:"

const SKELETON = `
<div id="j2me-stage">
<div id="display-container" dir="ltr">
  <div id="display">
    <section id="sidebar" hidden><nav><ul></ul></nav></section>
    <section id="drawer">
      <header hidden><h1 id="display_title"></h1><div id="display_ticker"></div></header>
      <div id="main">
        <canvas id="canvas"></canvas>
        <div id="download-screen" hidden>
          <div class="loading-overlay-card"><progress class="loading-progress-bar" max="100"></progress></div>
        </div>
        <div id="splash-screen" hidden><h1 class="title"></h1></div>
        <div id="midlet-selector-screen" hidden><div class="midlet-selector-list"></div></div>
        <div id="main2" style="display:none">
          <input id="password-editor" class="text-editor" type="password">
          <input id="tel-editor" class="text-editor" type="tel">
          <input id="number-editor" class="text-editor" type="number">
          <input id="email-editor" class="text-editor" type="email">
          <input id="url-editor" class="text-editor" type="url">
          <div id="textarea-editor" class="text-editor" contenteditable="true"></div>
          <div id="hidden-textarea-editor" class="text-editor"></div>
          <button id="back-button">返回</button>
        </div>
      </div>
    </section>
  </div>
  <div id="exit-screen" class="screen"></div>
  <div id="background-screen"></div>
  <form role="dialog" data-type="confirm" class="lcdui-alert" id="lcdui-alert" style="display:none">
    <section><h1 class="title"></h1><p class="text"></p><p style="border-top:0"><progress style="display:none"></progress></p></section>
    <menu><button class="button0" style="display:none"></button><button class="button1" style="display:none"></button><button class="button2" style="display:none"></button></menu>
  </form>
  <div class="lcdui-textbox" id="lcdui-textbox" style="display:none">
    <div class="lcdui-textbox-card">
      <section><h1 class="title"></h1><div class="textbox-fields"></div></section>
      <menu><button class="button0" style="display:none"></button><button class="button1" style="display:none"></button><button class="button2" style="display:none"></button></menu>
    </div>
  </div>
  <form role="dialog" data-type="confirm" class="sms-listener-prompt" id="sms-listener-prompt" style="display:none">
    <section><h1>短信验证</h1><p class="verificationText"></p><input type="text" placeholder="输入验证码"><p class="timeLeft"></p><progress class="timeLeftBar" value="0" max="100"></progress></section>
    <menu><button class="cancel">取消</button><button class="recommend">完成</button></menu>
  </form>
  <form role="dialog" data-type="confirm" class="nokia-fileui-prompt" id="nokia-fileui-prompt" style="display:none">
    <section><h1>选择文件</h1><p><input type="file" name="nokia-fileui-file"></p></section>
    <menu><button class="cancel">取消</button><button class="recommend">完成</button></menu>
  </form>
  <form role="dialog" data-type="confirm" class="download-failure-dialog" id="download-failure-dialog" style="display:none">
    <section><h1 class="download-dialog-text">下载失败</h1><p>游戏下载失败，请重试。</p></section>
    <menu><button class="recommend">重试</button></menu>
  </form>
  <div id="lcdui-overlay-container"></div>
</div>
<div id="java-keys" class="java-keys" aria-label="Java 虚拟按键">
  <div class="java-soft">
    <button type="button" class="key" data-key="choice">左软</button>
    <button type="button" class="key" data-key="ok">确认</button>
    <button type="button" class="key" data-key="back">右软</button>
  </div>
  <div class="java-dpad">
    <button type="button" class="key" data-key="up" style="grid-area:u">▲</button>
    <button type="button" class="key" data-key="left" style="grid-area:l">◀</button>
    <button type="button" class="key" data-key="ok" style="grid-area:c">OK</button>
    <button type="button" class="key" data-key="right" style="grid-area:r">▶</button>
    <button type="button" class="key" data-key="down" style="grid-area:d">▼</button>
  </div>
  <div class="java-digits">
    <button type="button" class="key" data-key="num1">1</button>
    <button type="button" class="key" data-key="num2">2</button>
    <button type="button" class="key" data-key="num3">3</button>
    <button type="button" class="key" data-key="num4">4</button>
    <button type="button" class="key" data-key="num5">5</button>
    <button type="button" class="key" data-key="num6">6</button>
    <button type="button" class="key" data-key="num7">7</button>
    <button type="button" class="key" data-key="num8">8</button>
    <button type="button" class="key" data-key="num9">9</button>
    <button type="button" class="key" data-key="star">*</button>
    <button type="button" class="key" data-key="num0">0</button>
    <button type="button" class="key" data-key="pound">#</button>
  </div>
</div>
</div>`

const LAYOUT_CSS = `
html, body { margin: 0; width: 100%; height: 100%; overflow: hidden; background: #000; color: #fff; font-family: system-ui, -apple-system, 'Segoe UI', sans-serif; }
#j2me-stage { width: 100%; height: 100%; display: flex; flex-direction: column; background: #000; }
#display-container { position: relative; flex: 1 1 auto; width: 100%; min-height: 0; overflow: hidden; }
#display, #drawer, #main { width: 100%; height: 100%; min-height: 0; overflow: hidden; }
#main { display: grid; place-items: center; position: relative; }
#canvas { display: block; touch-action: none; max-width: none; max-height: none; background: #000; }
.screen { display: none; }
#drawer header { position: relative; z-index: 5; display: flex; flex-direction: column; align-items: center; padding: 4px 8px; background: #111; color: #fff; font-size: 13px; }
#display_title { margin: 0; font-size: 14px; font-weight: 600; }
#display_ticker { overflow: hidden; white-space: nowrap; max-width: 100%; font-size: 12px; color: #ddd; }
#download-screen { position: absolute; inset: 0; z-index: 30; display: flex; align-items: center; justify-content: center; background: rgba(0, 0, 0, 0.72); }
.loading-overlay-card { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 16px 20px; border-radius: 10px; background: #1c1c1e; color: #fff; font-size: 13px; }
.loading-progress-bar { width: 180px; height: 6px; accent-color: #0a84ff; }
#splash-screen, #midlet-selector-screen { position: absolute; inset: 0; z-index: 25; display: none; flex-direction: column; align-items: center; justify-content: center; background: #000; color: #fff; }
#main2 { position: absolute; left: 0; right: 0; bottom: 0; z-index: 35; padding: 6px; background: #111; }
.text-editor { width: 100%; box-sizing: border-box; min-height: 32px; padding: 6px 8px; border: 1px solid #444; border-radius: 6px; background: #222; color: #fff; font-size: 14px; }
#background-screen { position: absolute; inset: 0; z-index: 10; pointer-events: none; }
#exit-screen { position: absolute; inset: 0; z-index: 40; display: none; align-items: center; justify-content: center; background: rgba(0, 0, 0, 0.86); color: #fff; font-size: 14px; }
#lcdui-overlay-container { position: absolute; z-index: 20; overflow: hidden; pointer-events: none; }
#lcdui-overlay-container > .visible { pointer-events: auto; }
#lcdui-overlay-container > form, #lcdui-overlay-container > .lcdui-textbox, #lcdui-overlay-container > .lcdui-list, #lcdui-overlay-container > .lcdui-alert { position: absolute; inset: 0; margin: 0; box-sizing: border-box; display: flex; flex-direction: column; background: var(--bg-card, #1c1c1e); color: var(--text-primary, #fff); font-size: 14px; }
#lcdui-overlay-container section { flex: 1; min-height: 0; overflow: auto; padding: 12px; }
#lcdui-overlay-container h1.title { margin: 0 0 8px; font-size: 16px; font-weight: 600; }
#lcdui-overlay-container p { margin: 6px 0; }
#lcdui-overlay-container menu { display: flex; flex: none; gap: 6px; justify-content: flex-end; padding: 8px; background: var(--bg-menu, #2c2c2e); }
#lcdui-overlay-container menu button { flex: 0 0 auto; min-width: 64px; padding: 6px 12px; border: 1px solid var(--border-color, #48484a); border-radius: 8px; background: var(--btn-bg, #3a3a3c); color: var(--btn-color, #fff); font-size: 13px; }
#lcdui-overlay-container menu button.recommend { background: var(--accent-color, #0a84ff); color: #fff; }
#lcdui-overlay-container .textbox-fields { display: flex; flex-direction: column; gap: 8px; }
#lcdui-overlay-container input.textbox-input, #lcdui-overlay-container textarea.textbox-input { width: 100%; box-sizing: border-box; padding: 6px 8px; border: 1px solid var(--border-input, #48484a); border-radius: 6px; background: var(--bg-input, #2c2c2e); color: var(--text-primary, #fff); font-size: 14px; }
#lcdui-overlay-container .choice-item, #lcdui-overlay-container .string-item { padding: 6px 8px; border-bottom: 1px solid var(--border-separator, #38383a); }
#lcdui-overlay-container .choice-item.selected, #lcdui-overlay-container .overlay-focus { background: var(--accent-bg-selected, rgba(10, 132, 255, 0.25)); }
#sidebar { display: none !important; }
#java-keys { display: none; flex: none; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; padding: 8px 10px max(8px, env(safe-area-inset-bottom)); background: #111; user-select: none; touch-action: none; }
#java-keys button.key { touch-action: none; border: 1px solid #3a4354; border-radius: 10px; background: #222c3c; color: #f1f5f9; font-size: 15px; font-weight: 600; padding: 0; min-width: 42px; min-height: 40px; }
#java-keys button.key:active, #java-keys button.key.pressed { background: #0a84ff; border-color: #0a84ff; color: #fff; }
.java-soft { display: flex; flex-wrap: wrap; gap: 6px; justify-content: center; }
.java-dpad { display: grid; grid-template-areas: '. u .' 'l c r' '. d .'; gap: 4px; }
.java-dpad button { min-width: 44px; min-height: 40px; }
.java-digits { display: grid; grid-template-columns: repeat(3, minmax(36px, 1fr)); gap: 4px; width: min(42vw, 190px); }
@media (pointer: coarse) { #java-keys { display: flex; } }
@media (pointer: coarse) and (orientation: landscape) and (max-height: 520px) { #java-keys { gap: 6px; padding-block: 4px; } }
`

let cachedHtml: string | null = null

export function getJ2meHtml(): string {
  if (cachedHtml) return cachedHtml
  const bootstrap = String.raw`
(function () {
  var runtimePaths = {};
  // 上游只在真正退出 / 选择 MIDlet 时显式显示这些节点，初始不能被 ID 规则顶开。
  document.getElementById('exit-screen').style.display = 'none';
  document.getElementById('midlet-selector-screen').style.display = 'none';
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
  function mimeOf(path) {
    var lower = path.toLowerCase();
    if (/\.js$/.test(lower)) return 'text/javascript';
    if (/\.css$/.test(lower)) return 'text/css';
    if (/\.json$/.test(lower)) return 'application/json';
    if (/\.wasm$/.test(lower)) return 'application/wasm';
    if (/\.png$/.test(lower)) return 'image/png';
    if (/\.jar$/.test(lower)) return 'application/java-archive';
    if (/\.woff2?$/.test(lower)) return 'font/woff';
    if (/\.ttf$/.test(lower)) return 'font/ttf';
    return 'application/octet-stream';
  }
  function normalizePath(value, base) {
    value = String(value || '').split(/[?#]/)[0];
    if (/^(blob:|data:)/i.test(value)) return '';
    if (/^https?:/i.test(value)) {
      try {
        var parsed = new URL(value);
        if (parsed.host !== 'j2me.local' && window.origin && parsed.origin !== window.origin) return '';
        value = parsed.pathname;
      } catch (e) { return ''; }
    }
    if (base) value = base + value;
    while (value.charAt(0) === '/' || value.slice(0, 2) === './') {
      value = value.charAt(0) === '/' ? value.slice(1) : value.slice(2);
    }
    if (value.indexOf('j2me-runtime/') === 0) value = value.slice('j2me-runtime/'.length);
    var parts = [];
    var segments = value.split('/');
    for (var i = 0; i < segments.length; i++) {
      var segment = segments[i];
      if (!segment || segment === '.') continue;
      if (segment === '..') parts.pop();
      else parts.push(segment);
    }
    return parts.join('/');
  }
  function lookup(url, base) {
    var path = normalizePath(url, base);
    return path && runtimePaths[path] ? runtimePaths[path] : '';
  }
  function mapUrl(url, base) {
    if (typeof url !== 'string') return url;
    var mapped = lookup(url, base);
    return mapped || url;
  }
  function rewriteScript(path, text) {
    if (path === 'js/adlmidi-player.js') {
      return text.replace(/function resolveUrl\(path\)\s*\{[^}]*\}/, "function resolveUrl(path) { return window.__j2meResolveUrl('js/' + path); }");
    }
    if (path === 'js/libadlmidi/dist/libadlmidi.light.core.js' || path === 'js/libadlmidi/dist/libadlmidi.full.core.js') {
      return text.split('import.meta.url').join(JSON.stringify('https://j2me.local/' + path));
    }
    return null;
  }
  function patchProperty(ctorName, prop) {
    var Ctor = window[ctorName];
    if (!Ctor || !Ctor.prototype) return;
    var desc = Object.getOwnPropertyDescriptor(Ctor.prototype, prop);
    if (!desc || !desc.set || !desc.configurable) return;
    Object.defineProperty(Ctor.prototype, prop, {
      configurable: true,
      enumerable: desc.enumerable,
      get: desc.get,
      set: function (value) { return desc.set.call(this, mapUrl(value)); }
    });
  }
  function installUrlMapping() {
    patchProperty('HTMLScriptElement', 'src');
    patchProperty('HTMLLinkElement', 'href');
    patchProperty('HTMLImageElement', 'src');
    patchProperty('HTMLMediaElement', 'src');
    var nativeSetAttribute = Element.prototype.setAttribute;
    Element.prototype.setAttribute = function (name, value) {
      var lower = String(name).toLowerCase();
      if (lower === 'src' || lower === 'href') value = mapUrl(value);
      return nativeSetAttribute.call(this, name, value);
    };
    var nativeAppendChild = Node.prototype.appendChild;
    Node.prototype.appendChild = function (node) {
      // load-versioned.js 会预加载脚本；Blob URL 不需要预加载，跳过避免无意义请求。
      if (node && node.tagName === 'LINK' && String(node.rel).toLowerCase() === 'preload') return node;
      return nativeAppendChild.call(this, node);
    };
    var nativeOpen = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (method, url) {
      var args = Array.prototype.slice.call(arguments);
      if (typeof url === 'string') args[1] = mapUrl(url);
      return nativeOpen.apply(this, args);
    };
    var nativeFetch = window.fetch ? window.fetch.bind(window) : null;
    window.fetch = function (input, init) {
      if (typeof input === 'string') {
        var mapped = mapUrl(input);
        if (mapped !== input) return nativeFetch(mapped, init);
      }
      if (nativeFetch) return nativeFetch(input, init);
      return Promise.reject(new Error('fetch unavailable'));
    };
    if (window.Worker) {
      var NativeWorker = window.Worker;
      var WrappedWorker = function (url, options) {
        return new NativeWorker(typeof url === 'string' ? mapUrl(url) : url, options);
      };
      WrappedWorker.prototype = NativeWorker.prototype;
      window.Worker = WrappedWorker;
    }
    if (window.AudioWorklet && AudioWorklet.prototype.addModule) {
      var nativeAddModule = AudioWorklet.prototype.addModule;
      AudioWorklet.prototype.addModule = function (url, options) { return nativeAddModule.call(this, mapUrl(url), options); };
    }
  }
  function rewriteCss(text) {
    return text.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, function (match, quote, ref) {
      var mapped = lookup(ref, 'style/');
      return mapped ? 'url("' + mapped + '")' : match;
    });
  }
  function fitCanvas(canvasSize) {
    var canvas = document.getElementById('canvas');
    var container = document.getElementById('display-container');
    if (!canvas || !container) return;
    var match = /^size-(\d+)x(\d+)$/.exec(String(canvasSize || ''));
    if (!match) return;
    var width = Number(match[1]);
    var height = Number(match[2]);
    var scale = Math.min(container.clientWidth / width, container.clientHeight / height);
    if (!(scale > 0)) return;
    canvas.style.width = Math.round(width * scale) + 'px';
    canvas.style.height = Math.round(height * scale) + 'px';
    if (typeof window.syncLCDUIOverlayBounds === 'function') {
      try { window.syncLCDUIOverlayBounds(); } catch (e) {}
    }
  }
  function bindVirtualKeys() {
    var buttons = document.querySelectorAll('#java-keys button[data-key]');
    Array.prototype.forEach.call(buttons, function (button) {
      var name = button.getAttribute('data-key');
      function press(event) {
        event.preventDefault();
        try { button.setPointerCapture(event.pointerId); } catch (e) {}
        button.classList.add('pressed');
        if (typeof window.sendKeyPress === 'function') window.sendKeyPress(name, true);
      }
      function release() {
        button.classList.remove('pressed');
        if (typeof window.sendKeyRelease === 'function') window.sendKeyRelease(name);
      }
      button.addEventListener('pointerdown', press);
      button.addEventListener('pointerup', release);
      button.addEventListener('pointercancel', release);
      button.addEventListener('lostpointercapture', release);
    });
  }
  function boot(data) {
    try {
      var files = data.files || {};
      if (!files['bld/main-all.js'] || !files['java/classes.jar'] || !files['js/load-versioned.js']) {
        throw new Error('J2ME 运行时文件不完整');
      }
      if (!(data.rom instanceof ArrayBuffer) || !data.rom.byteLength) throw new Error('Empty ROM');
      var decoder = new TextDecoder();
      var encoder = new TextEncoder();
      Object.keys(files).forEach(function (path) {
        if (path === 'style/main.css' || path === 'js/libadlmidi/src/core.js') return;
        var bytes = files[path];
        if (path === 'config/build-version.json') {
          var manifest = {};
          try { manifest = JSON.parse(decoder.decode(bytes)); } catch (e) { manifest = {}; }
          // 运行时文件来自本地 Blob，不能再用 SRI 校验，否则 blob 脚本会被拒绝执行。
          manifest.integrity = {};
          runtimePaths[path] = blobUrl(encoder.encode(JSON.stringify(manifest)), 'application/json');
          return;
        }
        if (/\.js$/i.test(path)) {
          var rewritten = rewriteScript(path, decoder.decode(bytes));
          if (rewritten !== null) bytes = encoder.encode(rewritten);
        }
        runtimePaths[path] = blobUrl(bytes, mimeOf(path));
      });
      if (files['js/libadlmidi/src/core.js']) {
        var coreText = decoder.decode(files['js/libadlmidi/src/core.js']);
        var structUrl = runtimePaths['js/libadlmidi/src/utils/struct.js'];
        var constantsUrl = runtimePaths['js/libadlmidi/src/utils/constants.js'];
        if (structUrl && constantsUrl) {
          coreText = coreText.split('"./utils/struct.js"').join(JSON.stringify(structUrl));
          coreText = coreText.split('"./utils/constants.js"').join(JSON.stringify(constantsUrl));
        }
        coreText = coreText.split('import.meta.url').join(JSON.stringify('https://j2me.local/js/libadlmidi/src/core.js'));
        runtimePaths['js/libadlmidi/src/core.js'] = blobUrl(encoder.encode(coreText), 'text/javascript');
      }
      if (files['style/main.css']) {
        var styleText = rewriteCss(decoder.decode(files['style/main.css']));
        runtimePaths['style/main.css'] = blobUrl(encoder.encode(styleText), 'text/css');
      }
      window.__j2meResolveUrl = function (path) {
        var mapped = lookup(path);
        if (!mapped) throw new Error('未找到运行时文件: ' + path);
        return mapped;
      };
      installUrlMapping();
      var canvasSize = String(data.canvasSize || 'size-240x320');
      var romUrl = blobUrl(data.rom, 'application/java-archive');
      // 上游用冒号分隔 JAR 列表；Blob URL 只能放在映射表，不能直接作为配置值。
      // 稳定的游戏路径也让 RMS 存档在重启后仍能找到（不用随机 Blob UUID 做身份）。
      var jarPath = 'games/' + encodeURIComponent(String(data.gameId || data.name || 'game.jar'));
      runtimePaths[jarPath] = romUrl;
      window.javaGameConfig = {
        jars: jarPath,
        jad: '',
        canvasSize: canvasSize,
        gameresize: 'resize-auto',
        keyLayout: 'nokia',
        midimode: '6',
        runtimeCompilation: '1',
        speed: '1'
      };
      var canvas = document.getElementById('canvas');
      if (canvas) canvas.addEventListener('canvasresize', function () { fitCanvas(canvasSize); });
      window.addEventListener('resize', function () { fitCanvas(canvasSize); });
      document.addEventListener('pointerdown', function () { try { window.focus(); } catch (e) {} });
      bindVirtualKeys();
      // 下载失败等错误会写入下载界面里的 alert 节点。
      var downloadScreen = document.getElementById('download-screen');
      if (downloadScreen && window.MutationObserver) {
        var observer = new MutationObserver(function () {
          var alert = downloadScreen.querySelector('[role=alert]');
          if (alert && alert.textContent) post('error', { message: alert.textContent.slice(0, 1000) });
        });
        observer.observe(downloadScreen, { subtree: true, childList: true, attributes: true });
      }
      var scriptsReady = new Promise(function (resolve, reject) {
        var script = document.createElement('script');
        script.src = 'js/load-versioned.js';
        script.onload = function () { resolve(); };
        script.onerror = function () { reject(new Error('无法加载 J2ME 版本加载器')); };
        document.head.appendChild(script);
      });
      scriptsReady.then(function () {
        window.loadVersionedPage('main', function (error) {
          if (error) throw error;
          // 游戏退出时运行时默认跳转 /j2me；插件内改为保留退出画面并通知父窗口。
          var nativeLeave = window.j2meLeavePlayer;
          if (typeof nativeLeave === 'function') {
            window.j2meLeavePlayer = function () {
              return nativeLeave(function () { post('exited'); });
            };
          }
          fitCanvas(canvasSize);
          post('ready');
          if (window.MutationObserver) {
            var startObserver = new MutationObserver(function () {
              if (document.documentElement.classList.contains('app-keypad-ready')) {
                fitCanvas(canvasSize);
                post('started');
                startObserver.disconnect();
              }
            });
            startObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
          }
        });
      }).catch(function (error) {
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
<title>J2ME</title>
<style>${LAYOUT_CSS}</style>
</head>
<body>
${SKELETON}
<script>${escapeForScript(bootstrap)}</script>
</body>
</html>`
  return cachedHtml
}
