/** 原生 DOM / Canvas 游戏模块；玩法与关卡沿用本地已有源码，来源见 ../../../NOTICE.md。 */
import view from './view.js'
import styles from './style.css?inline'

/** @param {import('../runtime').GameModule extends { default: infer F } ? Parameters<F>[0] : never} env */
export default function mountGame(env) {
const { document, window, requestAnimationFrame, cancelAnimationFrame, setTimeout, clearTimeout, setInterval, clearInterval, ResizeObserver, FileReader, URL, performance, getComputedStyle, getGameRect, getGamePoint, confirm, alert } = env
env.installStyles(styles)
env.render(view, []);
(function () {
  'use strict';

  // ==================== 主题同步 ====================
  var toggleBtn = document.getElementById('themeToggle');
  var SUN = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>';
  var MOON = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';
  function syncTheme() {
    toggleBtn.innerHTML = document.body.classList.contains('dark-mode') ? SUN : MOON;
  }
  syncTheme();
  toggleBtn.addEventListener('click', function () {
    var dark = document.body.classList.toggle('dark-mode');
    syncTheme();
    try {
      localStorage.setItem('baisulight_mode', dark ? 'dark' : 'light');
      localStorage.setItem('onenav_theme_mode', dark ? 'dark' : 'light');
    } catch (e) {}
  });
  window.addEventListener('storage', function (e) {
    if (e.key === 'baisulight_mode' || e.key === 'onenav_theme_mode') {
      document.body.classList.toggle('dark-mode', e.newValue === 'dark');
      syncTheme();
    }
  });

  // ==================== 音效合成 (Web Audio) ====================
  var soundOn = true;
  var audioCtx = null;
  var soundBtn = document.getElementById('soundBtn');
  soundBtn.addEventListener('click', function () {
    soundOn = !soundOn;
    soundBtn.textContent = soundOn ? '🔊 音效' : '🔇 静音';
  });
  function playSound(type) {
    if (!soundOn) return;
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!audioCtx) audioCtx = new AC();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      var now = audioCtx.currentTime;
      var osc = audioCtx.createOscillator();
      var gain = audioCtx.createGain();
      if (type === 'move') {
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(210, now);
        osc.frequency.exponentialRampToValueAtTime(95, now + 0.065);
        gain.gain.setValueAtTime(0.18, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(now);
        osc.stop(now + 0.075);
      } else if (type === 'capture') {
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(160, now);
        osc.frequency.exponentialRampToValueAtTime(55, now + 0.11);
        gain.gain.setValueAtTime(0.22, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(now);
        osc.stop(now + 0.125);
      } else if (type === 'check') {
        osc.type = 'sine';
        osc.frequency.setValueAtTime(587, now);
        osc.frequency.setValueAtTime(880, now + 0.08);
        gain.gain.setValueAtTime(0.14, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(now);
        osc.stop(now + 0.3);
      } else if (type === 'win') {
        [523, 659, 784, 1046].forEach(function (f, idx) {
          var o = audioCtx.createOscillator(),
            g = audioCtx.createGain();
          o.type = 'triangle';
          o.frequency.setValueAtTime(f, now + idx * 0.09);
          g.gain.setValueAtTime(0.12, now + idx * 0.09);
          g.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.09 + 0.25);
          o.connect(g);
          g.connect(audioCtx.destination);
          o.start(now + idx * 0.09);
          o.stop(now + idx * 0.09 + 0.26);
        });
      }
    } catch (e) {}
  }

  // ==================== Toast & 将军横幅 ====================
  var toastEl = document.getElementById('toast'),
    toastTimer = null;
  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      toastEl.classList.remove('show');
    }, 2200);
  }
  var checkBanner = document.getElementById('checkBanner'),
    bannerTimer = null;
  function showBanner(txt) {
    checkBanner.textContent = txt;
    checkBanner.classList.add('show');
    clearTimeout(bannerTimer);
    bannerTimer = setTimeout(function () {
      checkBanner.classList.remove('show');
    }, 1100);
  }

  // ==================== 棋子定义与标准开局 ====================
  // 内部统一坐标系：红方在下方 (r=5..9, 向上走 dr=-1)，黑方在上方 (r=0..4, 向下走 dr=+1)
  // 玩家执黑时仅翻转渲染与点击坐标，确保所有规则与 AI 评估绝对一致无 Bug
  var PIECE_META = {
    rK: {
      name: '帥',
      side: 'r',
      type: 'K',
      max: 1,
      val: 10000
    },
    rA: {
      name: '仕',
      side: 'r',
      type: 'A',
      max: 2,
      val: 210
    },
    rE: {
      name: '相',
      side: 'r',
      type: 'E',
      max: 2,
      val: 220
    },
    rH: {
      name: '傌',
      side: 'r',
      type: 'H',
      max: 2,
      val: 430
    },
    rR: {
      name: '俥',
      side: 'r',
      type: 'R',
      max: 2,
      val: 950
    },
    rC: {
      name: '炮',
      side: 'r',
      type: 'C',
      max: 2,
      val: 480
    },
    rP: {
      name: '兵',
      side: 'r',
      type: 'P',
      max: 5,
      val: 120
    },
    bK: {
      name: '將',
      side: 'b',
      type: 'K',
      max: 1,
      val: 10000
    },
    bA: {
      name: '士',
      side: 'b',
      type: 'A',
      max: 2,
      val: 210
    },
    bE: {
      name: '象',
      side: 'b',
      type: 'E',
      max: 2,
      val: 220
    },
    bH: {
      name: '馬',
      side: 'b',
      type: 'H',
      max: 2,
      val: 430
    },
    bR: {
      name: '車',
      side: 'b',
      type: 'R',
      max: 2,
      val: 950
    },
    bC: {
      name: '砲',
      side: 'b',
      type: 'C',
      max: 2,
      val: 480
    },
    bP: {
      name: '卒',
      side: 'b',
      type: 'P',
      max: 5,
      val: 120
    }
  };
  var RED_ORDER = ['rK', 'rR', 'rH', 'rC', 'rA', 'rE', 'rP'];
  var BLACK_ORDER = ['bK', 'bR', 'bH', 'bC', 'bA', 'bE', 'bP'];
  function emptyBoard() {
    var b = [];
    for (var r = 0; r < 10; r++) b.push([null, null, null, null, null, null, null, null, null]);
    return b;
  }
  function cloneBoard(b) {
    return b.map(function (row) {
      return row.slice();
    });
  }
  function standardBoard() {
    var b = emptyBoard();
    b[0] = ['bR', 'bH', 'bE', 'bA', 'bK', 'bA', 'bE', 'bH', 'bR'];
    b[2][1] = 'bC';
    b[2][7] = 'bC';
    b[3][0] = 'bP';
    b[3][2] = 'bP';
    b[3][4] = 'bP';
    b[3][6] = 'bP';
    b[3][8] = 'bP';
    b[6][0] = 'rP';
    b[6][2] = 'rP';
    b[6][4] = 'rP';
    b[6][6] = 'rP';
    b[6][8] = 'rP';
    b[7][1] = 'rC';
    b[7][7] = 'rC';
    b[9] = ['rR', 'rH', 'rE', 'rA', 'rK', 'rA', 'rE', 'rH', 'rR'];
    return b;
  }
  function presetBoard(key) {
    if (key === 'standard') return standardBoard();
    var b = emptyBoard();
    if (key === 'clear') return b;
    if (key === 'kings') {
      b[0][4] = 'bK';
      b[9][4] = 'rK';
      return b;
    }
    if (key === 'mhp') {
      // 经典马后炮残局
      b[0][3] = 'bK';
      b[0][4] = 'bA';
      b[1][4] = 'bA';
      b[2][2] = 'rH';
      b[2][6] = 'rC';
      b[9][4] = 'rK';
      b[9][3] = 'rA';
      b[4][4] = 'bP';
      b[3][7] = 'bR';
      return b;
    }
    if (key === 'scc') {
      // 经典双车错残局
      b[0][4] = 'bK';
      b[0][3] = 'bA';
      b[1][4] = 'bA';
      b[2][2] = 'bE';
      b[3][1] = 'rR';
      b[4][0] = 'rR';
      b[9][4] = 'rK';
      b[7][4] = 'bR';
      b[8][5] = 'bP';
      return b;
    }
    return standardBoard();
  }

  // ==================== 完整中国象棋规则引擎 ====================
  function opp(side) {
    return side === 'r' ? 'b' : 'r';
  }
  function inBounds(r, c) {
    return r >= 0 && r < 10 && c >= 0 && c < 9;
  }
  function findKing(b, side) {
    var target = side + 'K';
    var rStart = side === 'r' ? 7 : 0;
    for (var r = rStart; r <= rStart + 2; r++) {
      for (var c = 3; c <= 5; c++) {
        if (b[r][c] === target) return {
          r: r,
          c: c
        };
      }
    }
    return null;
  }
  function kingsFacing(b) {
    var rk = findKing(b, 'r'),
      bk = findKing(b, 'b');
    if (!rk || !bk || rk.c !== bk.c) return false;
    for (var r = bk.r + 1; r < rk.r; r++) {
      if (b[r][rk.c]) return false;
    }
    return true;
  }

  // 生成单枚棋子的伪合法着法（不检查己方被将军）
  function genPseudoMovesFor(b, r, c) {
    var p = b[r][c];
    if (!p) return [];
    var side = p[0],
      type = p[1],
      moves = [];
    function push(nr, nc) {
      if (!inBounds(nr, nc)) return;
      var dst = b[nr][nc];
      if (dst && dst[0] === side) return;
      moves.push({
        fr: r,
        fc: c,
        tr: nr,
        tc: nc,
        cap: dst
      });
    }
    if (type === 'K') {
      var rMin = side === 'r' ? 7 : 0,
        rMax = side === 'r' ? 9 : 2;
      var dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
      for (var i = 0; i < 4; i++) {
        var nr = r + dirs[i][0],
          nc = c + dirs[i][1];
        if (nr >= rMin && nr <= rMax && nc >= 3 && nc <= 5) push(nr, nc);
      }
    } else if (type === 'A') {
      var arMin = side === 'r' ? 7 : 0,
        arMax = side === 'r' ? 9 : 2;
      var adirs = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
      for (var ai = 0; ai < 4; ai++) {
        var anr = r + adirs[ai][0],
          anc = c + adirs[ai][1];
        if (anr >= arMin && anr <= arMax && anc >= 3 && anc <= 5) push(anr, anc);
      }
    } else if (type === 'E') {
      var erMin = side === 'r' ? 5 : 0,
        erMax = side === 'r' ? 9 : 4;
      var edirs = [[2, 2], [2, -2], [-2, 2], [-2, -2]];
      for (var ei = 0; ei < 4; ei++) {
        var enr = r + edirs[ei][0],
          enc = c + edirs[ei][1];
        var mr = r + edirs[ei][0] / 2,
          mc = c + edirs[ei][1] / 2;
        if (enr >= erMin && enr <= erMax && inBounds(enr, enc) && !b[mr][mc]) push(enr, enc);
      }
    } else if (type === 'H') {
      var hsteps = [[-2, -1, -1, 0], [-2, 1, -1, 0], [2, -1, 1, 0], [2, 1, 1, 0], [-1, -2, 0, -1], [1, -2, 0, -1], [-1, 2, 0, 1], [1, 2, 0, 1]];
      for (var hi = 0; hi < 8; hi++) {
        var hs = hsteps[hi];
        var lr = r + hs[2],
          lc = c + hs[3];
        if (inBounds(lr, lc) && !b[lr][lc]) push(r + hs[0], c + hs[1]);
      }
    } else if (type === 'R') {
      var rdirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
      for (var ri = 0; ri < 4; ri++) {
        var dr = rdirs[ri][0],
          dc = rdirs[ri][1],
          nr2 = r + dr,
          nc2 = c + dc;
        while (inBounds(nr2, nc2)) {
          var dst2 = b[nr2][nc2];
          if (!dst2) {
            moves.push({
              fr: r,
              fc: c,
              tr: nr2,
              tc: nc2,
              cap: null
            });
          } else {
            if (dst2[0] !== side) moves.push({
              fr: r,
              fc: c,
              tr: nr2,
              tc: nc2,
              cap: dst2
            });
            break;
          }
          nr2 += dr;
          nc2 += dc;
        }
      }
    } else if (type === 'C') {
      var cdirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
      for (var ci = 0; ci < 4; ci++) {
        var cdr = cdirs[ci][0],
          cdc = cdirs[ci][1],
          nr3 = r + cdr,
          nc3 = c + cdc,
          jumped = false;
        while (inBounds(nr3, nc3)) {
          var dst3 = b[nr3][nc3];
          if (!jumped) {
            if (!dst3) moves.push({
              fr: r,
              fc: c,
              tr: nr3,
              tc: nc3,
              cap: null
            });else jumped = true;
          } else if (dst3) {
            if (dst3[0] !== side) moves.push({
              fr: r,
              fc: c,
              tr: nr3,
              tc: nc3,
              cap: dst3
            });
            break;
          }
          nr3 += cdr;
          nc3 += cdc;
        }
      }
    } else if (type === 'P') {
      var fwd = side === 'r' ? -1 : 1;
      push(r + fwd, c);
      var crossed = side === 'r' ? r <= 4 : r >= 5;
      if (crossed) {
        push(r, c - 1);
        push(r, c + 1);
      }
    }
    return moves;
  }

  // 检测 side 方的将/帅是否正在被攻击（高效逆向探测）
  function isInCheck(b, side) {
    var k = findKing(b, side);
    if (!k) return true;
    if (kingsFacing(b)) return true;
    var enemy = opp(side);
    var kr = k.r,
      kc = k.c;
    // 1. 车 / 炮
    var dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (var i = 0; i < 4; i++) {
      var dr = dirs[i][0],
        dc = dirs[i][1],
        nr = kr + dr,
        nc = kc + dc,
        screen = 0;
      while (inBounds(nr, nc)) {
        var p = b[nr][nc];
        if (p) {
          if (screen === 0) {
            if (p === enemy + 'R') return true;
            screen = 1;
          } else {
            if (p === enemy + 'C') return true;
            break;
          }
        }
        nr += dr;
        nc += dc;
      }
    }
    // 2. 马（反查敌方马位及马腿）
    var hrev = [[-2, -1, -1, -1], [-2, 1, -1, 1], [2, -1, 1, -1], [2, 1, 1, 1], [-1, -2, -1, -1], [1, -2, 1, -1], [-1, 2, -1, 1], [1, 2, 1, 1]];
    for (var hi = 0; hi < 8; hi++) {
      var hr = kr + hrev[hi][0],
        hc = kc + hrev[hi][1];
      if (inBounds(hr, hc) && b[hr][hc] === enemy + 'H') {
        var lr = kr + hrev[hi][2],
          lc = kc + hrev[hi][3];
        if (!b[lr][lc]) return true;
      }
    }
    // 3. 兵/卒
    var ePawn = enemy + 'P';
    var pf = side === 'r' ? -1 : 1; // 敌方兵在己方帅前方 1 格
    if (inBounds(kr + pf, kc) && b[kr + pf][kc] === ePawn) return true;
    if (inBounds(kr, kc - 1) && b[kr][kc - 1] === ePawn) return true;
    if (inBounds(kr, kc + 1) && b[kr][kc + 1] === ePawn) return true;
    return false;
  }
  function genLegalMoves(b, side, capturesOnly) {
    var res = [];
    for (var r = 0; r < 10; r++) {
      for (var c = 0; c < 9; c++) {
        var p = b[r][c];
        if (!p || p[0] !== side) continue;
        var pm = genPseudoMovesFor(b, r, c);
        for (var i = 0; i < pm.length; i++) {
          var m = pm[i];
          if (capturesOnly && !m.cap) continue;
          var saved = b[m.tr][m.tc];
          b[m.tr][m.tc] = p;
          b[m.fr][m.fc] = null;
          var illegal = isInCheck(b, side);
          b[m.fr][m.fc] = p;
          b[m.tr][m.tc] = saved;
          if (!illegal) res.push(m);
        }
      }
    }
    return res;
  }
  function genLegalMovesFor(b, r, c) {
    var p = b[r][c];
    if (!p) return [];
    var side = p[0],
      pm = genPseudoMovesFor(b, r, c),
      res = [];
    for (var i = 0; i < pm.length; i++) {
      var m = pm[i];
      var saved = b[m.tr][m.tc];
      b[m.tr][m.tc] = p;
      b[m.fr][m.fc] = null;
      var illegal = isInCheck(b, side);
      b[m.fr][m.fc] = p;
      b[m.tr][m.tc] = saved;
      if (!illegal) res.push(m);
    }
    return res;
  }

  // ==================== 中文棋谱记法 (如 炮二平五) ====================
  var CN_NUM = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
  function formatNotation(b, m) {
    var p = b[m.fr][m.fc];
    if (!p) return '';
    var side = p[0],
      type = p[1],
      name = PIECE_META[p].name;
    var fromFile = side === 'r' ? 9 - m.fc : m.fc + 1;
    var toFile = side === 'r' ? 9 - m.tc : m.tc + 1;
    var fStr = side === 'r' ? CN_NUM[fromFile] : String(fromFile);
    var tStr = side === 'r' ? CN_NUM[toFile] : String(toFile);
    var act, dist;
    if (m.fr === m.tr) {
      act = '平';
      dist = tStr;
    } else {
      var forward = side === 'r' ? m.tr < m.fr : m.tr > m.fr;
      act = forward ? '进' : '退';
      if (type === 'H' || type === 'A' || type === 'E') {
        dist = tStr;
      } else {
        var steps = Math.abs(m.tr - m.fr);
        dist = side === 'r' ? CN_NUM[steps] : String(steps);
      }
    }
    return name + fStr + act + dist;
  }

  // ==================== 中国象棋 AI 引擎 (Alpha-Beta + 静态搜索 + 位置价值表) ====================
  // 位置价值表（红方视角 r=0 为黑底线, r=9 为红底线；黑方镜像取 9-r）
  var PST = {
    P: [[9, 9, 9, 11, 13, 11, 9, 9, 9], [19, 24, 34, 42, 44, 42, 34, 24, 19], [19, 24, 32, 37, 37, 37, 32, 24, 19], [19, 23, 27, 29, 30, 29, 27, 23, 19], [14, 18, 20, 27, 29, 27, 20, 18, 14], [7, 0, 13, 0, 16, 0, 13, 0, 7], [7, 0, 7, 0, 15, 0, 7, 0, 7], [0, 0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0, 0]],
    H: [[4, 8, 16, 12, 4, 12, 16, 8, 4], [4, 10, 28, 16, 8, 16, 28, 10, 4], [12, 14, 16, 20, 18, 20, 16, 14, 12], [8, 24, 18, 24, 20, 24, 18, 24, 8], [6, 16, 14, 18, 16, 18, 14, 16, 6], [4, 12, 16, 14, 12, 14, 16, 12, 4], [2, 6, 8, 6, 10, 6, 8, 6, 2], [4, 2, 8, 8, 4, 8, 8, 2, 4], [0, 2, 4, 4, -2, 4, 4, 2, 0], [0, -4, 0, 0, 0, 0, 0, -4, 0]],
    C: [[6, 4, 0, -10, -12, -10, 0, 4, 6], [2, 2, 0, -4, -14, -4, 0, 2, 2], [2, 2, 0, -10, -8, -10, 0, 2, 2], [0, 0, -2, 4, 10, 4, -2, 0, 0], [0, 0, 0, 2, 8, 2, 0, 0, 0], [-2, 0, 4, 2, 6, 2, 4, 0, -2], [0, 0, 0, 2, 4, 2, 0, 0, 0], [4, 0, 8, 6, 10, 6, 8, 0, 4], [0, 2, 4, 6, 6, 6, 4, 2, 0], [0, 0, 2, 6, 6, 6, 2, 0, 0]],
    R: [[14, 14, 12, 18, 16, 18, 12, 14, 14], [16, 20, 18, 24, 26, 24, 18, 20, 16], [12, 12, 12, 18, 18, 18, 12, 12, 12], [12, 18, 16, 22, 22, 22, 16, 18, 12], [12, 14, 12, 18, 18, 18, 12, 14, 12], [12, 16, 14, 20, 20, 20, 14, 16, 12], [6, 10, 8, 14, 14, 14, 8, 10, 6], [4, 8, 6, 14, 12, 14, 6, 8, 4], [8, 4, 8, 16, 8, 16, 8, 4, 8], [-2, 10, 6, 14, 12, 14, 6, 10, -2]],
    A: [[0, 0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 20, 0, 20, 0, 0, 0], [0, 0, 0, 0, 23, 0, 0, 0, 0], [0, 0, 0, 20, 0, 20, 0, 0, 0]],
    E: [[0, 0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 20, 0, 0, 0, 20, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0, 0], [18, 0, 0, 0, 23, 0, 0, 0, 18], [0, 0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 20, 0, 0, 0, 20, 0, 0]],
    K: [[0, 0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 1, 1, 1, 0, 0, 0], [0, 0, 0, 2, 2, 2, 0, 0, 0], [0, 0, 0, 11, 15, 11, 0, 0, 0]]
  };
  function evaluate(b, side) {
    var score = 0;
    for (var r = 0; r < 10; r++) {
      for (var c = 0; c < 9; c++) {
        var p = b[r][c];
        if (!p) continue;
        var meta = PIECE_META[p];
        var pr = p[0] === 'r' ? r : 9 - r;
        var v = meta.val + (PST[meta.type] ? PST[meta.type][pr][c] : 0);
        score += p[0] === side ? v : -v;
      }
    }
    return score;
  }
  function orderMoves(b, moves) {
    moves.sort(function (a, b2) {
      var sa = a.cap ? PIECE_META[a.cap].val * 10 - PIECE_META[b[a.fr][a.fc]].val : 0;
      var sb = b2.cap ? PIECE_META[b2.cap].val * 10 - PIECE_META[b[b2.fr][b2.fc]].val : 0;
      return sb - sa;
    });
    return moves;
  }
  var aiDeadline = 0,
    aiAborted = false,
    aiNodes = 0;
  function quiesce(b, side, alpha, beta, qDepth) {
    aiNodes++;
    if ((aiNodes & 1023) === 0 && performance.now() > aiDeadline) {
      aiAborted = true;
      return alpha;
    }
    var standPat = evaluate(b, side);
    if (standPat >= beta) return beta;
    if (standPat > alpha) alpha = standPat;
    if (qDepth <= 0) return alpha;
    var caps = orderMoves(b, genLegalMoves(b, side, true));
    for (var i = 0; i < caps.length; i++) {
      var m = caps[i],
        p = b[m.fr][m.fc],
        saved = b[m.tr][m.tc];
      b[m.tr][m.tc] = p;
      b[m.fr][m.fc] = null;
      var sc = -quiesce(b, opp(side), -beta, -alpha, qDepth - 1);
      b[m.fr][m.fc] = p;
      b[m.tr][m.tc] = saved;
      if (aiAborted) return alpha;
      if (sc >= beta) return beta;
      if (sc > alpha) alpha = sc;
    }
    return alpha;
  }
  function alphabeta(b, side, depth, alpha, beta, useQ, ply) {
    aiNodes++;
    if ((aiNodes & 1023) === 0 && performance.now() > aiDeadline) {
      aiAborted = true;
      return alpha;
    }
    if (depth <= 0) return useQ ? quiesce(b, side, alpha, beta, 3) : evaluate(b, side);
    var moves = orderMoves(b, genLegalMoves(b, side, false));
    if (!moves.length) return -90000 + ply * 100; // 被将死/困毙，越晚输越好
    for (var i = 0; i < moves.length; i++) {
      var m = moves[i],
        p = b[m.fr][m.fc],
        saved = b[m.tr][m.tc];
      b[m.tr][m.tc] = p;
      b[m.fr][m.fc] = null;
      var sc = -alphabeta(b, opp(side), depth - 1, -beta, -alpha, useQ, ply + 1);
      b[m.fr][m.fc] = p;
      b[m.tr][m.tc] = saved;
      if (aiAborted) return alpha;
      if (sc >= beta) return beta;
      if (sc > alpha) alpha = sc;
    }
    return alpha;
  }
  function computeBestMove(b, side, diff) {
    var moves = orderMoves(b, genLegalMoves(b, side, false));
    if (!moves.length) return null;
    if (moves.length === 1) return moves[0];
    var bCopy = cloneBoard(b);
    aiNodes = 0;
    aiAborted = false;

    // 难度 1（入门）：1 层搜索 + 轻微随机性
    if (diff === 1) {
      aiDeadline = performance.now() + 400;
      var scored = moves.map(function (m) {
        var p = bCopy[m.fr][m.fc],
          saved = bCopy[m.tr][m.tc];
        bCopy[m.tr][m.tc] = p;
        bCopy[m.fr][m.fc] = null;
        var s = -alphabeta(bCopy, opp(side), 0, -999999, 999999, false, 1) + (Math.random() * 55 - 27);
        bCopy[m.fr][m.fc] = p;
        bCopy[m.tr][m.tc] = saved;
        return {
          m: m,
          s: s
        };
      });
      scored.sort(function (a, c) {
        return c.s - a.s;
      });
      return scored[0].m;
    }
    var maxDepth = diff === 2 ? 2 : diff === 3 ? 3 : 4;
    var timeLimit = diff === 2 ? 600 : diff === 3 ? 1200 : 1900;
    var useQ = diff >= 3;
    aiDeadline = performance.now() + timeLimit;
    var bestMove = moves[0];
    // 迭代加深：保证大师难度不会超时卡顿，且上一层最佳着法排在最前大幅提速剪枝
    for (var d = 1; d <= maxDepth; d++) {
      var curBest = null,
        bestScore = -999999;
      var alpha = -999999,
        beta = 999999;
      for (var i = 0; i < moves.length; i++) {
        var m = moves[i],
          p = bCopy[m.fr][m.fc],
          saved = bCopy[m.tr][m.tc];
        bCopy[m.tr][m.tc] = p;
        bCopy[m.fr][m.fc] = null;
        var sc = -alphabeta(bCopy, opp(side), d - 1, -beta, -alpha, useQ, 1);
        bCopy[m.fr][m.fc] = p;
        bCopy[m.tr][m.tc] = saved;
        if (aiAborted) break;
        if (sc > bestScore) {
          bestScore = sc;
          curBest = m;
        }
        if (sc > alpha) alpha = sc;
      }
      if (!aiAborted && curBest) {
        bestMove = curBest;
        // 把当前最佳着法提到首位加速下一层剪枝
        var idx = moves.indexOf(curBest);
        if (idx > 0) {
          moves.splice(idx, 1);
          moves.unshift(curBest);
        }
        if (bestScore > 80000) break; // 已找到必杀着法
      } else {
        break;
      }
    }
    return bestMove;
  }

  // ==================== 游戏状态 ====================
  var board = standardBoard();
  var turn = 'r'; // 当前轮到哪一方走 ('r' | 'b')
  var playerSide = 'r'; // 我方执色 ('r' | 'b')，决定了棋盘朝向（我方永远在下方）
  var gameMode = 'ai'; // 'ai' | 'pvp'
  var difficulty = 2; // 1..4
  var gameOver = false;
  var gameResult = '';
  var selected = null; // { r, c }
  var legalTargets = []; // 当前选中棋子的合法着法
  var hintMove = null; // 提示着法
  var aiThinking = false;
  var aiTimer = null;

  // 历史记录栈（用于悔棋 & 取消悔棋）
  var history = [];
  var historyIndex = -1;

  // 落子平滑动画
  var anim = null; // { piece, fr, fc, tr, tc, start, dur }

  // 摆棋模式状态
  var setupMode = false;
  var setupTool = 'rR'; // 选中的棋子代码或 'ERASE'
  var setupColor = 'r'; // 自定义开局：我方执色
  var setupFirst = 'me'; // 自定义开局：'me' | 'opp'
  var setupHighlightCode = ''; // 长按后高亮显示可放置位置的棋子代码
  var setupPick = null; // 长按棋盘已有棋子移动：{ r, c, code }
  var longPressTimer = null;
  var suppressNextClick = false;
  var savedBeforeSetup = null;
  function pushSnapshot(lastMove, notation, capturedByRed, capturedByBlack) {
    history = history.slice(0, historyIndex + 1);
    history.push({
      board: cloneBoard(board),
      turn: turn,
      lastMove: lastMove ? Object.assign({}, lastMove) : null,
      notation: notation || '',
      capR: capturedByRed.slice(),
      capB: capturedByBlack.slice(),
      gameOver: gameOver,
      gameResult: gameResult
    });
    historyIndex = history.length - 1;
  }
  function curSnap() {
    return history[historyIndex] || {
      lastMove: null,
      capR: [],
      capB: []
    };
  }
  function resetToBoard(initBoard, firstTurn) {
    cancelAi();
    board = cloneBoard(initBoard);
    turn = firstTurn;
    gameOver = false;
    gameResult = '';
    selected = null;
    legalTargets = [];
    hintMove = null;
    anim = null;
    history = [];
    historyIndex = -1;
    pushSnapshot(null, '', [], []);
    checkEndState();
    updateUI();
    drawBoard();
    maybeTriggerAi();
  }
  function cancelAi() {
    if (aiTimer) {
      clearTimeout(aiTimer);
      aiTimer = null;
    }
    aiThinking = false;
  }
  function isAiTurn() {
    return !setupMode && !gameOver && gameMode === 'ai' && turn !== playerSide;
  }
  function maybeTriggerAi() {
    cancelAi();
    if (!isAiTurn()) return;
    aiThinking = true;
    updateUI();
    aiTimer = setTimeout(function () {
      aiTimer = null;
      if (!isAiTurn()) {
        aiThinking = false;
        updateUI();
        return;
      }
      var m = computeBestMove(board, turn, difficulty);
      aiThinking = false;
      if (m) {
        executeMove(m, true);
      } else {
        checkEndState();
        updateUI();
      }
    }, 260);
  }
  function checkEndState() {
    var moves = genLegalMoves(board, turn, false);
    if (!moves.length) {
      gameOver = true;
      var winner = opp(turn);
      gameResult = (winner === 'r' ? '红方' : '黑方') + '获胜';
      if (historyIndex >= 0) {
        history[historyIndex].gameOver = true;
        history[historyIndex].gameResult = gameResult;
      }
      showBanner(gameResult);
      playSound('win');
      showToast(gameResult + '！（将死/困毙）');
      return true;
    }
    return false;
  }
  function executeMove(m, withAnim) {
    var p = board[m.fr][m.fc];
    if (!p) return;
    var note = formatNotation(board, m);
    var cap = board[m.tr][m.tc];
    var prev = curSnap();
    var capR = prev.capR.slice(),
      capB = prev.capB.slice();
    if (cap) {
      if (p[0] === 'r') capR.push(cap);else capB.push(cap);
    }
    board[m.tr][m.tc] = p;
    board[m.fr][m.fc] = null;
    turn = opp(turn);
    selected = null;
    legalTargets = [];
    hintMove = null;
    if (withAnim) {
      anim = {
        piece: p,
        fr: m.fr,
        fc: m.fc,
        tr: m.tr,
        tc: m.tc,
        start: performance.now(),
        dur: 170
      };
      requestAnimationFrame(animLoop);
    }
    pushSnapshot(m, note, capR, capB);
    var ended = checkEndState();
    if (!ended) {
      if (isInCheck(board, turn)) {
        showBanner('将军');
        playSound('check');
      } else {
        playSound(cap ? 'capture' : 'move');
      }
    }
    updateUI();
    drawBoard();
    if (!ended) maybeTriggerAi();
  }
  function animLoop() {
    drawBoard();
    if (anim && performance.now() - anim.start < anim.dur) {
      requestAnimationFrame(animLoop);
    } else {
      anim = null;
      drawBoard();
    }
  }

  // ==================== 悔棋 & 取消悔棋 ====================
  function applySnapshot(idx) {
    cancelAi();
    historyIndex = idx;
    var s = history[idx];
    board = cloneBoard(s.board);
    turn = s.turn;
    gameOver = s.gameOver;
    gameResult = s.gameResult;
    selected = null;
    legalTargets = [];
    hintMove = null;
    anim = null;
    updateUI();
    drawBoard();
  }
  document.getElementById('undoBtn').addEventListener('click', function () {
    if (setupMode || historyIndex <= 0) return;
    var wasAiThinking = aiThinking;
    cancelAi();
    var steps = 1;
    if (gameMode === 'ai' && !wasAiThinking) {
      // 人机模式下，如果当前轮到玩家且前一步是 AI 走的，连悔 2 步回到玩家上一次思考局面
      if (turn === playerSide && historyIndex >= 2) steps = 2;else if (gameOver && turn !== playerSide && historyIndex >= 1) steps = 1;
    }
    applySnapshot(Math.max(0, historyIndex - steps));
    showToast('已悔棋');
  });
  document.getElementById('redoBtn').addEventListener('click', function () {
    if (setupMode || historyIndex >= history.length - 1) return;
    cancelAi();
    var steps = 1;
    if (gameMode === 'ai' && historyIndex + 2 < history.length && history[historyIndex + 1].turn !== playerSide) {
      steps = 2;
    }
    applySnapshot(Math.min(history.length - 1, historyIndex + steps));
    showToast('已取消悔棋');
  });

  // ==================== 切换红黑 / 模式 / 难度 / 提示 / 新开 ====================
  document.getElementById('swapColorBtn').addEventListener('click', function () {
    if (setupMode) return;
    cancelAi();
    playerSide = opp(playerSide);
    selected = null;
    legalTargets = [];
    hintMove = null;
    updateUI();
    drawBoard();
    showToast('已切换为我方执' + (playerSide === 'r' ? '红' : '黑'));
    maybeTriggerAi();
  });
  document.getElementById('hintBtn').addEventListener('click', function () {
    if (setupMode || gameOver || aiThinking) return;
    var m = computeBestMove(board, turn, 2);
    if (m) {
      hintMove = m;
      selected = {
        r: m.fr,
        c: m.fc
      };
      legalTargets = genLegalMovesFor(board, m.fr, m.fc);
      drawBoard();
      showToast('建议走法：' + formatNotation(board, m));
    }
  });
  document.getElementById('newGameBtn').addEventListener('click', function () {
    if (setupMode) exitSetup(false);
    resetToBoard(standardBoard(), 'r');
    showToast('已开启新对局');
  });
  function bindSeg(id, onChange) {
    var el = document.getElementById(id);
    el.addEventListener('click', function (e) {
      var btn = e.target.closest('.seg-btn');
      if (!btn) return;
      el.querySelectorAll('.seg-btn').forEach(function (b) {
        b.classList.remove('active');
      });
      btn.classList.add('active');
      onChange(btn.getAttribute('data-val'));
    });
  }
  bindSeg('modeSeg', function (v) {
    gameMode = v;
    document.getElementById('diffWrap').style.display = v === 'ai' ? 'block' : 'none';
    cancelAi();
    updateUI();
    maybeTriggerAi();
  });
  bindSeg('diffSeg', function (v) {
    difficulty = parseInt(v, 10) || 2;
    var names = ['', '入门', '普通', '进阶', '大师'];
    showToast('AI 难度已切换为：' + names[difficulty]);
  });
  bindSeg('setupColorSeg', function (v) {
    setupColor = v;
    playerSide = v;
    drawBoard();
  });
  bindSeg('setupFirstSeg', function (v) {
    setupFirst = v;
  });

  // ==================== 自定义棋局（摆棋模式） ====================
  function countPieces(b) {
    var cnt = {};
    for (var k in PIECE_META) cnt[k] = 0;
    for (var r = 0; r < 10; r++) {
      for (var c = 0; c < 9; c++) {
        if (b[r][c]) cnt[b[r][c]]++;
      }
    }
    return cnt;
  }
  function isValidPlacement(code, r, c) {
    var side = code[0],
      type = code[1];
    if (type === 'K' || type === 'A') {
      if (c < 3 || c > 5) return false;
      if (side === 'r' && (r < 7 || r > 9)) return false;
      if (side === 'b' && (r < 0 || r > 2)) return false;
      if (type === 'A') {
        var validA = side === 'r' ? (r === 7 || r === 9) && (c === 3 || c === 5) || r === 8 && c === 4 : (r === 0 || r === 2) && (c === 3 || c === 5) || r === 1 && c === 4;
        return validA;
      }
      return true;
    }
    if (type === 'E') {
      var validE = side === 'r' ? (r === 5 || r === 9) && (c === 2 || c === 6) || r === 7 && (c === 0 || c === 4 || c === 8) : (r === 0 || r === 4) && (c === 2 || c === 6) || r === 2 && (c === 0 || c === 4 || c === 8);
      return validE;
    }
    if (type === 'P') {
      if (side === 'r') {
        if (r > 6) return false;
        if ((r === 5 || r === 6) && c % 2 !== 0) return false;
      } else {
        if (r < 3) return false;
        if ((r === 3 || r === 4) && c % 2 !== 0) return false;
      }
    }
    return true;
  }
  function getValidSpots(code) {
    var spots = [];
    if (!code || code === 'ERASE') return spots;
    for (var r = 0; r < 10; r++) {
      for (var c = 0; c < 9; c++) {
        if (isValidPlacement(code, r, c)) spots.push({
          r: r,
          c: c
        });
      }
    }
    return spots;
  }
  function renderPalettes() {
    var cnt = countPieces(board);
    function build(containerId, list, includeErase) {
      var el = document.getElementById(containerId);
      el.innerHTML = '';
      list.forEach(function (code) {
        var m = PIECE_META[code];
        var remain = m.max - (cnt[code] || 0);
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'pal-item' + (setupTool === code ? ' active' : '') + (remain <= 0 ? ' empty' : '');
        btn.innerHTML = '<span class="pal-disc ' + m.side + '">' + m.name + '</span><span class="pal-cnt">余 ' + remain + '</span>';
        btn.addEventListener('contextmenu', function (e) {
          e.preventDefault();
        });
        btn.addEventListener('pointerdown', function () {
          clearTimeout(longPressTimer);
          longPressTimer = setTimeout(function () {
            longPressTimer = null;
            setupTool = code;
            setupPick = null;
            setupHighlightCode = code;
            renderPalettes();
            drawBoard();
            var spots = getValidSpots(code);
            showToast('已显示「' + m.name + '」可放位置（共 ' + spots.length + ' 处）');
          }, 320);
        });
        function cancelPalPress() {
          if (longPressTimer) {
            clearTimeout(longPressTimer);
            longPressTimer = null;
          }
        }
        btn.addEventListener('pointerup', cancelPalPress);
        btn.addEventListener('pointerleave', cancelPalPress);
        btn.addEventListener('pointercancel', cancelPalPress);
        btn.addEventListener('click', function () {
          setupTool = code;
          setupPick = null;
          if (setupHighlightCode && setupHighlightCode !== code) setupHighlightCode = '';
          renderPalettes();
          drawBoard();
        });
        el.appendChild(btn);
      });
      if (includeErase) {
        var er = document.createElement('button');
        er.type = 'button';
        er.className = 'pal-item' + (setupTool === 'ERASE' ? ' active' : '');
        er.innerHTML = '<span class="pal-disc erase">✕</span><span class="pal-cnt">移除</span>';
        er.addEventListener('click', function () {
          setupTool = 'ERASE';
          setupPick = null;
          setupHighlightCode = '';
          renderPalettes();
          drawBoard();
        });
        el.appendChild(er);
      }
    }
    build('redPalette', RED_ORDER, false);
    build('blackPalette', BLACK_ORDER, true);
  }
  function enterSetup() {
    cancelAi();
    savedBeforeSetup = {
      board: cloneBoard(board),
      turn: turn,
      playerSide: playerSide,
      history: history,
      historyIndex: historyIndex,
      gameOver: gameOver,
      gameResult: gameResult
    };
    setupMode = true;
    setupColor = playerSide;
    setupHighlightCode = '';
    setupPick = null;
    selected = null;
    legalTargets = [];
    hintMove = null;
    document.getElementById('setupColorSeg').querySelectorAll('.seg-btn').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-val') === setupColor);
    });
    document.getElementById('setupCard').classList.add('show');
    document.getElementById('ctrlCard').style.display = 'none';
    renderPalettes();
    updateUI();
    drawBoard();
  }
  function exitSetup(restoreOld) {
    setupMode = false;
    setupHighlightCode = '';
    setupPick = null;
    clearTimeout(longPressTimer);
    longPressTimer = null;
    document.getElementById('setupCard').classList.remove('show');
    document.getElementById('ctrlCard').style.display = 'block';
    if (restoreOld && savedBeforeSetup) {
      board = savedBeforeSetup.board;
      turn = savedBeforeSetup.turn;
      playerSide = savedBeforeSetup.playerSide;
      history = savedBeforeSetup.history;
      historyIndex = savedBeforeSetup.historyIndex;
      gameOver = savedBeforeSetup.gameOver;
      gameResult = savedBeforeSetup.gameResult;
    }
    savedBeforeSetup = null;
    updateUI();
    drawBoard();
  }
  document.getElementById('enterSetupBtn').addEventListener('click', enterSetup);
  document.getElementById('cancelSetupBtn').addEventListener('click', function () {
    exitSetup(true);
  });
  document.querySelectorAll('.preset-chip').forEach(function (btn) {
    btn.addEventListener('click', function () {
      board = presetBoard(btn.getAttribute('data-preset'));
      setupPick = null;
      renderPalettes();
      drawBoard();
    });
  });
  document.getElementById('startCustomBtn').addEventListener('click', function () {
    if (!findKing(board, 'r') || !findKing(board, 'b')) {
      showToast('红方「帥」与黑方「將」都必须在棋盘上！');
      return;
    }
    if (kingsFacing(board)) {
      showToast('将帅不能直接照面，请调整棋局！');
      return;
    }
    var firstTurn = setupFirst === 'me' ? setupColor : opp(setupColor);
    if (isInCheck(board, opp(firstTurn))) {
      showToast('先手方不能在开局即直接吃掉对方将/帅，请调整先手或棋局');
      return;
    }
    playerSide = setupColor;
    var customB = cloneBoard(board);
    exitSetup(false);
    resetToBoard(customB, firstTurn);
    showToast('自定义棋局已开始 · ' + (firstTurn === playerSide ? '我方先手' : '对方先手'));
  });

  // ==================== 高清 Canvas 棋盘渲染 ====================
  var canvas = document.getElementById('boardCanvas');
  var ctx = canvas.getContext('2d');
  var layout = {
    w: 0,
    h: 0,
    padX: 0,
    padY: 0,
    cell: 0
  };
  function resizeCanvas() {
    var rect = getGameRect(canvas.parentElement);
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(rect.width * dpr);
    canvas.height = Math.round(rect.height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    layout.w = rect.width;
    layout.h = rect.height;
    var cell = Math.min((rect.width - 28) / 8.8, (rect.height - 28) / 9.8);
    layout.cell = cell;
    layout.padX = (rect.width - cell * 8) / 2;
    layout.padY = (rect.height - cell * 9) / 2;
    drawBoard();
  }
  window.addEventListener('resize', resizeCanvas);
  function toView(r, c) {
    var flipped = playerSide === 'b';
    var vr = flipped ? 9 - r : r;
    var vc = flipped ? 8 - c : c;
    return {
      x: layout.padX + vc * layout.cell,
      y: layout.padY + vr * layout.cell
    };
  }
  function fromCanvasXY(x, y) {
    var vc = Math.round((x - layout.padX) / layout.cell);
    var vr = Math.round((y - layout.padY) / layout.cell);
    if (vr < 0 || vr > 9 || vc < 0 || vc > 8) return null;
    var flipped = playerSide === 'b';
    return {
      r: flipped ? 9 - vr : vr,
      c: flipped ? 8 - vc : vc
    };
  }
  function drawCrossMark(x, y, cell, left, right) {
    var d = cell * 0.09,
      l = cell * 0.2;
    ctx.beginPath();
    if (left) {
      ctx.moveTo(x - d - l, y - d);
      ctx.lineTo(x - d, y - d);
      ctx.lineTo(x - d, y - d - l);
      ctx.moveTo(x - d - l, y + d);
      ctx.lineTo(x - d, y + d);
      ctx.lineTo(x - d, y + d + l);
    }
    if (right) {
      ctx.moveTo(x + d + l, y - d);
      ctx.lineTo(x + d, y - d);
      ctx.lineTo(x + d, y - d - l);
      ctx.moveTo(x + d + l, y + d);
      ctx.lineTo(x + d, y + d);
      ctx.lineTo(x + d, y + d + l);
    }
    ctx.stroke();
  }
  function drawPiece(code, x, y, rad, isSel) {
    var meta = PIECE_META[code];
    var isRed = meta.side === 'r';
    ctx.save();
    // 阴影
    ctx.shadowColor = isSel ? 'rgba(245, 158, 11, 0.55)' : 'rgba(35, 18, 6, 0.38)';
    ctx.shadowBlur = isSel ? 14 : 7;
    ctx.shadowOffsetY = isSel ? 4 : 3;

    // 棋子外缘（温润木质立体渐变）
    var grad = ctx.createRadialGradient(x - rad * 0.3, y - rad * 0.3, rad * 0.1, x, y, rad);
    grad.addColorStop(0, '#fffaf0');
    grad.addColorStop(0.7, '#f2dfb8');
    grad.addColorStop(1, '#d2af74');
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, Math.PI * 2);
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.lineWidth = isSel ? 2.6 : 1.5;
    ctx.strokeStyle = isSel ? '#f59e0b' : '#8b5e2b';
    ctx.stroke();

    // 内雕刻细圈
    ctx.beginPath();
    ctx.arc(x, y, rad * 0.81, 0, Math.PI * 2);
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = isRed ? 'rgba(185, 28, 28, 0.72)' : 'rgba(24, 32, 44, 0.68)';
    ctx.stroke();

    // 棋子文字
    ctx.font = '900 ' + Math.round(rad * 1.12) + 'px "KaiTi", "STKaiti", "BiauKai", "SimSun", serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = isRed ? '#b91c1c' : '#18202c';
    ctx.fillText(meta.name, x, y + rad * 0.05);
    ctx.restore();
  }
  function drawBoard() {
    var w = layout.w,
      h = layout.h,
      px = layout.padX,
      py = layout.padY,
      c = layout.cell;
    if (!w || !h) return;

    // 温润木纹底色
    var bgGrad = ctx.createLinearGradient(0, 0, w, h);
    bgGrad.addColorStop(0, '#edd09c');
    bgGrad.addColorStop(0.5, '#e2be80');
    bgGrad.addColorStop(1, '#d4aa67');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);

    // 细腻木纹横线质感
    ctx.strokeStyle = 'rgba(120, 74, 28, 0.045)';
    ctx.lineWidth = 1;
    for (var gy = 4; gy < h; gy += 7) {
      ctx.beginPath();
      ctx.moveTo(0, gy);
      ctx.lineTo(w, gy);
      ctx.stroke();
    }

    // 外框双线
    var bw = c * 8,
      bh = c * 9;
    ctx.strokeStyle = '#5c3818';
    ctx.lineWidth = 2.4;
    ctx.strokeRect(px - 6, py - 6, bw + 12, bh + 12);
    ctx.lineWidth = 1.25;
    ctx.strokeRect(px, py, bw, bh);

    // 横线
    for (var r = 1; r < 9; r++) {
      ctx.beginPath();
      ctx.moveTo(px, py + r * c);
      ctx.lineTo(px + bw, py + r * c);
      ctx.stroke();
    }
    // 竖线（楚河汉界断开）
    for (var col = 1; col < 8; col++) {
      ctx.beginPath();
      ctx.moveTo(px + col * c, py);
      ctx.lineTo(px + col * c, py + 4 * c);
      ctx.moveTo(px + col * c, py + 5 * c);
      ctx.lineTo(px + col * c, py + 9 * c);
      ctx.stroke();
    }

    // 九宫斜线
    ctx.beginPath();
    ctx.moveTo(px + 3 * c, py);
    ctx.lineTo(px + 5 * c, py + 2 * c);
    ctx.moveTo(px + 5 * c, py);
    ctx.lineTo(px + 3 * c, py + 2 * c);
    ctx.moveTo(px + 3 * c, py + 7 * c);
    ctx.lineTo(px + 5 * c, py + 9 * c);
    ctx.moveTo(px + 5 * c, py + 7 * c);
    ctx.lineTo(px + 3 * c, py + 9 * c);
    ctx.stroke();

    // 炮位与兵位星标
    var marks = [[2, 1], [2, 7], [7, 1], [7, 7], [3, 0], [3, 2], [3, 4], [3, 6], [3, 8], [6, 0], [6, 2], [6, 4], [6, 6], [6, 8]];
    ctx.lineWidth = 1.15;
    marks.forEach(function (pt) {
      drawCrossMark(px + pt[1] * c, py + pt[0] * c, c, pt[1] > 0, pt[1] < 8);
    });

    // 楚河 汉界
    ctx.save();
    ctx.fillStyle = 'rgba(92, 56, 24, 0.78)';
    ctx.font = '700 ' + Math.round(c * 0.52) + 'px "KaiTi", "STKaiti", "SimSun", serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    var riverY = py + 4.5 * c;
    ctx.fillText('楚 河', px + 2 * c, riverY);
    ctx.fillText('漢 界', px + 6 * c, riverY);
    ctx.restore();

    // 上一步高亮框
    var lm = !setupMode ? curSnap().lastMove : null;
    if (lm) {
      var p1 = toView(lm.fr, lm.fc),
        p2 = toView(lm.tr, lm.tc);
      var boxR = c * 0.44;
      ctx.save();
      ctx.strokeStyle = 'rgba(37, 99, 235, 0.75)';
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 4]);
      ctx.strokeRect(p1.x - boxR, p1.y - boxR, boxR * 2, boxR * 2);
      ctx.setLineDash([]);
      ctx.strokeStyle = 'rgba(220, 38, 38, 0.85)';
      ctx.strokeRect(p2.x - boxR, p2.y - boxR, boxR * 2, boxR * 2);
      ctx.restore();
    }

    // 提示走法箭头
    if (hintMove && !setupMode) {
      var hp1 = toView(hintMove.fr, hintMove.fc),
        hp2 = toView(hintMove.tr, hintMove.tc);
      ctx.save();
      ctx.strokeStyle = 'rgba(22, 163, 74, 0.85)';
      ctx.lineWidth = 3.5;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.moveTo(hp1.x, hp1.y);
      ctx.lineTo(hp2.x, hp2.y);
      ctx.stroke();
      ctx.restore();
    }

    // 自定义摆棋：长按后高亮所有可放置位置
    if (setupMode && setupHighlightCode) {
      var spots = getValidSpots(setupHighlightCode);
      var hlRad = c * 0.16;
      spots.forEach(function (sp) {
        if (setupPick && setupPick.r === sp.r && setupPick.c === sp.c) return;
        var pt = toView(sp.r, sp.c);
        ctx.save();
        if (board[sp.r][sp.c]) {
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, c * 0.45, 0, Math.PI * 2);
          ctx.lineWidth = 2.4;
          ctx.setLineDash([4, 3]);
          ctx.strokeStyle = 'rgba(245, 158, 11, 0.9)';
          ctx.stroke();
        } else {
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, hlRad, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(22, 163, 74, 0.72)';
          ctx.fill();
          ctx.lineWidth = 2;
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
          ctx.stroke();
        }
        ctx.restore();
      });
    }

    // 绘制棋子
    var rad = c * 0.43;
    for (var rr = 0; rr < 10; rr++) {
      for (var cc = 0; cc < 9; cc++) {
        var code = board[rr][cc];
        if (!code) continue;
        if (anim && anim.tr === rr && anim.tc === cc) continue;
        var pos = toView(rr, cc);
        var isSel = selected && selected.r === rr && selected.c === cc || setupMode && setupPick && setupPick.r === rr && setupPick.c === cc;
        drawPiece(code, pos.x, pos.y, isSel ? rad * 1.05 : rad, isSel);
      }
    }

    // 动画中棋子
    if (anim) {
      var t = Math.min(1, (performance.now() - anim.start) / anim.dur);
      var ease = 1 - Math.pow(1 - t, 3);
      var ap1 = toView(anim.fr, anim.fc),
        ap2 = toView(anim.tr, anim.tc);
      drawPiece(anim.piece, ap1.x + (ap2.x - ap1.x) * ease, ap1.y + (ap2.y - ap1.y) * ease, rad * 1.04, false);
    }

    // 合法落点提示点
    if (selected && legalTargets.length && !setupMode) {
      legalTargets.forEach(function (m) {
        var pt = toView(m.tr, m.tc);
        ctx.save();
        if (m.cap) {
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, rad * 1.06, 0, Math.PI * 2);
          ctx.lineWidth = 3;
          ctx.strokeStyle = 'rgba(220, 38, 38, 0.88)';
          ctx.stroke();
        } else {
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, c * 0.14, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(22, 163, 74, 0.78)';
          ctx.fill();
          ctx.lineWidth = 1.5;
          ctx.strokeStyle = '#fff';
          ctx.stroke();
        }
        ctx.restore();
      });
    }
  }

  // ==================== 棋盘点击与长按交互 ====================
  canvas.addEventListener('contextmenu', function (e) {
    if (setupMode) e.preventDefault();
  });
  canvas.addEventListener('pointerdown', function (e) {
    if (!setupMode) return;
    var rect = getGameRect(canvas);
    var cell = fromCanvasXY(getGamePoint(e, "clientX") - rect.left, getGamePoint(e, "clientY") - rect.top);
    if (!cell) return;
    var code = board[cell.r][cell.c];
    if (!code) return;
    clearTimeout(longPressTimer);
    longPressTimer = setTimeout(function () {
      longPressTimer = null;
      suppressNextClick = true;
      setupPick = {
        r: cell.r,
        c: cell.c,
        code: code
      };
      setupHighlightCode = code;
      setupTool = code;
      renderPalettes();
      drawBoard();
      showToast('已拿起「' + PIECE_META[code].name + '」，点击高亮位置即可移动');
    }, 320);
  });
  function cancelBoardPress() {
    if (longPressTimer) {
      clearTimeout(longPressTimer);
      longPressTimer = null;
    }
  }
  canvas.addEventListener('pointerup', cancelBoardPress);
  canvas.addEventListener('pointerleave', cancelBoardPress);
  canvas.addEventListener('pointercancel', cancelBoardPress);
  canvas.addEventListener('click', function (e) {
    if (suppressNextClick) {
      suppressNextClick = false;
      return;
    }
    var rect = getGameRect(canvas);
    var cell = fromCanvasXY(getGamePoint(e, "clientX") - rect.left, getGamePoint(e, "clientY") - rect.top);
    if (!cell) return;
    if (setupMode) {
      var r = cell.r,
        c = cell.c;
      // 若长按拿起了棋盘上的某枚棋子 -> 移动到目标合法位置
      if (setupPick) {
        if (setupPick.r === r && setupPick.c === c) {
          setupPick = null;
          setupHighlightCode = '';
          drawBoard();
          return;
        }
        if (!isValidPlacement(setupPick.code, r, c)) {
          showToast('该位置不符合「' + PIECE_META[setupPick.code].name + '」的落子规则');
          return;
        }
        board[r][c] = setupPick.code;
        board[setupPick.r][setupPick.c] = null;
        setupPick = null;
        setupHighlightCode = '';
        playSound('move');
        renderPalettes();
        drawBoard();
        return;
      }
      if (setupTool === 'ERASE') {
        board[r][c] = null;
      } else {
        if (board[r][c] === setupTool) {
          board[r][c] = null;
        } else {
          var cnt = countPieces(board);
          var curOnCell = board[r][c];
          var effectiveCnt = cnt[setupTool] - (curOnCell === setupTool ? 1 : 0);
          if (effectiveCnt >= PIECE_META[setupTool].max) {
            showToast(PIECE_META[setupTool].name + ' 数量已达上限');
            return;
          }
          if (!isValidPlacement(setupTool, r, c)) {
            showToast('该位置不符合「' + PIECE_META[setupTool].name + '」的落子规则');
            return;
          }
          board[r][c] = setupTool;
          playSound('move');
        }
      }
      renderPalettes();
      drawBoard();
      return;
    }
    if (gameOver || aiThinking) return;
    if (gameMode === 'ai' && turn !== playerSide) return;
    var clickedPiece = board[cell.r][cell.c];
    // 若已选中己方棋子，且点击了合法目标格 -> 落子
    if (selected) {
      for (var i = 0; i < legalTargets.length; i++) {
        var m = legalTargets[i];
        if (m.tr === cell.r && m.tc === cell.c) {
          executeMove(m, true);
          return;
        }
      }
    }
    // 选中当前轮次己方棋子
    if (clickedPiece && clickedPiece[0] === turn) {
      selected = {
        r: cell.r,
        c: cell.c
      };
      legalTargets = genLegalMovesFor(board, cell.r, cell.c);
      hintMove = null;
      drawBoard();
    } else {
      selected = null;
      legalTargets = [];
      drawBoard();
    }
  });

  // ==================== UI 状态刷新 ====================
  function updateUI() {
    var topSide = opp(playerSide);
    var botSide = playerSide;
    var topBar = document.getElementById('topBar');
    var botBar = document.getElementById('botBar');
    var topChip = document.getElementById('topChip');
    var botChip = document.getElementById('botChip');
    topChip.className = 'side-chip ' + (topSide === 'r' ? 'red' : 'black');
    topChip.textContent = topSide === 'r' ? '帥' : '將';
    botChip.className = 'side-chip ' + (botSide === 'r' ? 'red' : 'black');
    botChip.textContent = botSide === 'r' ? '帥' : '將';
    var topRole = gameMode === 'ai' ? '电脑 AI' : '对手';
    document.getElementById('topName').textContent = topRole + '（' + (topSide === 'r' ? '红方' : '黑方') + '）';
    document.getElementById('botName').textContent = '我方（' + (botSide === 'r' ? '红方' : '黑方') + '）';
    topBar.classList.toggle('turn', !setupMode && !gameOver && turn === topSide);
    botBar.classList.toggle('turn', !setupMode && !gameOver && turn === botSide);
    document.getElementById('topTurnPill').textContent = aiThinking ? '思考中...' : '轮到走棋';
    document.getElementById('botTurnPill').textContent = '轮到你走';

    // 吃子展示
    var snap = curSnap();
    function renderCap(elId, list) {
      var el = document.getElementById(elId);
      el.innerHTML = '';
      list.forEach(function (code) {
        var sp = document.createElement('span');
        sp.className = 'cap-dot ' + (code[0] === 'r' ? 'red' : 'black');
        sp.textContent = PIECE_META[code].name;
        el.appendChild(sp);
      });
    }
    renderCap('topCaptured', topSide === 'r' ? snap.capR : snap.capB);
    renderCap('botCaptured', botSide === 'r' ? snap.capR : snap.capB);

    // 按钮与状态
    document.getElementById('undoBtn').disabled = setupMode || historyIndex <= 0;
    document.getElementById('redoBtn').disabled = setupMode || historyIndex >= history.length - 1;
    document.getElementById('hintBtn').disabled = setupMode || gameOver || aiThinking;
    var statusTxt = setupMode ? '自定义摆棋中' : gameOver ? gameResult : aiThinking ? 'AI 思考中...' : (turn === 'r' ? '红方' : '黑方') + '走棋';
    document.getElementById('gameStatusText').textContent = statusTxt;
    document.getElementById('stepCountText').textContent = '第 ' + Math.ceil(historyIndex / 2) + ' 回合';

    // 棋谱
    var mb = document.getElementById('movesBox');
    if (history.length <= 1) {
      mb.innerHTML = '<div class="moves-empty">暂无着法记录</div>';
    } else {
      var html = '';
      for (var i = 1; i < history.length; i++) {
        var cls = 'move-item' + (i === historyIndex ? ' cur' : '');
        var faded = i > historyIndex ? ' style="opacity:0.42;"' : '';
        html += '<div class="' + cls + '"' + faded + '><span class="move-idx">' + i + '.</span><span>' + history[i].notation + '</span></div>';
      }
      mb.innerHTML = html;
      mb.scrollTop = mb.scrollHeight;
    }
  }

  // 初始化
  resetToBoard(standardBoard(), 'r');
  resizeCanvas();
})();
env.installKeyboardBoundary()
}
