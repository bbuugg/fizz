/**
 * 从 config/build-version.json 读取版本号，为脚本与样式追加 ?v= 参数，避免缓存旧文件。
 * ES5 兼容（含 KaiOS / 旧 Firefox）。
 */
(function (global) {
  var VERSION_JSON = 'config/build-version.json';
  var integrity = {};
  var loader = global.document && document.currentScript;
  var loaderHash = loader && loader.integrity;
  var pageVersion = loader && /[?&]v=([^&#]+)/.exec(loader.src);

  function withV(url, v) {
    return url + (url.indexOf('?') >= 0 ? '&' : '?') + 'v=' + encodeURIComponent(v);
  }

  /** 固定 URL + 重新校验，避免每次启动制造一个新的缓存条目。 */
  function fetchVersionJson(profile, cb) {
    var x = new XMLHttpRequest();
    var finished = false;
    function done(err, data) {
      if (finished) return;
      finished = true;
      cb(err, data);
    }
    x.open('GET', VERSION_JSON, true);
    x.setRequestHeader('Cache-Control', 'no-cache');
    x.setRequestHeader('X-J2ME-Page', profile);
    x.timeout = 8000;
    x.onload = function () {
      if (x.status >= 200 && x.status < 300) {
        try {
          done(null, JSON.parse(x.responseText));
        } catch (e) {
          done(e);
        }
      } else {
        done(new Error('HTTP ' + x.status));
      }
    };
    x.onerror = function () {
      done(new Error('network'));
    };
    x.ontimeout = x.onabort = function () { done(new Error('version request timed out or aborted')); };
    x.send();
  }

  function loadScript(src, v, cb) {
    var s = document.createElement('script');
    s.type = 'text/javascript';
    // Dynamic classic scripts with async=false download in parallel but execute
    // in insertion order (also supported by Firefox 48 / Chrome 60).
    s.async = false;
    if (integrity[src]) s.integrity = integrity[src];
    s.src = withV(src, v);
    s.onload = function () {
      if (cb) cb(null);
    };
    s.onerror = function () {
      if (cb) cb(new Error('load ' + src));
    };
    var head = document.head || document.getElementsByTagName('head')[0];
    head.appendChild(s);
  }

  var web = global.J2MEWeb = {};
  // 类库通过 XHR 下载以保留进度和超时，不能直接使用脚本的 integrity 属性。
  web.verifyClasses = function (bytes) {
    var expected = integrity['java/classes.jar'];
    if (!expected || !global.crypto || !global.crypto.subtle) return bytes;
    return global.crypto.subtle.digest('SHA-256', bytes).then(function (hash) {
      if ('sha256-' + btoa(String.fromCharCode.apply(null, new Uint8Array(hash))) !== expected)
        throw Error('classes.jar 版本不一致，请重新加载');
      return bytes;
    });
  };
  // 校验版本后立即请求类库，播放器稍后接管同一个请求和进度。
  function startClasses(version) {
    var url = withV('java/classes.jar', version);
    var progress, percent = 0;
    var pending = new Promise(function (resolve, reject) {
      var xhr = new XMLHttpRequest();
      xhr.open('GET', url, true);
      if (integrity['java/classes.jar']) xhr.setRequestHeader('X-J2ME-Integrity', integrity['java/classes.jar']);
      xhr.responseType = 'arraybuffer';
      xhr.timeout = 60000;
      xhr.onprogress = function (e) {
        percent = e.lengthComputable && e.total ? e.loaded * 100 / e.total : -1;
        if (progress) progress(percent);
      };
      xhr.onload = function () {
        if (xhr.status >= 200 && xhr.status < 300 || xhr.status === 0 && xhr.response && location.protocol === 'file:') {
          percent = 100;
          if (progress) progress(percent);
          resolve(xhr.response);
        } else reject(Error(url + '：HTTP ' + xhr.status));
      };
      xhr.onerror = xhr.onabort = xhr.ontimeout = function (e) { reject(Error(url + '：' + e.type)); };
      xhr.send();
    }).then(web.verifyClasses);
    // 失败可能早于主脚本执行；交由原启动流程显示错误和重试入口。
    pending.catch(function () {});
    web.takeClasses = function (onProgress) {
      delete web.takeClasses;
      progress = onProgress;
      progress(percent);
      return pending;
    };
  }

  var optional = Object.create(null);
  web.loadOptionalScript = function (src, symbol) {
    if (global[symbol]) return Promise.resolve();
    if (optional[src]) return optional[src];
    optional[src] = new Promise(function (resolve, reject) {
      loadScript(src, global.__BUILD_VERSION__, function (err) {
        if (err || !global[symbol]) reject(err || new Error('缺少组件：' + symbol));
        else resolve();
      });
    }).catch(function (err) {
      delete optional[src];
      throw err;
    });
    return optional[src];
  };

  function loadScriptsOrdered(urls, v, done) {
    var remaining = urls.length;
    var finished = false;
    if (!remaining) {
      done(null);
      return;
    }
    function loaded(err) {
      if (finished) return;
      if (err || --remaining === 0) {
        finished = true;
        done(err);
      }
    }
    for (var i = 0; i < urls.length; i++) loadScript(urls[i], v, loaded);
  }

  function preloadScripts(urls, v) {
    var head = document.head || document.getElementsByTagName('head')[0];
    var probe = document.createElement('link');
    // Older browsers still use parallel ordered scripts after the CSS loads.
    if (!probe.relList || !probe.relList.supports || !probe.relList.supports('preload')) return;
    for (var i = 0; i < urls.length; i++) {
      var link = document.createElement('link');
      link.rel = 'preload';
      link.as = 'script';
      if (integrity[urls[i]]) link.integrity = integrity[urls[i]];
      link.href = withV(urls[i], v);
      head.appendChild(link);
    }
  }

  function warmVersionedCache() {}
  function ensureCss(linkId, href, v, cb) {
    var targetHref = withV(href, v);
    var el = document.getElementById(linkId);
    if (!el) {
      el = document.createElement('link');
      el.id = linkId;
      el.rel = 'stylesheet';
      el.type = 'text/css';
      var head = document.head || document.getElementsByTagName('head')[0];
      head.appendChild(el);
    }
    if (el.getAttribute('data-loaded-href') === targetHref) {
      if (cb) cb(null);
      return;
    }
    var finished = false;
    function done(err) {
      if (finished) return;
      finished = true;
      el.onload = null;
      el.onerror = null;
      if (cb) cb(err || null);
    }
    el.onload = function () {
      el.setAttribute('data-loaded-href', targetHref);
      done(null);
    };
    el.onerror = function () {
      done(new Error('load css ' + href));
    };
    if (integrity[href]) el.integrity = integrity[href];
    el.href = targetHref;
  }

  /**
   * 页面配置：head 与 body 合并预取，执行顺序保持不变。
   */
  var catalog = ['js/i18n.js', 'config/default.js', 'libs/compiled-method-cache.js',
    'bld/catalog.js', 'keyboard-layouts.js'];
  var PROFILES = {
    index: {
      css: 'style/index.css',
      cssId: 'app-css-index',
      head: catalog,
      body: ['gamelist.js', 'js/savemanager-index-ui.js', 'index.js', 'js/gamepad-config.js', 'js/gamepad-settings.js']
    },
    indexbatch: {
      css: 'style/index.css',
      cssId: 'app-css-index',
      head: catalog,
      body: ['js/savemanager-batch-ui.js', 'index.js', 'js/gamepad-config.js', 'js/gamepad-settings.js']
    },
    main: {
      css: 'style/main.css',
      cssId: 'app-css-main',
      head: [
        'js/i18n.js',
        'js/rawinflate.js',
        'js/webaudio-tinysynth.min.js',
        'config/default.js',
        'bld/native.js',

        'config/build.js',
        'config/urlparams.js',
        'libs/compiled-method-cache.js',
        'bld/j2me.js',

        'js/bluetooth.js',
        'bld/main-all.js',
        'js/emulator-speed.js',
        'js/device-profile.js',

        'keymap.js',





      ],
      body: []
    }
  };

  function installLongArithmetic(memory, version) {
    if (!global.fetch) return;
    // Both the interpreter and the JS JIT already call these helpers through ASM.
    // Start with the JS implementations and switch only after successful linking.
    Promise.resolve().then(function () {
      return global.fetch(withV('java/long.wasm', version), {integrity:integrity['java/long.wasm'] || ''});
    }).then(function (response) {
      if (!response.ok) throw Error('HTTP ' + response.status);
      return response.arrayBuffer();
    }).then(function (bytes) {
      return WebAssembly.instantiate(bytes, {env:{memory:memory, divideByZero:function () { TA(); }}});
    }).then(function (result) {
      var ops = result.instance.exports;
      if (typeof ops._lMul === 'function' && typeof ops._lDiv === 'function' &&
          typeof ops._lRem === 'function' && ASM.HEAPU8.buffer === memory.buffer) {
        ASM._lMul = ops._lMul;
        ASM._lDiv = ops._lDiv;
        ASM._lRem = ops._lRem;
      }
    }).catch(function () { /* Optional acceleration. */ });
  }

  // Canvas consumes each image synchronously, so one WASM surface can serve successive frames.
  function configureCanvasRaster(version) {
    if (!global.fetch || typeof global.ImageData !== 'function' ||
        /[?&]pixelWasm=0(?:&|$)/.test((global.location || {}).search)) return;
    var requested = false, raster, image, words, shorts;
    // Match the private scratch offset used by the WeChat pixel kernel.
    var pixelOffset = 1024;
    var maxBytes = 4 * 1024 * 1024;
    global.makeRasterImage = function (src, width, height, offset, stride, format) {
      var count = width * height;
      if (width <= 0 || height <= 0 || stride !== width || count < 1024 ||
          count * 4 + pixelOffset > maxBytes || offset < 0 || offset + count > src.length) return null;
      if (!raster) {
        if (!requested) {
          requested = true;
          Promise.resolve().then(function () {
            return global.fetch(withV('java/pixels.wasm', version), {integrity:integrity['java/pixels.wasm'] || ''});
          }).then(function (response) {
            if (!response.ok) throw Error('HTTP ' + response.status);
            return response.arrayBuffer();
          }).then(function (bytes) {
            return WebAssembly.instantiate(bytes);
          }).then(function (result) {
            var api = result.instance.exports;
            if (api.memory && typeof api.convert === 'function') raster = api;
          }).catch(function () { /* Use the existing JS converters. */ });
        }
        return null;
      }
      if (!image || image.width !== width || image.height !== height) {
        try {
          var extra = pixelOffset + count * 4 - raster.memory.buffer.byteLength;
          if (extra > 0) raster.memory.grow(Math.ceil(extra / 65536));
          var buffer = raster.memory.buffer;
          image = new ImageData(new Uint8ClampedArray(buffer, pixelOffset, count * 4), width, height);
          if (image.data.buffer !== buffer || image.data.byteOffset !== pixelOffset) throw Error('Copied ImageData');
          words = new Int32Array(buffer, pixelOffset, count);
          shorts = new Int16Array(buffer, pixelOffset, count);
        } catch (err) {
          raster = image = words = shorts = null;
          return null;
        }
      }
      var input = format === 2 ? shorts : words;
      input.set(src.length === count ? src : src.subarray(offset, offset + count));
      raster.convert(pixelOffset, count, format);
      return image;
    };
  }

  function configureVmWasm(version) {
    if (!global.WebAssembly || !global.WebAssembly.Memory ||
        /[?&]wasm=0(?:&|$)/.test((global.location || {}).search)) return;
    configureCanvasRaster(version);
    var memory;
    global.createVmHeap = function (size) {
      try {
        memory = new WebAssembly.Memory({initial: size / 65536, maximum: size / 65536});
        installLongArithmetic(memory, version);
        return memory.buffer;
      } catch (err) { return new ArrayBuffer(size); }
    };
    web.installRaster = function (pack, dir) {
      if (!memory) return;
      return new Promise(function (resolve) {
        // A late download or compilation must not change bindings after boot.
        var active = true;
        var timeout = setTimeout(finish, 4000);
        function finish(err) {
          if (!active) return;
          active = false;
          clearTimeout(timeout);
          if (err) console.warn(pack + ': JS fallback', err.message);
          resolve();
        }
        loadScript('js/' + pack + '-pack.js', version, function (err) {
          if (!active) return;
          var install = global.installCatalogRaster;
          if (err || !install) return finish(err);
          delete global.installCatalogRaster;
          Promise.resolve().then(function () {
            return install(dir, memory, function () { return active; });
          }).then(function () { finish(); }, finish);
        });
      });
    };
  }

  global.__BUILD_VERSION__ = '';

  /**
   * @param {string} profileName - 'index' | 'indexbatch' | 'main'
   * @param {function(Error|null)=} onReady - CSS + 全部脚本加载完成后回调
   */
  global.loadVersionedPage = function (profileName, onReady) {
    var prof = PROFILES[profileName];
    if (!prof) {
      if (onReady) onReady(new Error('unknown profile: ' + profileName));
      return;
    }
    fetchVersionJson(profileName, function (err, data) {
      var key = 'j2me.lastBuild:' + (global.location || {}).pathname;
      var v = !err && data && data.version ? String(data.version) : '';
      if (!v) {
        data = null;
        try {
          v = global.localStorage.getItem(key);
          var previous = JSON.parse(global.localStorage.getItem(key + ':manifest'));
          if (previous && previous.version === v) data = previous;
        } catch (_) {}
        // 发布页只能复用本版完整清单；临时版本仅供无版本号的开发页使用。
        if (pageVersion && (!v || pageVersion[1] !== encodeURIComponent(v) || !data || !data.integrity ||
            !data.integrity['js/load-versioned.js'] || (loaderHash && data.integrity['js/load-versioned.js'] !== loaderHash))) {
          if (onReady) onReady(Error('版本清单不可用：' + (err ? err.message : '缺少版本号')));
          return;
        }
        if (!v) v = 'transient-' + Date.now();
      }
      web.integrity = data && data.integrity;
      integrity = web.integrity || {};
      if ((pageVersion && pageVersion[1] !== encodeURIComponent(v)) ||
          (loaderHash && web.integrity && integrity['js/load-versioned.js'] !== loaderHash)) {
        if (onReady) onReady(Error('页面和加载器版本不一致，请重新加载'));
        return;
      }
      global.__BUILD_VERSION__ = v;
      web.jitVersion = data && data.jitVersion || v;
      try {
        console.log('[build] version=' + v);
      } catch (eLog) {}

      if (profileName === 'main') {
        startClasses(v);
        configureVmWasm(v);
      }
      var scripts = prof.head.concat(prof.body || []);
      // 编码回退必须先于虚拟机执行，支持原生 UTF-8 和 GBK 时不下载。
      try {
        if (typeof global.TextEncoder !== 'function') throw Error('缺少 TextEncoder');
        new global.TextDecoder('gbk');
      } catch (_) {
        scripts.unshift('js/encoding.js');
      }
      ensureCss(prof.cssId || 'app-css', prof.css, v, function (cssErr) {
        if (cssErr) {
          if (onReady) onReady(cssErr);
          return;
        }
        var scriptsReady;
        if (profileName === 'main') web.scriptsReady = new Promise(function(resolve) { scriptsReady = resolve; });
        loadScriptsOrdered(scripts, v, function (scriptErr) {
          if (scriptsReady) scriptsReady(scriptErr);
          if (!scriptErr && v.indexOf('transient-') !== 0) {
            try {
              global.localStorage.setItem(key, v);
              if (data) global.localStorage.setItem(key + ':manifest', JSON.stringify(data));
            } catch (_) {}
            var assets = scripts.concat([prof.css, 'js/load-versioned.js']);
            if (profileName === 'main') {
              web.warmPlayer = function (downloads, sizes) { warmVersionedCache(profileName, assets, v, downloads, sizes); };
            } else warmVersionedCache(profileName, assets, v);
          }
          if (onReady) onReady(scriptErr || null);
        });
      });
      preloadScripts(scripts, v);
    });
  };
})(typeof window !== 'undefined' ? window : this);
