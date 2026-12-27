/* J2ME emulator speed control. Keep ES5 syntax for KaiOS/older Firefox.
 *
 * Speeds up or slows down MIDlet time by scaling:
 *   - System.currentTimeMillis / JVM.monotonicTimeMillis (virtual clock)
 *   - Thread.sleep and Object.wait timeouts
 *   - DisplayDevice.refresh0 vsync / maxFps waits
 *
 * URL: ?speed=2  (also accepts 2x / x2). Range 0.5–16, default 1.
 */
(function (global) {
  'use strict';

  var MIN_RATE = 0.5;
  var MAX_RATE = 16;
  var RATES = [0.5, 0.75, 1, 1.5, 2, 3, 4, 6, 8, 12, 16];

  var rate = 1;
  var hostBase = hostNow();
  var virtualBase = (typeof performance !== 'undefined' && performance.now) ? hostBase : 0;
  var epochOffset = Date.now() - virtualBase;


  function clampRate(value) {
    if (!(value > 0) || value !== value) return 1;
    if (value < MIN_RATE) return MIN_RATE;
    if (value > MAX_RATE) return MAX_RATE;
    return value;
  }

  function nearestRate(value) {
    var target = clampRate(value);
    var best = RATES[0];
    var bestDist = Math.abs(best - target);
    for (var i = 1; i < RATES.length; i++) {
      var dist = Math.abs(RATES[i] - target);
      if (dist < bestDist) {
        best = RATES[i];
        bestDist = dist;
      }
    }
    return best;
  }

  function parseRate(raw) {
    if (raw == null || raw === '') return NaN;
    var text = String(raw).replace(/,/g, '.').trim();
    if (!text) return NaN;
    text = text.replace(/^x/i, '').replace(/x$/i, '');
    var value = parseFloat(text);
    if (!(value > 0)) return NaN;
    return nearestRate(value);
  }

  function formatRate(value) {
    var n = nearestRate(value);
    if (n === Math.floor(n)) return n + '\u00d7';
    return String(n) + '\u00d7';
  }

  function nowMs() {
    return epochOffset + nowPerf();
  }

  function hostNow() {
    return (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
  }

  function nowPerf() {
    // Scale elapsed time before the Java long conversion truncates to milliseconds.
    return virtualBase + (hostNow() - hostBase) * rate;
  }

  function scaleDelay(ms) {
    if (!(ms > 0)) return 0;
    if (rate === 1) return ms;
    return Math.max(0, ms / rate);
  }

  function emitChange() {
    try {
      if (typeof CustomEvent === 'function') {
        global.dispatchEvent(new CustomEvent('j2me-speed-change', { detail: { rate: rate } }));
      } else if (global.document && document.createEvent) {
        var ev = document.createEvent('Event');
        ev.initEvent('j2me-speed-change', true, true);
        ev.detail = { rate: rate };
        global.dispatchEvent(ev);
      }
    } catch (e) {}
  }

  function setRate(next, fromUi) {
    var parsed = typeof next === 'number' ? nearestRate(next) : parseRate(next);
    if (!(parsed > 0)) parsed = 1;
    if (parsed === rate) {
      if (global.config) global.config.speed = String(rate);
      return rate;
    }
    var now = hostNow();
    virtualBase += (now - hostBase) * rate;
    hostBase = now;
    rate = parsed;
    if (global.config) global.config.speed = String(rate);
    emitChange();
    return rate;
  }



  function initFromConfig() {
    var fromUrl = parseRate(global.config && global.config.speed);
    if (fromUrl > 0) {
      rate = fromUrl;
    } else {
      rate = 1;
    }
    if (global.config) global.config.speed = String(rate);
  }

  initFromConfig();

  var api = {
    MIN: MIN_RATE,
    MAX: MAX_RATE,
    RATES: RATES,
    parse: parseRate,
    format: formatRate,
    nearest: nearestRate,
    now: nowMs,
    nowPerf: nowPerf,
    scaleDelay: scaleDelay,
    getRate: function () { return rate; },
    setRate: setRate
  };

  global.J2MESpeed = api;
})(typeof window !== 'undefined' ? window : this);
