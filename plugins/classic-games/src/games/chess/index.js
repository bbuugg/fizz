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

  // ==================== 音效合成 ====================
  var soundOn = true,
    audioCtx = null;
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
      var o = audioCtx.createOscillator(),
        g = audioCtx.createGain();
      if (type === 'move') {
        o.type = 'triangle';
        o.frequency.setValueAtTime(240, now);
        o.frequency.exponentialRampToValueAtTime(110, now + 0.06);
        g.gain.setValueAtTime(0.16, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.065);
        o.connect(g);
        g.connect(audioCtx.destination);
        o.start(now);
        o.stop(now + 0.07);
      } else if (type === 'capture') {
        o.type = 'sawtooth';
        o.frequency.setValueAtTime(175, now);
        o.frequency.exponentialRampToValueAtTime(65, now + 0.1);
        g.gain.setValueAtTime(0.2, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
        o.connect(g);
        g.connect(audioCtx.destination);
        o.start(now);
        o.stop(now + 0.12);
      } else if (type === 'check') {
        o.type = 'sine';
        o.frequency.setValueAtTime(640, now);
        o.frequency.setValueAtTime(920, now + 0.08);
        g.gain.setValueAtTime(0.14, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
        o.connect(g);
        g.connect(audioCtx.destination);
        o.start(now);
        o.stop(now + 0.27);
      } else if (type === 'win') {
        [523, 659, 784, 1046].forEach(function (f, idx) {
          var o2 = audioCtx.createOscillator(),
            g2 = audioCtx.createGain();
          o2.type = 'triangle';
          o2.frequency.setValueAtTime(f, now + idx * 0.09);
          g2.gain.setValueAtTime(0.12, now + idx * 0.09);
          g2.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.09 + 0.24);
          o2.connect(g2);
          g2.connect(audioCtx.destination);
          o2.start(now + idx * 0.09);
          o2.stop(now + idx * 0.09 + 0.25);
        });
      }
    } catch (e) {}
  }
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

  // ==================== 棋子元数据与科普 ====================
  var FILES = 'abcdefgh';
  var PIECE_INFO = {
    K: {
      cn: '王',
      symW: '♔',
      symB: '♚',
      val: 20000,
      tip: '每次向任意方向走 1 格，绝不能走进被攻击的格子。开局可通过「王车易位」一次性走 2 格藏入安全角！'
    },
    Q: {
      cn: '后',
      symW: '♕',
      symB: '♛',
      val: 900,
      tip: '全场最强子力！可横、竖、斜任意距离移动。开局别太早孤军深入，容易被对方小棋子追赶浪费步数。'
    },
    R: {
      cn: '车',
      symW: '♖',
      symB: '♜',
      val: 500,
      tip: '横竖直线任意距离移动。适合在没有兵阻挡的「开放纵线」或底线发挥巨大威力。'
    },
    B: {
      cn: '象',
      symW: '♗',
      symB: '♝',
      val: 330,
      tip: '沿斜线任意距离移动，每只象终身只走同色格（白格象/黑格象）。双象配合控制斜线非常强！'
    },
    N: {
      cn: '马',
      symW: '♘',
      symB: '♞',
      val: 320,
      tip: '走「日」字（2格+1格），是唯一能跳过其他棋子的子力！放在棋盘中央比放边角控制格多一倍。'
    },
    P: {
      cn: '兵',
      symW: '♙',
      symB: '♟',
      val: 100,
      tip: '直走斜吃、永不后退；第一步可前进 1 或 2 格，走到对方底线可「升变」为后/车/象/马！'
    }
  };
  function sqName(r, c) {
    return FILES[c] + (8 - r);
  }
  function opp(side) {
    return side === 'w' ? 'b' : 'w';
  }
  function inBounds(r, c) {
    return r >= 0 && r < 8 && c >= 0 && c < 8;
  }
  function pieceSym(code) {
    return code[0] === 'w' ? PIECE_INFO[code[1]].symW : PIECE_INFO[code[1]].symB;
  }
  function pieceCn(code) {
    return PIECE_INFO[code[1]].cn;
  }
  function initState() {
    var b = [['bR', 'bN', 'bB', 'bQ', 'bK', 'bB', 'bN', 'bR'], ['bP', 'bP', 'bP', 'bP', 'bP', 'bP', 'bP', 'bP'], [null, null, null, null, null, null, null, null], [null, null, null, null, null, null, null, null], [null, null, null, null, null, null, null, null], [null, null, null, null, null, null, null, null], ['wP', 'wP', 'wP', 'wP', 'wP', 'wP', 'wP', 'wP'], ['wR', 'wN', 'wB', 'wQ', 'wK', 'wB', 'wN', 'wR']];
    return {
      board: b,
      turn: 'w',
      castle: {
        wK: true,
        wQ: true,
        bK: true,
        bQ: true
      },
      ep: null // { r, c } 可吃过路兵的目标格
    };
  }
  function cloneState(st) {
    return {
      board: st.board.map(function (row) {
        return row.slice();
      }),
      turn: st.turn,
      castle: {
        wK: st.castle.wK,
        wQ: st.castle.wQ,
        bK: st.castle.bK,
        bQ: st.castle.bQ
      },
      ep: st.ep ? {
        r: st.ep.r,
        c: st.ep.c
      } : null
    };
  }

  // ==================== 完整国际象棋规则引擎 ====================
  function isSquareAttacked(b, r, c, bySide) {
    // 1. 兵攻击
    var pRow = bySide === 'w' ? r + 1 : r - 1;
    if (inBounds(pRow, c - 1) && b[pRow][c - 1] === bySide + 'P') return true;
    if (inBounds(pRow, c + 1) && b[pRow][c + 1] === bySide + 'P') return true;
    // 2. 马
    var nD = [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]];
    for (var i = 0; i < 8; i++) {
      var nr = r + nD[i][0],
        nc = c + nD[i][1];
      if (inBounds(nr, nc) && b[nr][nc] === bySide + 'N') return true;
    }
    // 3. 王
    for (var dr = -1; dr <= 1; dr++) {
      for (var dc = -1; dc <= 1; dc++) {
        if (!dr && !dc) continue;
        if (inBounds(r + dr, c + dc) && b[r + dr][c + dc] === bySide + 'K') return true;
      }
    }
    // 4. 车/后（直线）
    var ortho = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (var oi = 0; oi < 4; oi++) {
      var r2 = r + ortho[oi][0],
        c2 = c + ortho[oi][1];
      while (inBounds(r2, c2)) {
        var p = b[r2][c2];
        if (p) {
          if (p === bySide + 'R' || p === bySide + 'Q') return true;
          break;
        }
        r2 += ortho[oi][0];
        c2 += ortho[oi][1];
      }
    }
    // 5. 象/后（斜线）
    var diag = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
    for (var di = 0; di < 4; di++) {
      var r3 = r + diag[di][0],
        c3 = c + diag[di][1];
      while (inBounds(r3, c3)) {
        var p2 = b[r3][c3];
        if (p2) {
          if (p2 === bySide + 'B' || p2 === bySide + 'Q') return true;
          break;
        }
        r3 += diag[di][0];
        c3 += diag[di][1];
      }
    }
    return false;
  }
  function findKing(b, side) {
    var k = side + 'K';
    for (var r = 0; r < 8; r++) for (var c = 0; c < 8; c++) if (b[r][c] === k) return {
      r: r,
      c: c
    };
    return null;
  }
  function isInCheck(b, side) {
    var k = findKing(b, side);
    return !k || isSquareAttacked(b, k.r, k.c, opp(side));
  }
  function applyMoveToState(st, m) {
    var ns = cloneState(st);
    var b = ns.board;
    var p = b[m.fr][m.fc];
    var side = p[0],
      type = p[1];
    b[m.fr][m.fc] = null;
    // 吃过路兵
    if (m.enPassant) {
      var capR = side === 'w' ? m.tr + 1 : m.tr - 1;
      b[capR][m.tc] = null;
    }
    // 升变
    b[m.tr][m.tc] = m.promo ? side + m.promo : p;
    // 王车易位搬运车
    if (m.castle === 'K') {
      b[m.fr][5] = side + 'R';
      b[m.fr][7] = null;
    } else if (m.castle === 'Q') {
      b[m.fr][3] = side + 'R';
      b[m.fr][0] = null;
    }
    // 更新易位权
    if (type === 'K') {
      ns.castle[side + 'K'] = false;
      ns.castle[side + 'Q'] = false;
    }
    if (m.fr === 7 && m.fc === 0) ns.castle.wQ = false;
    if (m.fr === 7 && m.fc === 7) ns.castle.wK = false;
    if (m.fr === 0 && m.fc === 0) ns.castle.bQ = false;
    if (m.fr === 0 && m.fc === 7) ns.castle.bK = false;
    if (m.tr === 7 && m.tc === 0) ns.castle.wQ = false;
    if (m.tr === 7 && m.tc === 7) ns.castle.wK = false;
    if (m.tr === 0 && m.tc === 0) ns.castle.bQ = false;
    if (m.tr === 0 && m.tc === 7) ns.castle.bK = false;
    // 更新过路兵目标格
    ns.ep = type === 'P' && Math.abs(m.tr - m.fr) === 2 ? {
      r: (m.fr + m.tr) / 2,
      c: m.fc
    } : null;
    ns.turn = opp(side);
    return ns;
  }
  function genLegalMovesFor(st, r, c) {
    var b = st.board,
      p = b[r][c];
    if (!p) return [];
    var side = p[0],
      type = p[1],
      raw = [];
    function addMove(tr, tc, extra) {
      var m = Object.assign({
        fr: r,
        fc: c,
        tr: tr,
        tc: tc,
        cap: b[tr][tc]
      }, extra || {});
      raw.push(m);
    }
    if (type === 'P') {
      var dir = side === 'w' ? -1 : 1;
      var startR = side === 'w' ? 6 : 1;
      var promoR = side === 'w' ? 0 : 7;
      var nr = r + dir;
      if (inBounds(nr, c) && !b[nr][c]) {
        if (nr === promoR) ['Q', 'R', 'B', 'N'].forEach(function (pr) {
          addMove(nr, c, {
            promo: pr
          });
        });else {
          addMove(nr, c);
          if (r === startR && !b[r + dir * 2][c]) addMove(r + dir * 2, c);
        }
      }
      [-1, 1].forEach(function (dc) {
        var nc = c + dc;
        if (!inBounds(nr, nc)) return;
        if (b[nr][nc] && b[nr][nc][0] !== side) {
          if (nr === promoR) ['Q', 'R', 'B', 'N'].forEach(function (pr) {
            addMove(nr, nc, {
              promo: pr
            });
          });else addMove(nr, nc);
        } else if (st.ep && st.ep.r === nr && st.ep.c === nc) {
          addMove(nr, nc, {
            enPassant: true,
            cap: opp(side) + 'P'
          });
        }
      });
    } else if (type === 'N') {
      [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]].forEach(function (d) {
        var nr = r + d[0],
          nc = c + d[1];
        if (inBounds(nr, nc) && (!b[nr][nc] || b[nr][nc][0] !== side)) addMove(nr, nc);
      });
    } else if (type === 'K') {
      for (var dr = -1; dr <= 1; dr++) {
        for (var dc = -1; dc <= 1; dc++) {
          if (!dr && !dc) continue;
          var kr = r + dr,
            kc = c + dc;
          if (inBounds(kr, kc) && (!b[kr][kc] || b[kr][kc][0] !== side)) addMove(kr, kc);
        }
      }
      // 王车易位
      var homeR = side === 'w' ? 7 : 0;
      if (r === homeR && c === 4 && !isSquareAttacked(b, homeR, 4, opp(side))) {
        if (st.castle[side + 'K'] && !b[homeR][5] && !b[homeR][6] && b[homeR][7] === side + 'R' && !isSquareAttacked(b, homeR, 5, opp(side)) && !isSquareAttacked(b, homeR, 6, opp(side))) {
          addMove(homeR, 6, {
            castle: 'K'
          });
        }
        if (st.castle[side + 'Q'] && !b[homeR][3] && !b[homeR][2] && !b[homeR][1] && b[homeR][0] === side + 'R' && !isSquareAttacked(b, homeR, 3, opp(side)) && !isSquareAttacked(b, homeR, 2, opp(side))) {
          addMove(homeR, 2, {
            castle: 'Q'
          });
        }
      }
    } else {
      var dirs = type === 'R' ? [[1, 0], [-1, 0], [0, 1], [0, -1]] : type === 'B' ? [[1, 1], [1, -1], [-1, 1], [-1, -1]] : [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
      dirs.forEach(function (d) {
        var nr = r + d[0],
          nc = c + d[1];
        while (inBounds(nr, nc)) {
          if (!b[nr][nc]) addMove(nr, nc);else {
            if (b[nr][nc][0] !== side) addMove(nr, nc);
            break;
          }
          nr += d[0];
          nc += d[1];
        }
      });
    }
    // 过滤导致己方被将军的非法着法
    return raw.filter(function (m) {
      var ns = applyMoveToState(st, m);
      return !isInCheck(ns.board, side);
    });
  }
  function genAllLegalMoves(st, side) {
    var all = [];
    for (var r = 0; r < 8; r++) {
      for (var c = 0; c < 8; c++) {
        if (st.board[r][c] && st.board[r][c][0] === side) {
          all = all.concat(genLegalMovesFor(st, r, c));
        }
      }
    }
    return all;
  }
  function formatSAN(st, m, afterSt) {
    if (m.castle === 'K') return 'O-O';
    if (m.castle === 'Q') return 'O-O-O';
    var p = st.board[m.fr][m.fc],
      type = p[1];
    var s = type === 'P' ? m.cap ? FILES[m.fc] : '' : type;
    if (m.cap) s += 'x';
    s += sqName(m.tr, m.tc);
    if (m.promo) s += '=' + m.promo;
    if (isInCheck(afterSt.board, afterSt.turn)) {
      var nextMoves = genAllLegalMoves(afterSt, afterSt.turn);
      s += nextMoves.length ? '+' : '#';
    }
    return s;
  }

  // ==================== AI 评估与搜索引擎 ====================
  var PST = {
    P: [[0, 0, 0, 0, 0, 0, 0, 0], [50, 50, 50, 50, 50, 50, 50, 50], [10, 10, 20, 30, 30, 20, 10, 10], [5, 5, 10, 27, 27, 10, 5, 5], [0, 0, 0, 24, 24, 0, 0, 0], [5, -5, -10, 0, 0, -10, -5, 5], [5, 10, 10, -20, -20, 10, 10, 5], [0, 0, 0, 0, 0, 0, 0, 0]],
    N: [[-50, -40, -30, -30, -30, -30, -40, -50], [-40, -20, 0, 0, 0, 0, -20, -40], [-30, 0, 10, 15, 15, 10, 0, -30], [-30, 5, 15, 20, 20, 15, 5, -30], [-30, 0, 15, 20, 20, 15, 0, -30], [-30, 5, 10, 15, 15, 10, 5, -30], [-40, -20, 0, 5, 5, 0, -20, -40], [-50, -40, -30, -30, -30, -30, -40, -50]],
    B: [[-20, -10, -10, -10, -10, -10, -10, -20], [-10, 0, 0, 0, 0, 0, 0, -10], [-10, 0, 5, 10, 10, 5, 0, -10], [-10, 5, 5, 10, 10, 5, 5, -10], [-10, 0, 10, 10, 10, 10, 0, -10], [-10, 10, 10, 10, 10, 10, 10, -10], [-10, 5, 0, 0, 0, 0, 5, -10], [-20, -10, -10, -10, -10, -10, -10, -20]],
    R: [[0, 0, 0, 0, 0, 0, 0, 0], [5, 10, 10, 10, 10, 10, 10, 5], [-5, 0, 0, 0, 0, 0, 0, -5], [-5, 0, 0, 0, 0, 0, 0, -5], [-5, 0, 0, 0, 0, 0, 0, -5], [-5, 0, 0, 0, 0, 0, 0, -5], [-5, 0, 0, 0, 0, 0, 0, -5], [0, 0, 0, 5, 5, 0, 0, 0]],
    Q: [[-20, -10, -10, -5, -5, -10, -10, -20], [-10, 0, 0, 0, 0, 0, 0, -10], [-10, 0, 5, 5, 5, 5, 0, -10], [-5, 0, 5, 5, 5, 5, 0, -5], [0, 0, 5, 5, 5, 5, 0, -5], [-10, 5, 5, 5, 5, 5, 0, -10], [-10, 0, 5, 0, 0, 0, 0, -10], [-20, -10, -10, -5, -5, -10, -10, -20]],
    K: [[-30, -40, -40, -50, -50, -40, -40, -30], [-30, -40, -40, -50, -50, -40, -40, -30], [-30, -40, -40, -50, -50, -40, -40, -30], [-30, -40, -40, -50, -50, -40, -40, -30], [-20, -30, -30, -40, -40, -30, -30, -20], [-10, -20, -20, -20, -20, -20, -20, -10], [20, 20, 0, 0, 0, 0, 20, 20], [20, 30, 10, 0, 0, 10, 30, 20]]
  };
  function evaluate(st, side) {
    var b = st.board,
      sc = 0;
    for (var r = 0; r < 8; r++) {
      for (var c = 0; c < 8; c++) {
        var p = b[r][c];
        if (!p) continue;
        var pr = p[0] === 'w' ? r : 7 - r;
        var v = PIECE_INFO[p[1]].val + PST[p[1]][pr][c];
        sc += p[0] === side ? v : -v;
      }
    }
    return sc;
  }
  function orderMoves(st, moves) {
    return moves.sort(function (a, b) {
      var sa = (a.cap ? PIECE_INFO[a.cap[1]].val * 10 - PIECE_INFO[st.board[a.fr][a.fc][1]].val : 0) + (a.promo ? 800 : 0) + (a.castle ? 60 : 0);
      var sb = (b.cap ? PIECE_INFO[b.cap[1]].val * 10 - PIECE_INFO[st.board[b.fr][b.fc][1]].val : 0) + (b.promo ? 800 : 0) + (b.castle ? 60 : 0);
      return sb - sa;
    });
  }
  var aiDeadline = 0,
    aiAborted = false,
    aiNodes = 0;
  function alphabeta(st, depth, alpha, beta, ply) {
    aiNodes++;
    if ((aiNodes & 511) === 0 && performance.now() > aiDeadline) {
      aiAborted = true;
      return alpha;
    }
    var moves = orderMoves(st, genAllLegalMoves(st, st.turn));
    if (!moves.length) {
      return isInCheck(st.board, st.turn) ? -90000 + ply * 100 : 0;
    }
    if (depth <= 0) return evaluate(st, st.turn);
    for (var i = 0; i < moves.length; i++) {
      var ns = applyMoveToState(st, moves[i]);
      var sc = -alphabeta(ns, depth - 1, -beta, -alpha, ply + 1);
      if (aiAborted) return alpha;
      if (sc >= beta) return beta;
      if (sc > alpha) alpha = sc;
    }
    return alpha;
  }
  function findBestMove(st, diff) {
    var moves = orderMoves(st, genAllLegalMoves(st, st.turn));
    if (!moves.length) return null;
    if (moves.length === 1) return moves[0];
    aiNodes = 0;
    aiAborted = false;
    if (diff === 1) {
      aiDeadline = performance.now() + 300;
      var scored = moves.map(function (m) {
        var ns = applyMoveToState(st, m);
        return {
          m: m,
          s: -alphabeta(ns, 0, -999999, 999999, 1) + (Math.random() * 80 - 40)
        };
      });
      scored.sort(function (a, b) {
        return b.s - a.s;
      });
      return scored[0].m;
    }
    var maxD = diff === 2 ? 2 : diff === 3 ? 3 : 4;
    aiDeadline = performance.now() + (diff === 2 ? 500 : diff === 3 ? 1000 : 1600);
    var best = moves[0];
    for (var d = 1; d <= maxD; d++) {
      var curBest = null,
        bestSc = -999999,
        alpha = -999999,
        beta = 999999;
      for (var i = 0; i < moves.length; i++) {
        var ns = applyMoveToState(st, moves[i]);
        var sc = -alphabeta(ns, d - 1, -beta, -alpha, 1);
        if (aiAborted) break;
        if (sc > bestSc) {
          bestSc = sc;
          curBest = moves[i];
        }
        if (sc > alpha) alpha = sc;
      }
      if (!aiAborted && curBest) {
        best = curBest;
        var idx = moves.indexOf(curBest);
        if (idx > 0) {
          moves.splice(idx, 1);
          moves.unshift(curBest);
        }
        if (bestSc > 80000) break;
      } else break;
    }
    return best;
  }

  // ==================== 新手教学辅助：走法解释与对手意图分析 ====================
  function isCenterSq(r, c) {
    return (r === 3 || r === 4) && (c === 3 || c === 4);
  }
  function explainRecommendedMove(st, m) {
    if (!m) return '当前已无合法走法。';
    var p = st.board[m.fr][m.fc],
      type = p[1],
      name = PIECE_INFO[type].cn;
    var fromS = sqName(m.fr, m.fc),
      toS = sqName(m.tr, m.tc);
    var ns = applyMoveToState(st, m);
    var head = m.castle === 'K' ? '王车短易位（O-O）' : m.castle === 'Q' ? '王车长易位（O-O-O）' : name + ' ' + fromS + (m.cap ? ' × ' : ' → ') + toS + (m.promo ? ' 升变为' + PIECE_INFO[m.promo].cn : '');
    var reasons = [];
    if (isInCheck(st.board, st.turn)) {
      reasons.push('你正被将军，这一步可以安全化解危机');
    }
    if (isInCheck(ns.board, ns.turn)) {
      var oppMoves = genAllLegalMoves(ns, ns.turn);
      reasons.push(oppMoves.length ? '直接将军对方，掌握进攻主动权' : '直接将死对方获胜！');
    }
    if (m.castle) {
      reasons.push('把国王藏进安全角落，同时让车投入中心战斗');
    } else if (m.promo) {
      reasons.push('兵到达底线升变，瞬间大幅增加子力优势');
    } else if (m.cap) {
      var capName = PIECE_INFO[m.cap[1]].cn;
      var undef = !isSquareAttacked(ns.board, m.tr, m.tc, ns.turn);
      reasons.push(undef ? '免费吃掉对方无保护的「' + capName + '」，白赚子力' : '吃掉对方「' + capName + '」，进行有利的子力交换');
    } else {
      // 判断是否是救子（原格被攻、新格安全）
      if (isSquareAttacked(st.board, m.fr, m.fc, opp(st.turn)) && !isSquareAttacked(ns.board, m.tr, m.tc, ns.turn)) {
        reasons.push('这枚「' + name + '」正受对方威胁，及时撤到安全格避险');
      } else if (type === 'P' && isCenterSq(m.tr, m.tc)) {
        reasons.push('抢占棋盘核心中心格，同时为象和后打开斜线通道');
      } else if ((type === 'N' || type === 'B') && (m.fr === 0 || m.fr === 7)) {
        reasons.push('开局尽快出动轻子（马/象），增加中心控制力并为王车易位做准备');
      } else if (type === 'R') {
        reasons.push('把车调往更活跃的直线，加强中局攻防控制');
      } else {
        reasons.push('稳固阵型并改善子力位置，为后续进攻做铺垫');
      }
    }
    return head + '：' + reasons.join('，') + '。';
  }
  function explainOpponentMove(prevSt, m, afterSt) {
    var p = prevSt.board[m.fr][m.fc],
      side = p[0],
      type = p[1],
      name = PIECE_INFO[type].cn;
    var who = gameMode === 'ai' && side !== playerSide ? '电脑' : side === 'w' ? '白方' : '黑方';
    var act = m.castle === 'K' ? '完成了王车短易位（O-O）' : m.castle === 'Q' ? '完成了王车长易位（O-O-O）' : '将「' + name + '」从 ' + sqName(m.fr, m.fc) + (m.cap ? ' 吃子到 ' : ' 走到 ') + sqName(m.tr, m.tc);
    var detail = [];
    if (m.cap) detail.push('吃掉了你的「' + PIECE_INFO[m.cap[1]].cn + '」');
    if (m.castle) detail.push('把国王保护了起来并激活了车');else if ((type === 'N' || type === 'B') && (m.fr === 0 || m.fr === 7)) detail.push('正在展开轻子抢占中心');else if (type === 'P' && isCenterSq(m.tr, m.tc)) detail.push('意图争夺中心控制权');

    // 检测对方走完后正在威胁我方哪些重要棋子
    var mySide = afterSt.turn;
    if (isInCheck(afterSt.board, mySide)) {
      detail.push('⚠️ 正在将军你！必须立刻移王、吃掉将军子或用子力挡住');
    } else {
      var threatened = [];
      for (var r = 0; r < 8; r++) {
        for (var c = 0; c < 8; c++) {
          var mp = afterSt.board[r][c];
          if (!mp || mp[0] !== mySide || mp[1] === 'K') continue;
          if (isSquareAttacked(afterSt.board, r, c, side)) {
            var defended = isSquareAttacked(afterSt.board, r, c, mySide);
            if (!defended || PIECE_INFO[mp[1]].val > PIECE_INFO[type].val) {
              threatened.push(PIECE_INFO[mp[1]].cn + '(' + sqName(r, c) + ')');
            }
          }
        }
      }
      if (threatened.length) {
        detail.push('⚠️ 注意：你的 ' + threatened.slice(0, 2).join('、') + ' 正受威胁，记得保护或撤退');
      }
    }
    return who + act + (detail.length ? '。' + detail.join('；') + '。' : '。');
  }

  // ==================== 游戏状态 ====================
  var state = initState();
  var playerSide = 'w';
  var gameMode = 'ai';
  var difficulty = 1; // 默认入门，方便新手上手
  var assistMode = true;
  var gameOver = false,
    gameResult = '';
  var selected = null,
    legalMoves = [];
  var coachMove = null;
  var pendingPromo = null; // { moves: [...] }
  var aiThinking = false,
    aiTimer = null;
  var anim = null;
  var history = [],
    historyIndex = -1;
  function pushSnap(lastMove, san, capW, capB, oppExplain) {
    history = history.slice(0, historyIndex + 1);
    history.push({
      state: cloneState(state),
      lastMove: lastMove ? Object.assign({}, lastMove) : null,
      san: san || '',
      capW: capW.slice(),
      capB: capB.slice(),
      oppExplain: oppExplain || '',
      gameOver: gameOver,
      gameResult: gameResult
    });
    historyIndex = history.length - 1;
  }
  function curSnap() {
    return history[historyIndex] || {
      lastMove: null,
      capW: [],
      capB: [],
      oppExplain: ''
    };
  }
  function cancelAi() {
    if (aiTimer) {
      clearTimeout(aiTimer);
      aiTimer = null;
    }
    aiThinking = false;
  }
  function isAiTurn() {
    return !gameOver && gameMode === 'ai' && state.turn !== playerSide;
  }
  function startNewGame() {
    cancelAi();
    state = initState();
    gameOver = false;
    gameResult = '';
    selected = null;
    legalMoves = [];
    coachMove = null;
    pendingPromo = null;
    anim = null;
    document.getElementById('promoModal').classList.remove('show');
    history = [];
    historyIndex = -1;
    pushSnap(null, '', [], [], '国际象棋由白方先走。开局三大原则：占领中心（e4/d4）、尽快出动马和象、尽早王车易位保护国王。');
    updateCoach();
    updateUI();
    drawBoard();
    maybeAiMove();
  }
  function checkEndState() {
    var all = genAllLegalMoves(state, state.turn);
    if (!all.length) {
      gameOver = true;
      if (isInCheck(state.board, state.turn)) {
        var winner = opp(state.turn);
        gameResult = (winner === 'w' ? '白方' : '黑方') + '将死获胜！';
        playSound('win');
      } else {
        gameResult = '逼和平局！';
      }
      history[historyIndex].gameOver = true;
      history[historyIndex].gameResult = gameResult;
      showToast(gameResult);
      return true;
    }
    return false;
  }
  function executeMove(m, withAnim) {
    var prevSt = cloneState(state);
    var p = prevSt.board[m.fr][m.fc];
    var nextSt = applyMoveToState(prevSt, m);
    var san = formatSAN(prevSt, m, nextSt);
    var prev = curSnap();
    var capW = prev.capW.slice(),
      capB = prev.capB.slice();
    if (m.cap) {
      if (p[0] === 'w') capW.push(m.cap);else capB.push(m.cap);
    }
    var oppExp = gameMode === 'pvp' || p[0] !== playerSide ? explainOpponentMove(prevSt, m, nextSt) : '你走了 ' + pieceCn(p) + ' ' + sqName(m.fr, m.fc) + ' → ' + sqName(m.tr, m.tc) + '，等待对方回应...';
    state = nextSt;
    selected = null;
    legalMoves = [];
    coachMove = null;
    document.getElementById('coachPiece').style.display = 'none';
    if (withAnim) {
      anim = {
        piece: m.promo ? p[0] + m.promo : p,
        fr: m.fr,
        fc: m.fc,
        tr: m.tr,
        tc: m.tc,
        start: performance.now(),
        dur: 165
      };
      requestAnimationFrame(animLoop);
    }
    pushSnap(m, san, capW, capB, oppExp);
    var ended = checkEndState();
    if (!ended) {
      if (isInCheck(state.board, state.turn)) {
        playSound('check');
        showToast('将军！');
      } else {
        playSound(m.cap ? 'capture' : 'move');
      }
    }
    updateCoach();
    updateUI();
    drawBoard();
    if (!ended) maybeAiMove();
  }
  function animLoop() {
    drawBoard();
    if (anim && performance.now() - anim.start < anim.dur) requestAnimationFrame(animLoop);else {
      anim = null;
      drawBoard();
    }
  }
  function maybeAiMove() {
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
      var m = findBestMove(state, difficulty);
      aiThinking = false;
      if (m) executeMove(m, true);else {
        checkEndState();
        updateUI();
      }
    }, 300);
  }
  function updateCoach() {
    var snap = curSnap();
    document.getElementById('coachOppText').textContent = snap.oppExplain || '开局中，注意控制中心格。';
    if (!assistMode) {
      coachMove = null;
      return;
    }
    if (gameOver) {
      coachMove = null;
      document.getElementById('coachRecText').textContent = '本局已结束（' + gameResult + '），点击「新开一局」再来一盘！';
      document.getElementById('applyCoachBtn').disabled = true;
      return;
    }
    if (isAiTurn()) {
      coachMove = null;
      document.getElementById('coachRecText').textContent = '对方正在思考，稍后会为你分析应对着法...';
      document.getElementById('applyCoachBtn').disabled = true;
      return;
    }
    coachMove = findBestMove(state, 2);
    document.getElementById('coachRecText').textContent = explainRecommendedMove(state, coachMove);
    document.getElementById('applyCoachBtn').disabled = !coachMove;
  }

  // ==================== 悔棋 / 取消悔棋 / 控制 ====================
  function applySnap(idx) {
    cancelAi();
    historyIndex = idx;
    var s = history[idx];
    state = cloneState(s.state);
    gameOver = s.gameOver;
    gameResult = s.gameResult;
    selected = null;
    legalMoves = [];
    pendingPromo = null;
    anim = null;
    document.getElementById('promoModal').classList.remove('show');
    document.getElementById('coachPiece').style.display = 'none';
    updateCoach();
    updateUI();
    drawBoard();
  }
  document.getElementById('undoBtn').addEventListener('click', function () {
    if (historyIndex <= 0) return;
    var wasThinking = aiThinking;
    cancelAi();
    var steps = gameMode === 'ai' && !wasThinking && state.turn === playerSide && historyIndex >= 2 ? 2 : 1;
    applySnap(Math.max(0, historyIndex - steps));
    showToast('已悔棋');
  });
  document.getElementById('redoBtn').addEventListener('click', function () {
    if (historyIndex >= history.length - 1) return;
    cancelAi();
    var steps = gameMode === 'ai' && historyIndex + 2 < history.length && history[historyIndex + 1].state.turn !== playerSide ? 2 : 1;
    applySnap(Math.min(history.length - 1, historyIndex + steps));
    showToast('已取消悔棋');
  });
  document.getElementById('swapBtn').addEventListener('click', function () {
    cancelAi();
    playerSide = opp(playerSide);
    selected = null;
    legalMoves = [];
    updateCoach();
    updateUI();
    drawBoard();
    showToast('已切换为我方执' + (playerSide === 'w' ? '白' : '黑'));
    maybeAiMove();
  });
  document.getElementById('newBtn').addEventListener('click', function () {
    startNewGame();
    showToast('已开启新对局');
  });
  document.getElementById('applyCoachBtn').addEventListener('click', function () {
    if (!coachMove || gameOver || aiThinking || isAiTurn()) return;
    executeMove(coachMove, true);
  });
  document.getElementById('assistToggle').addEventListener('click', function () {
    assistMode = !assistMode;
    this.classList.toggle('on', assistMode);
    this.textContent = assistMode ? '辅助已开启' : '辅助已关闭';
    document.getElementById('coachCard').classList.toggle('off', !assistMode);
    document.getElementById('coachBody').style.display = assistMode ? 'flex' : 'none';
    updateCoach();
    drawBoard();
  });
  function bindSeg(id, fn) {
    var el = document.getElementById(id);
    el.addEventListener('click', function (e) {
      var btn = e.target.closest('.seg-btn');
      if (!btn) return;
      el.querySelectorAll('.seg-btn').forEach(function (b) {
        b.classList.remove('active');
      });
      btn.classList.add('active');
      fn(btn.getAttribute('data-val'));
    });
  }
  bindSeg('modeSeg', function (v) {
    gameMode = v;
    document.getElementById('diffWrap').style.display = v === 'ai' ? 'block' : 'none';
    cancelAi();
    updateCoach();
    updateUI();
    drawBoard();
    maybeAiMove();
  });
  bindSeg('diffSeg', function (v) {
    difficulty = parseInt(v, 10) || 1;
    var names = ['', '入门', '普通', '进阶', '大师'];
    showToast('AI 难度：' + names[difficulty]);
  });

  // ==================== 高清 Canvas 棋盘渲染 ====================
  var canvas = document.getElementById('boardCanvas');
  var ctx = canvas.getContext('2d');
  var size = 480;
  function resizeCanvas() {
    var rect = getGameRect(canvas.parentElement);
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    size = rect.width;
    canvas.width = Math.round(size * dpr);
    canvas.height = Math.round(size * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawBoard();
  }
  window.addEventListener('resize', resizeCanvas);
  function toView(r, c) {
    var flip = playerSide === 'b';
    var vr = flip ? 7 - r : r,
      vc = flip ? 7 - c : c;
    var cell = size / 8;
    return {
      x: vc * cell,
      y: vr * cell,
      cx: (vc + 0.5) * cell,
      cy: (vr + 0.5) * cell,
      cell: cell
    };
  }
  function fromXY(x, y) {
    var cell = size / 8;
    var vc = Math.floor(x / cell),
      vr = Math.floor(y / cell);
    if (vr < 0 || vr > 7 || vc < 0 || vc > 7) return null;
    var flip = playerSide === 'b';
    return {
      r: flip ? 7 - vr : vr,
      c: flip ? 7 - vc : vc
    };
  }
  function drawArrow(fr, fc, tr, tc, color) {
    var p1 = toView(fr, fc),
      p2 = toView(tr, tc),
      cell = p1.cell;
    var dx = p2.cx - p1.cx,
      dy = p2.cy - p1.cy,
      len = Math.hypot(dx, dy);
    if (len < 1) return;
    var ux = dx / len,
      uy = dy / len;
    var sx = p1.cx + ux * cell * 0.22,
      sy = p1.cy + uy * cell * 0.22;
    var ex = p2.cx - ux * cell * 0.22,
      ey = p2.cy - uy * cell * 0.22;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = Math.max(5, cell * 0.14);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(ex - ux * cell * 0.14, ey - uy * cell * 0.14);
    ctx.stroke();
    var head = cell * 0.28,
      ang = Math.atan2(dy, dx);
    ctx.beginPath();
    ctx.moveTo(ex, ey);
    ctx.lineTo(ex - head * Math.cos(ang - 0.52), ey - head * Math.sin(ang - 0.52));
    ctx.lineTo(ex - head * Math.cos(ang + 0.52), ey - head * Math.sin(ang + 0.52));
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
  function drawPiece(code, cx, cy, cell) {
    var isW = code[0] === 'w';
    var sym = isW ? PIECE_INFO[code[1]].symB : PIECE_INFO[code[1]].symB; // 使用实心轮廓字形更立体清晰
    ctx.save();
    ctx.font = Math.round(cell * 0.78) + 'px "Segoe UI Symbol", "Apple Symbols", "Noto Sans Symbols 2", serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.34)';
    ctx.shadowBlur = 4;
    ctx.shadowOffsetY = 2;
    if (isW) {
      ctx.fillStyle = '#fffdf7';
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = '#2c2218';
      ctx.strokeText(sym, cx, cy + cell * 0.04);
      ctx.fillText(sym, cx, cy + cell * 0.04);
    } else {
      ctx.fillStyle = '#1b1e26';
      ctx.lineWidth = 1.4;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.strokeText(sym, cx, cy + cell * 0.04);
      ctx.fillText(sym, cx, cy + cell * 0.04);
    }
    ctx.restore();
  }
  function drawBoard() {
    if (!size) return;
    var cell = size / 8;
    var lm = curSnap().lastMove;
    var checkedKing = isInCheck(state.board, state.turn) ? findKing(state.board, state.turn) : null;

    // 1. 棋盘方格与坐标
    for (var r = 0; r < 8; r++) {
      for (var c = 0; c < 8; c++) {
        var v = toView(r, c);
        var isLight = (r + c) % 2 === 0;
        ctx.fillStyle = isLight ? '#f0d9b5' : '#b58863';
        ctx.fillRect(v.x, v.y, cell + 0.5, cell + 0.5);

        // 上一步高亮
        if (lm && (lm.fr === r && lm.fc === c || lm.tr === r && lm.tc === c)) {
          ctx.fillStyle = 'rgba(245, 198, 43, 0.42)';
          ctx.fillRect(v.x, v.y, cell, cell);
        }
        // 选中高亮
        if (selected && selected.r === r && selected.c === c) {
          ctx.fillStyle = 'rgba(59, 130, 246, 0.42)';
          ctx.fillRect(v.x, v.y, cell, cell);
        }
        // 将军红光
        if (checkedKing && checkedKing.r === r && checkedKing.c === c) {
          var rg = ctx.createRadialGradient(v.cx, v.cy, cell * 0.08, v.cx, v.cy, cell * 0.55);
          rg.addColorStop(0, 'rgba(220, 38, 38, 0.85)');
          rg.addColorStop(1, 'rgba(220, 38, 38, 0)');
          ctx.fillStyle = rg;
          ctx.fillRect(v.x, v.y, cell, cell);
        }
      }
    }

    // 坐标文字 (a-h, 1-8)
    ctx.save();
    ctx.font = '700 ' + Math.max(10, Math.round(cell * 0.17)) + 'px system-ui, sans-serif';
    var flip = playerSide === 'b';
    for (var i = 0; i < 8; i++) {
      var rankTxt = String(flip ? i + 1 : 8 - i);
      var fileTxt = FILES[flip ? 7 - i : i];
      ctx.fillStyle = i % 2 === 0 ? '#9a6e4a' : '#f0d9b5';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(rankTxt, 4, i * cell + 3);
      ctx.fillStyle = (i + 7) % 2 === 0 ? '#9a6e4a' : '#f0d9b5';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'bottom';
      ctx.fillText(fileTxt, (i + 1) * cell - 4, size - 3);
    }
    ctx.restore();

    // 2. 新手辅助推荐箭头
    if (assistMode && coachMove && !gameOver && !isAiTurn()) {
      drawArrow(coachMove.fr, coachMove.fc, coachMove.tr, coachMove.tc, 'rgba(22, 163, 74, 0.68)');
    }

    // 3. 棋子
    for (var rr = 0; rr < 8; rr++) {
      for (var cc = 0; cc < 8; cc++) {
        var code = state.board[rr][cc];
        if (!code) continue;
        if (anim && anim.tr === rr && anim.tc === cc) continue;
        var vp = toView(rr, cc);
        drawPiece(code, vp.cx, vp.cy, cell);
      }
    }
    if (anim) {
      var t = Math.min(1, (performance.now() - anim.start) / anim.dur);
      var ease = 1 - Math.pow(1 - t, 3);
      var ap1 = toView(anim.fr, anim.fc),
        ap2 = toView(anim.tr, anim.tc);
      drawPiece(anim.piece, ap1.cx + (ap2.cx - ap1.cx) * ease, ap1.cy + (ap2.cy - ap1.cy) * ease, cell);
    }

    // 4. 合法落点 + 新手辅助危险格警告
    if (selected && legalMoves.length) {
      var seen = {};
      legalMoves.forEach(function (m) {
        var key = m.tr + ',' + m.tc;
        if (seen[key]) return;
        seen[key] = true;
        var vp = toView(m.tr, m.tc);
        // 辅助模式检测：走到这里是否会被对方直接吃掉（且无保护或赔子）
        var risky = false;
        if (assistMode) {
          var ns = applyMoveToState(state, m);
          var attacked = isSquareAttacked(ns.board, m.tr, m.tc, ns.turn);
          var defended = isSquareAttacked(ns.board, m.tr, m.tc, state.turn);
          var myVal = PIECE_INFO[state.board[m.fr][m.fc][1]].val;
          var capVal = m.cap ? PIECE_INFO[m.cap[1]].val : 0;
          if (attacked && (!defended || myVal > capVal + 100)) risky = true;
        }
        ctx.save();
        if (m.cap) {
          ctx.beginPath();
          ctx.arc(vp.cx, vp.cy, cell * 0.43, 0, Math.PI * 2);
          ctx.lineWidth = 4;
          ctx.strokeStyle = risky ? 'rgba(217, 119, 6, 0.92)' : 'rgba(220, 38, 38, 0.85)';
          ctx.stroke();
        } else {
          ctx.beginPath();
          ctx.arc(vp.cx, vp.cy, cell * 0.16, 0, Math.PI * 2);
          ctx.fillStyle = risky ? 'rgba(217, 119, 6, 0.82)' : 'rgba(22, 163, 74, 0.72)';
          ctx.fill();
          if (risky) {
            ctx.lineWidth = 2;
            ctx.strokeStyle = '#fff';
            ctx.stroke();
          }
        }
        ctx.restore();
      });
    }
  }

  // ==================== 点击落子与升变弹窗 ====================
  function openPromoPicker(promoMoves) {
    pendingPromo = promoMoves;
    var box = document.getElementById('promoChoices');
    box.innerHTML = '';
    var side = state.turn;
    ['Q', 'R', 'B', 'N'].forEach(function (type) {
      var mv = promoMoves.find(function (m) {
        return m.promo === type;
      });
      if (!mv) return;
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'promo-btn';
      btn.innerHTML = '<span class="sym">' + (side === 'w' ? PIECE_INFO[type].symW : PIECE_INFO[type].symB) + '</span><span class="lbl">' + PIECE_INFO[type].cn + '</span>';
      btn.addEventListener('click', function () {
        document.getElementById('promoModal').classList.remove('show');
        pendingPromo = null;
        executeMove(mv, true);
      });
      box.appendChild(btn);
    });
    document.getElementById('promoModal').classList.add('show');
  }
  canvas.addEventListener('click', function (e) {
    if (gameOver || aiThinking || isAiTurn() || pendingPromo) return;
    var rect = getGameRect(canvas);
    var sq = fromXY(getGamePoint(e, "clientX") - rect.left, getGamePoint(e, "clientY") - rect.top);
    if (!sq) return;
    if (selected) {
      var matched = legalMoves.filter(function (m) {
        return m.tr === sq.r && m.tc === sq.c;
      });
      if (matched.length === 1) {
        executeMove(matched[0], true);
        return;
      } else if (matched.length > 1) {
        openPromoPicker(matched);
        return;
      }
    }
    var p = state.board[sq.r][sq.c];
    if (p && p[0] === state.turn) {
      selected = {
        r: sq.r,
        c: sq.c
      };
      legalMoves = genLegalMovesFor(state, sq.r, sq.c);
      if (assistMode) {
        var info = PIECE_INFO[p[1]];
        document.getElementById('coachPieceTitle').textContent = pieceSym(p) + ' ' + info.cn + '（' + sqName(sq.r, sq.c) + '）走法说明';
        document.getElementById('coachPieceText').textContent = info.tip + '（绿点=安全格，橙点=易被吃危险格）';
        document.getElementById('coachPiece').style.display = 'block';
      }
      drawBoard();
    } else {
      selected = null;
      legalMoves = [];
      document.getElementById('coachPiece').style.display = 'none';
      drawBoard();
    }
  });

  // ==================== UI 同步 ====================
  function updateUI() {
    var topSide = opp(playerSide),
      botSide = playerSide;
    var topChip = document.getElementById('topChip'),
      botChip = document.getElementById('botChip');
    topChip.className = 'side-chip ' + topSide;
    topChip.textContent = topSide === 'w' ? '♔' : '♚';
    botChip.className = 'side-chip ' + botSide;
    botChip.textContent = botSide === 'w' ? '♔' : '♚';
    var topRole = gameMode === 'ai' ? '电脑 AI' : '对手';
    document.getElementById('topName').textContent = topRole + '（' + (topSide === 'w' ? '白方' : '黑方') + '）';
    document.getElementById('botName').textContent = '我方（' + (botSide === 'w' ? '白方' : '黑方') + '）';
    document.getElementById('topBar').classList.toggle('turn', !gameOver && state.turn === topSide);
    document.getElementById('botBar').classList.toggle('turn', !gameOver && state.turn === botSide);
    document.getElementById('topTurnPill').textContent = aiThinking ? '思考中...' : '轮到走棋';
    var snap = curSnap();
    document.getElementById('topCaptured').textContent = (topSide === 'w' ? snap.capW : snap.capB).map(pieceSym).join('');
    document.getElementById('botCaptured').textContent = (botSide === 'w' ? snap.capW : snap.capB).map(pieceSym).join('');
    document.getElementById('undoBtn').disabled = historyIndex <= 0;
    document.getElementById('redoBtn').disabled = historyIndex >= history.length - 1;
    document.getElementById('gameStatus').textContent = gameOver ? gameResult : aiThinking ? 'AI 思考中...' : (state.turn === 'w' ? '白方' : '黑方') + '回合';
    document.getElementById('stepText').textContent = '第 ' + Math.ceil(historyIndex / 2) + ' 回合';
    var mb = document.getElementById('movesBox');
    if (history.length <= 1) {
      mb.innerHTML = '<div class="moves-empty">暂无着法记录</div>';
    } else {
      var html = '';
      for (var i = 1; i < history.length; i++) {
        var cls = 'move-item' + (i === historyIndex ? ' cur' : '');
        var fade = i > historyIndex ? ' style="opacity:0.4;"' : '';
        html += '<div class="' + cls + '"' + fade + '><span class="move-idx">' + i + '.</span><span>' + history[i].san + '</span></div>';
      }
      mb.innerHTML = html;
      mb.scrollTop = mb.scrollHeight;
    }
  }
  resizeCanvas();
  startNewGame();
})();
env.installKeyboardBoundary()
}
