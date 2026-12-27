// Cached pages used global hooks before the web host moved to J2MEWeb.
// The old batch URLs also serve this bridge; never initialize storage twice.
if (!window.J2MEWeb) {
  window.J2MEWeb = {
    scriptsReady: window.playerScriptsReady,
    loadOptionalScript: window.loadOptionalScript || function (src, symbol) {
      if (window[symbol]) return Promise.resolve();
      return loadScript(src + '?v=' + encodeURIComponent(window.__BUILD_VERSION__ || '1')).then(function () {
        if (!window[symbol]) throw Error('缺少组件：' + symbol);
      });
    }
  };
}
