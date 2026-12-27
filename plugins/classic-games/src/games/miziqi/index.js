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
    draw();
    try {
      localStorage.setItem('baisulight_mode', dark ? 'dark' : 'light');
      localStorage.setItem('onenav_theme_mode', dark ? 'dark' : 'light');
    } catch (e) {}
  });
  window.addEventListener('storage', function (e) {
    if (e.key === 'baisulight_mode' || e.key === 'onenav_theme_mode') {
      document.body.classList.toggle('dark-mode', e.newValue === 'dark');
      syncTheme();
      draw();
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
      if (type === 'place' || type === 'move') {
        var o = audioCtx.createOscillator(),
          g = audioCtx.createGain();
        o.type = type === 'place' ? 'sine' : 'triangle';
        o.frequency.setValueAtTime(type === 'place' ? 420 : 280, now);
        o.frequency.exponentialRampToValueAtTime(type === 'place' ? 210 : 140, now + 0.07);
        g.gain.setValueAtTime(0.14, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
        o.connect(g);
        g.connect(audioCtx.destination);
        o.start(now);
        o.stop(now + 0.085);
      } else if (type === 'win') {
        [523, 659, 784, 1046].forEach(function (f, idx) {
          var o2 = audioCtx.createOscillator(),
            g2 = audioCtx.createGain();
          o2.type = 'triangle';
          o2.frequency.setValueAtTime(f, now + idx * 0.08);
          g2.gain.setValueAtTime(0.11, now + idx * 0.08);
          g2.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.08 + 0.24);
          o2.connect(g2);
          g2.connect(audioCtx.destination);
          o2.start(now + idx * 0.08);
          o2.stop(now + idx * 0.08 + 0.25);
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
    }, 2000);
  }

  // ==================== 规则常量 ====================
  // 8 条三子连线（横 3 + 竖 3 + 主斜 2）
  var WIN_LINES = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];
  // 传统米字棋邻接表（中心天元 4 与周围 8 点全连通，四周按边相连）
  var MIZI_ADJ = [[1, 3, 4], [0, 2, 4], [1, 4, 5], [0, 4, 6], [0, 1, 2, 3, 5, 6, 7, 8], [2, 4, 8], [3, 4, 7], [4, 6, 8], [4, 5, 7]];
  function checkWin(b) {
    for (var i = 0; i < WIN_LINES.length; i++) {
      var l = WIN_LINES[i];
      if (b[l[0]] && b[l[0]] === b[l[1]] && b[l[0]] === b[l[2]]) {
        return {
          winner: b[l[0]],
          line: l
        };
      }
    }
    return null;
  }
  function countSide(b, p) {
    var n = 0;
    for (var i = 0; i < 9; i++) if (b[i] === p) n++;
    return n;
  }
  function getMiziPhase(b) {
    return countSide(b, 1) < 3 || countSide(b, 2) < 3 ? 'place' : 'move';
  }
  function genMiziMoves(b, p) {
    var moves = [];
    if (countSide(b, p) < 3) {
      for (var i = 0; i < 9; i++) if (b[i] === 0) moves.push({
        from: -1,
        to: i
      });
    } else {
      for (var f = 0; f < 9; f++) {
        if (b[f] !== p) continue;
        var adj = MIZI_ADJ[f];
        for (var k = 0; k < adj.length; k++) {
          if (b[adj[k]] === 0) moves.push({
            from: f,
            to: adj[k]
          });
        }
      }
    }
    return moves;
  }

  // ==================== 双玩法 AI 引擎 ====================
  // 1) 井字棋 AI（大师 = 完整 Minimax 不可战胜）
  function tttMinimax(b, cur, aiSide, depth, alpha, beta) {
    var w = checkWin(b);
    if (w) return w.winner === aiSide ? 100 - depth : depth - 100;
    var full = true;
    for (var i = 0; i < 9; i++) if (b[i] === 0) {
      full = false;
      break;
    }
    if (full) return 0;
    if (cur === aiSide) {
      var best = -999;
      for (var j = 0; j < 9; j++) {
        if (b[j] !== 0) continue;
        b[j] = cur;
        var sc = tttMinimax(b, 3 - cur, aiSide, depth + 1, alpha, beta);
        b[j] = 0;
        if (sc > best) best = sc;
        if (sc > alpha) alpha = sc;
        if (beta <= alpha) break;
      }
      return best;
    } else {
      var worst = 999;
      for (var k = 0; k < 9; k++) {
        if (b[k] !== 0) continue;
        b[k] = cur;
        var sc2 = tttMinimax(b, 3 - cur, aiSide, depth + 1, alpha, beta);
        b[k] = 0;
        if (sc2 < worst) worst = sc2;
        if (sc2 < beta) beta = sc2;
        if (beta <= alpha) break;
      }
      return worst;
    }
  }
  function aiPickTTT(b, aiSide, diff) {
    var empties = [];
    for (var i = 0; i < 9; i++) if (b[i] === 0) empties.push(i);
    if (!empties.length) return null;
    if (diff === 1 && Math.random() < 0.55) {
      return {
        from: -1,
        to: empties[Math.floor(Math.random() * empties.length)]
      };
    }
    if (diff === 2 && Math.random() < 0.22) {
      // 仍优先拦截一步胜
      for (var t = 0; t < empties.length; t++) {
        b[empties[t]] = aiSide;
        var winNow = !!checkWin(b);
        b[empties[t]] = 0;
        if (winNow) return {
          from: -1,
          to: empties[t]
        };
      }
      return {
        from: -1,
        to: empties[Math.floor(Math.random() * empties.length)]
      };
    }
    var bestScore = -999,
      bestList = [];
    for (var m = 0; m < empties.length; m++) {
      var idx = empties[m];
      b[idx] = aiSide;
      var sc = tttMinimax(b, 3 - aiSide, aiSide, 1, -999, 999);
      b[idx] = 0;
      if (sc > bestScore) {
        bestScore = sc;
        bestList = [idx];
      } else if (sc === bestScore) bestList.push(idx);
    }
    return {
      from: -1,
      to: bestList[Math.floor(Math.random() * bestList.length)]
    };
  }

  // 2) 米字棋 AI（Alpha-Beta + 天元/双听启发评估）
  function evalMizi(b, aiSide) {
    var oppSide = 3 - aiSide,
      score = 0;
    if (b[4] === aiSide) score += 16;else if (b[4] === oppSide) score -= 16;
    for (var i = 0; i < WIN_LINES.length; i++) {
      var l = WIN_LINES[i],
        a = 0,
        o = 0;
      for (var j = 0; j < 3; j++) {
        if (b[l[j]] === aiSide) a++;else if (b[l[j]] === oppSide) o++;
      }
      if (a === 2 && o === 0) score += 18;else if (o === 2 && a === 0) score -= 20;
    }
    return score;
  }
  function miziAlphaBeta(b, cur, aiSide, depth, maxDepth, alpha, beta) {
    var w = checkWin(b);
    if (w) return w.winner === aiSide ? 500 - depth * 10 : depth * 10 - 500;
    var moves = genMiziMoves(b, cur);
    if (!moves.length) return cur === aiSide ? depth * 10 - 480 : 480 - depth * 10;
    if (depth >= maxDepth) return evalMizi(b, aiSide);
    if (cur === aiSide) {
      var best = -9999;
      for (var i = 0; i < moves.length; i++) {
        var mv = moves[i];
        if (mv.from >= 0) b[mv.from] = 0;
        b[mv.to] = cur;
        var sc = miziAlphaBeta(b, 3 - cur, aiSide, depth + 1, maxDepth, alpha, beta);
        b[mv.to] = 0;
        if (mv.from >= 0) b[mv.from] = cur;
        if (sc > best) best = sc;
        if (sc > alpha) alpha = sc;
        if (beta <= alpha) break;
      }
      return best;
    } else {
      var worst = 9999;
      for (var j = 0; j < moves.length; j++) {
        var mv2 = moves[j];
        if (mv2.from >= 0) b[mv2.from] = 0;
        b[mv2.to] = cur;
        var sc2 = miziAlphaBeta(b, 3 - cur, aiSide, depth + 1, maxDepth, alpha, beta);
        b[mv2.to] = 0;
        if (mv2.from >= 0) b[mv2.from] = cur;
        if (sc2 < worst) worst = sc2;
        if (sc2 < beta) beta = sc2;
        if (beta <= alpha) break;
      }
      return worst;
    }
  }
  function aiPickMizi(b, aiSide, diff) {
    var moves = genMiziMoves(b, aiSide);
    if (!moves.length) return null;
    // 一步必胜优先
    for (var i = 0; i < moves.length; i++) {
      var mv = moves[i];
      if (mv.from >= 0) b[mv.from] = 0;
      b[mv.to] = aiSide;
      var winNow = !!checkWin(b);
      b[mv.to] = 0;
      if (mv.from >= 0) b[mv.from] = aiSide;
      if (winNow) return mv;
    }
    if (diff === 1 && Math.random() < 0.6) {
      return moves[Math.floor(Math.random() * moves.length)];
    }
    var maxD = diff === 1 ? 2 : diff === 2 ? 3 : 6;
    var bestScore = -9999,
      bestList = [];
    for (var k = 0; k < moves.length; k++) {
      var m = moves[k];
      if (m.from >= 0) b[m.from] = 0;
      b[m.to] = aiSide;
      var sc = miziAlphaBeta(b, 3 - aiSide, aiSide, 1, maxD, -9999, 9999);
      // 轻微惩罚来回原路折返
      if (lastMove && m.from === lastMove.to && m.to === lastMove.from) sc -= 8;
      b[m.to] = 0;
      if (m.from >= 0) b[m.from] = aiSide;
      if (sc > bestScore) {
        bestScore = sc;
        bestList = [m];
      } else if (sc === bestScore) bestList.push(m);
    }
    return bestList[Math.floor(Math.random() * bestList.length)];
  }

  // ==================== 游戏状态 ====================
  var gameType = 'ttt'; // 'ttt' | 'mizi'
  var playMode = 'ai'; // 'ai' | 'pvp'
  var difficulty = 2; // 1..3
  var firstSide = 1; // 1=我方先手, 2=电脑先手
  var board = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  var turn = 1; // 1 (红/O) | 2 (蓝/X)
  var selected = -1; // 米字棋走子阶段选中的棋子索引
  var lastMove = null; // { from, to }
  var winLine = null;
  var gameOver = false;
  var moveCount = 0;
  var aiThinking = false,
    aiTimer = null;
  var anim = null; // 米字棋走子滑动动画

  var scores = {
    ttt: {
      p1: 0,
      draw: 0,
      p2: 0
    },
    mizi: {
      p1: 0,
      draw: 0,
      p2: 0
    }
  };
  var history = [],
    historyIndex = -1;
  function pushSnap() {
    history = history.slice(0, historyIndex + 1);
    history.push({
      board: board.slice(),
      turn: turn,
      lastMove: lastMove ? {
        from: lastMove.from,
        to: lastMove.to
      } : null,
      winLine: winLine ? winLine.slice() : null,
      gameOver: gameOver,
      moveCount: moveCount
    });
    historyIndex = history.length - 1;
  }
  function cancelAi() {
    if (aiTimer) {
      clearTimeout(aiTimer);
      aiTimer = null;
    }
    aiThinking = false;
  }
  function startNewGame() {
    cancelAi();
    board = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    turn = playMode === 'ai' ? firstSide : 1;
    selected = -1;
    lastMove = null;
    winLine = null;
    gameOver = false;
    moveCount = 0;
    anim = null;
    history = [];
    historyIndex = -1;
    document.getElementById('resultOverlay').classList.remove('show');
    pushSnap();
    updateUI();
    draw();
    maybeAiMove();
  }
  function isAiTurn() {
    return !gameOver && playMode === 'ai' && turn === 2;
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
      var bCopy = board.slice();
      var mv = gameType === 'ttt' ? aiPickTTT(bCopy, 2, difficulty) : aiPickMizi(bCopy, 2, difficulty);
      aiThinking = false;
      if (mv) applyMove(mv, true);else updateUI();
    }, 300);
  }
  function finishGame(winner, line, reason) {
    gameOver = true;
    winLine = line || null;
    var sc = scores[gameType];
    var title = '',
      sub = reason || '';
    if (winner === 0) {
      sc.draw++;
      title = '平局握手';
      sub = reason || '势均力敌，旗鼓相当';
    } else if (winner === 1) {
      sc.p1++;
      title = playMode === 'ai' ? '你赢了！' : '红方获胜！';
      sub = reason || '三子连珠，漂亮！';
      playSound('win');
    } else {
      sc.p2++;
      title = playMode === 'ai' ? '电脑获胜' : '蓝方获胜！';
      sub = reason || '再来一局扳回一城';
      playSound('win');
    }
    document.getElementById('resultTitle').textContent = title;
    document.getElementById('resultSub').textContent = sub;
    document.getElementById('resultOverlay').classList.add('show');
    history[historyIndex].gameOver = true;
    history[historyIndex].winLine = winLine ? winLine.slice() : null;
    updateUI();
    draw();
  }
  function applyMove(mv, withAnim) {
    var p = turn;
    if (mv.from >= 0) {
      board[mv.from] = 0;
      board[mv.to] = p;
      if (withAnim) {
        anim = {
          side: p,
          from: mv.from,
          to: mv.to,
          start: performance.now(),
          dur: 170
        };
        requestAnimationFrame(animLoop);
      }
      playSound('move');
    } else {
      board[mv.to] = p;
      playSound('place');
    }
    lastMove = {
      from: mv.from,
      to: mv.to
    };
    selected = -1;
    moveCount++;
    turn = 3 - turn;
    pushSnap();
    var w = checkWin(board);
    if (w) {
      finishGame(w.winner, w.line, '三子连珠获胜');
      return;
    }
    if (gameType === 'ttt') {
      var full = board.every(function (v) {
        return v !== 0;
      });
      if (full) {
        finishGame(0, null, '九格已满，双方平局');
        return;
      }
    } else {
      if (genMiziMoves(board, turn).length === 0) {
        finishGame(3 - turn, null, '对方无路可走，被彻底堵死');
        return;
      }
      if (moveCount >= 66) {
        finishGame(0, null, '走子超 60 步未分胜负，自动判和');
        return;
      }
    }
    updateUI();
    draw();
    maybeAiMove();
  }
  function animLoop() {
    draw();
    if (anim && performance.now() - anim.start < anim.dur) requestAnimationFrame(animLoop);else {
      anim = null;
      draw();
    }
  }

  // ==================== 悔棋 & 取消悔棋 ====================
  function restoreSnap(idx) {
    cancelAi();
    historyIndex = idx;
    var s = history[idx];
    board = s.board.slice();
    turn = s.turn;
    lastMove = s.lastMove ? {
      from: s.lastMove.from,
      to: s.lastMove.to
    } : null;
    winLine = s.winLine ? s.winLine.slice() : null;
    gameOver = s.gameOver;
    moveCount = s.moveCount;
    selected = -1;
    anim = null;
    document.getElementById('resultOverlay').classList.toggle('show', gameOver);
    updateUI();
    draw();
  }
  document.getElementById('undoBtn').addEventListener('click', function () {
    if (historyIndex <= 0) return;
    var wasThinking = aiThinking;
    cancelAi();
    var steps = 1;
    if (playMode === 'ai' && !wasThinking && turn === 1 && historyIndex >= 2) steps = 2;
    restoreSnap(Math.max(0, historyIndex - steps));
    showToast('已悔棋');
  });
  document.getElementById('redoBtn').addEventListener('click', function () {
    if (historyIndex >= history.length - 1) return;
    cancelAi();
    var steps = 1;
    if (playMode === 'ai' && historyIndex + 2 < history.length && history[historyIndex + 1].turn === 2) steps = 2;
    restoreSnap(Math.min(history.length - 1, historyIndex + steps));
    showToast('已取消悔棋');
  });

  // ==================== 高清 Canvas 双棋盘绘制 ====================
  var canvas = document.getElementById('boardCanvas');
  var ctx = canvas.getContext('2d');
  var size = 400;
  function resizeCanvas() {
    var rect = getGameRect(canvas);
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    size = rect.width;
    canvas.width = Math.round(size * dpr);
    canvas.height = Math.round(size * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    draw();
  }
  window.addEventListener('resize', resizeCanvas);
  function pointXY(idx) {
    var r = Math.floor(idx / 3),
      c = idx % 3;
    if (gameType === 'ttt') {
      var cell = size / 3;
      return {
        x: c * cell + cell / 2,
        y: r * cell + cell / 2,
        cell: cell
      };
    }
    var pad = size * 0.16;
    var step = (size - pad * 2) / 2;
    return {
      x: pad + c * step,
      y: pad + r * step,
      step: step
    };
  }
  function hitIndex(x, y) {
    if (gameType === 'ttt') {
      var cell = size / 3;
      var c = Math.floor(x / cell),
        r = Math.floor(y / cell);
      if (r < 0 || r > 2 || c < 0 || c > 2) return -1;
      return r * 3 + c;
    }
    var best = -1,
      bestD = size * 0.16;
    for (var i = 0; i < 9; i++) {
      var pt = pointXY(i);
      var d = Math.hypot(x - pt.x, y - pt.y);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return best;
  }
  function drawStone(side, x, y, rad, isSel) {
    ctx.save();
    ctx.shadowColor = isSel ? 'rgba(245, 158, 11, 0.7)' : 'rgba(20, 12, 4, 0.42)';
    ctx.shadowBlur = isSel ? 16 : 8;
    ctx.shadowOffsetY = isSel ? 4 : 3;
    var g = ctx.createRadialGradient(x - rad * 0.32, y - rad * 0.32, rad * 0.1, x, y, rad);
    if (side === 1) {
      g.addColorStop(0, '#ff8e7e');
      g.addColorStop(0.55, '#d93832');
      g.addColorStop(1, '#8c1916');
    } else {
      g.addColorStop(0, '#7cb3ff');
      g.addColorStop(0.55, '#2563eb');
      g.addColorStop(1, '#14337a');
    }
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, Math.PI * 2);
    ctx.fillStyle = g;
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.lineWidth = isSel ? 3 : 1.5;
    ctx.strokeStyle = isSel ? '#fde047' : 'rgba(255, 255, 255, 0.4)';
    ctx.stroke();

    // 内圈高光
    ctx.beginPath();
    ctx.arc(x, y, rad * 0.72, 0, Math.PI * 2);
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.32)';
    ctx.stroke();
    ctx.restore();
  }
  function drawTTT() {
    var dark = document.body.classList.contains('dark-mode');
    ctx.fillStyle = dark ? '#22252e' : '#f9f7f2';
    ctx.fillRect(0, 0, size, size);
    var cell = size / 3;
    // 网格线
    ctx.strokeStyle = dark ? '#3a3f4d' : '#ded7c8';
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    for (var i = 1; i <= 2; i++) {
      ctx.beginPath();
      ctx.moveTo(cell * i, 14);
      ctx.lineTo(cell * i, size - 14);
      ctx.moveTo(14, cell * i);
      ctx.lineTo(size - 14, cell * i);
      ctx.stroke();
    }

    // 上一步柔和底色
    if (lastMove && lastMove.to >= 0) {
      var lr = Math.floor(lastMove.to / 3),
        lc = lastMove.to % 3;
      ctx.fillStyle = dark ? 'rgba(255,255,255,0.04)' : 'rgba(201,138,43,0.09)';
      ctx.fillRect(lc * cell + 6, lr * cell + 6, cell - 12, cell - 12);
    }

    // 绘制 O / X
    for (var k = 0; k < 9; k++) {
      var v = board[k];
      if (!v) continue;
      var pt = pointXY(k);
      var r = cell * 0.28;
      ctx.save();
      ctx.lineWidth = Math.max(7, cell * 0.085);
      ctx.lineCap = 'round';
      if (v === 1) {
        ctx.strokeStyle = dark ? '#f87171' : '#d93832';
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        ctx.strokeStyle = dark ? '#60a5fa' : '#2563eb';
        ctx.beginPath();
        ctx.moveTo(pt.x - r, pt.y - r);
        ctx.lineTo(pt.x + r, pt.y + r);
        ctx.moveTo(pt.x + r, pt.y - r);
        ctx.lineTo(pt.x - r, pt.y + r);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 胜线
    if (winLine) {
      var pA = pointXY(winLine[0]),
        pB = pointXY(winLine[2]);
      ctx.save();
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 8;
      ctx.lineCap = 'round';
      ctx.shadowColor = 'rgba(245, 158, 11, 0.55)';
      ctx.shadowBlur = 12;
      ctx.beginPath();
      ctx.moveTo(pA.x, pA.y);
      ctx.lineTo(pB.x, pB.y);
      ctx.stroke();
      ctx.restore();
    }
  }
  function drawMizi() {
    // 温润传统木纹棋盘
    var bg = ctx.createLinearGradient(0, 0, size, size);
    bg.addColorStop(0, '#edd09b');
    bg.addColorStop(0.5, '#e0ba78');
    bg.addColorStop(1, '#cfa25c');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = 'rgba(110, 65, 22, 0.05)';
    ctx.lineWidth = 1;
    for (var y = 4; y < size; y += 7) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(size, y);
      ctx.stroke();
    }
    var pad = size * 0.16;
    var span = size - pad * 2;
    var mid = size / 2;

    // 装饰外框
    ctx.strokeStyle = 'rgba(92, 56, 24, 0.45)';
    ctx.lineWidth = 1.6;
    ctx.strokeRect(pad - 14, pad - 14, span + 28, span + 28);

    // 米字主线条（口 + 十 + ×）
    ctx.strokeStyle = '#5a3515';
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.strokeRect(pad, pad, span, span);
    ctx.beginPath();
    ctx.moveTo(mid, pad);
    ctx.lineTo(mid, pad + span);
    ctx.moveTo(pad, mid);
    ctx.lineTo(pad + span, mid);
    ctx.moveTo(pad, pad);
    ctx.lineTo(pad + span, pad + span);
    ctx.moveTo(pad + span, pad);
    ctx.lineTo(pad, pad + span);
    ctx.stroke();

    // 9 个交叉点圆座
    for (var i = 0; i < 9; i++) {
      var pt = pointXY(i);
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, i === 4 ? 7 : 5.5, 0, Math.PI * 2);
      ctx.fillStyle = '#5a3515';
      ctx.fill();
    }

    // 走子阶段：高亮选中棋子的可走相邻空位
    if (selected >= 0 && !gameOver) {
      var adj = MIZI_ADJ[selected];
      for (var j = 0; j < adj.length; j++) {
        var to = adj[j];
        if (board[to] !== 0) continue;
        var tp = pointXY(to);
        ctx.save();
        ctx.beginPath();
        ctx.arc(tp.x, tp.y, size * 0.048, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(22, 163, 74, 0.8)';
        ctx.fill();
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = '#fff';
        ctx.stroke();
        ctx.restore();
      }
    }

    // 胜线
    if (winLine) {
      var p1 = pointXY(winLine[0]),
        p2 = pointXY(winLine[2]);
      ctx.save();
      ctx.strokeStyle = '#fef08a';
      ctx.lineWidth = 9;
      ctx.lineCap = 'round';
      ctx.shadowColor = 'rgba(245, 158, 11, 0.75)';
      ctx.shadowBlur = 14;
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.stroke();
      ctx.restore();
    }

    // 棋子
    var rad = size * 0.088;
    for (var k = 0; k < 9; k++) {
      if (!board[k]) continue;
      if (anim && anim.to === k) continue;
      var cp = pointXY(k);
      var isSel = selected === k;
      drawStone(board[k], cp.x, cp.y, isSel ? rad * 1.09 : rad, isSel);
    }
    if (anim) {
      var t = Math.min(1, (performance.now() - anim.start) / anim.dur);
      var ease = 1 - Math.pow(1 - t, 3);
      var ap1 = pointXY(anim.from),
        ap2 = pointXY(anim.to);
      drawStone(anim.side, ap1.x + (ap2.x - ap1.x) * ease, ap1.y + (ap2.y - ap1.y) * ease, rad * 1.06, false);
    }
  }
  function draw() {
    if (!size) return;
    if (gameType === 'ttt') drawTTT();else drawMizi();
  }

  // ==================== 棋盘点击交互 ====================
  canvas.addEventListener('click', function (e) {
    if (gameOver || aiThinking || isAiTurn()) return;
    var rect = getGameRect(canvas);
    var idx = hitIndex(getGamePoint(e, "clientX") - rect.left, getGamePoint(e, "clientY") - rect.top);
    if (idx < 0) return;
    if (gameType === 'ttt') {
      if (board[idx] !== 0) return;
      applyMove({
        from: -1,
        to: idx
      }, false);
      return;
    }

    // 传统米字棋
    if (countSide(board, turn) < 3) {
      if (board[idx] !== 0) {
        showToast('请点击空白交叉点落子');
        return;
      }
      applyMove({
        from: -1,
        to: idx
      }, false);
    } else {
      if (board[idx] === turn) {
        selected = selected === idx ? -1 : idx;
        draw();
      } else if (board[idx] === 0 && selected >= 0) {
        if (MIZI_ADJ[selected].indexOf(idx) !== -1) {
          applyMove({
            from: selected,
            to: idx
          }, true);
        } else {
          showToast('只能沿米字连线移动到相邻 1 格空位');
        }
      } else if (board[idx] === 0 && selected < 0) {
        showToast('请先点击选中自己的棋子再移动');
      }
    }
  });

  // ==================== 按钮与面板同步 ====================
  function updateUI() {
    document.getElementById('boardShell').classList.toggle('wood', gameType === 'mizi');
    var dot = document.getElementById('turnDot');
    dot.className = 'turn-dot' + (turn === 2 ? ' p2' : '');
    var p1Name = playMode === 'ai' ? '我方 (红)' : '红方';
    var p2Name = playMode === 'ai' ? '电脑 (蓝)' : '蓝方';
    document.getElementById('scoreLbl1').textContent = p1Name;
    document.getElementById('scoreLbl2').textContent = p2Name;
    if (gameOver) {
      document.getElementById('turnText').textContent = '本局已结束';
    } else if (aiThinking) {
      document.getElementById('turnText').textContent = '电脑思考中...';
    } else {
      document.getElementById('turnText').textContent = (turn === 1 ? p1Name : p2Name) + ' 回合';
    }
    var phaseEl = document.getElementById('phasePill');
    if (gameType === 'ttt') {
      phaseEl.textContent = '井字棋 · 第 ' + moveCount + ' 步';
    } else {
      var ph = getMiziPhase(board);
      var c1 = countSide(board, 1),
        c2 = countSide(board, 2);
      phaseEl.textContent = ph === 'place' ? '落子阶段（' + (c1 + c2) + '/6）' : '走子阶段 · 沿线移动';
    }
    var sc = scores[gameType];
    document.getElementById('scoreVal1').textContent = sc.p1;
    document.getElementById('scoreValDraw').textContent = sc.draw;
    document.getElementById('scoreVal2').textContent = sc.p2;
    document.getElementById('undoBtn').disabled = historyIndex <= 0;
    document.getElementById('redoBtn').disabled = historyIndex >= history.length - 1;
    document.getElementById('modeHint').textContent = playMode === 'ai' ? '人机模式' : '双人同屏';
    if (gameType === 'ttt') {
      document.getElementById('ruleTitle').textContent = '井字棋规则';
      document.getElementById('ruleText').innerHTML = '双方轮流在 <b>3×3</b> 方格中落子（红圈 O vs 蓝叉 X），率先在<b>横、竖或斜线</b>连成三子者获胜；9 格填满未分胜负则为平局。';
    } else {
      document.getElementById('ruleTitle').textContent = '传统米字棋规则';
      document.getElementById('ruleText').innerHTML = '① <b>落子阶段</b>：双方轮流在米字棋盘 9 个交叉点各放 <b>3 枚棋子</b>。<br>' + '② <b>走子阶段</b>：6 子落完后，轮流选中己方棋子沿<b>米字连线</b>向相邻空位移动 1 步。<br>' + '③ 率先将己方 3 子连成一线（横、竖、两条主斜线），或将对方彻底堵死者获胜！';
    }
  }

  // 切换玩法
  document.getElementById('gameSwitch').addEventListener('click', function (e) {
    var btn = e.target.closest('.switch-btn');
    if (!btn) return;
    var next = btn.getAttribute('data-game');
    if (next === gameType) return;
    gameType = next;
    document.querySelectorAll('#gameSwitch .switch-btn').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-game') === gameType);
    });
    startNewGame();
    showToast('已切换为：' + (gameType === 'ttt' ? '井字棋' : '传统米字棋'));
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
  bindSeg('playModeSeg', function (v) {
    playMode = v;
    document.getElementById('aiOpts').style.display = v === 'ai' ? 'block' : 'none';
    startNewGame();
  });
  bindSeg('diffSeg', function (v) {
    difficulty = parseInt(v, 10) || 2;
    var names = ['', '入门', '普通', '大师'];
    showToast('AI 难度：' + names[difficulty]);
  });
  bindSeg('firstSeg', function (v) {
    firstSide = parseInt(v, 10) || 1;
    startNewGame();
  });
  document.getElementById('restartBtn').addEventListener('click', startNewGame);
  document.getElementById('againBtn').addEventListener('click', startNewGame);
  document.getElementById('closeOverlayBtn').addEventListener('click', function () {
    document.getElementById('resultOverlay').classList.remove('show');
  });
  document.getElementById('resetScoreBtn').addEventListener('click', function () {
    scores[gameType] = {
      p1: 0,
      draw: 0,
      p2: 0
    };
    updateUI();
    showToast('战绩已清零');
  });
  resizeCanvas();
  startNewGame();
})();
env.installKeyboardBoundary()
}
