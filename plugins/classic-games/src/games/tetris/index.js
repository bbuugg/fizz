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

  // ==================== 双皮肤切换 & 投影开关 ====================
  var SKIN_KEY = 'onenav_tetris_skin';
  var GHOST_KEY = 'onenav_tetris_ghost';
  var skin = 'neon';
  var ghostOn = false; // 默认关闭下落投影
  try {
    if (localStorage.getItem(SKIN_KEY) === 'gb') skin = 'gb';
    if (localStorage.getItem(GHOST_KEY) === '1') ghostOn = true;
  } catch (e) {}
  var ghostBtn = document.getElementById('ghostBtn');
  function syncGhostBtn() {
    ghostBtn.textContent = ghostOn ? '👻 投影: 开' : '👻 投影: 关';
    ghostBtn.classList.toggle('on', ghostOn);
  }
  syncGhostBtn();
  ghostBtn.addEventListener('click', function () {
    ghostOn = !ghostOn;
    try {
      localStorage.setItem(GHOST_KEY, ghostOn ? '1' : '0');
    } catch (e) {}
    syncGhostBtn();
    ghostBtn.blur();
    renderAll();
  });
  function applySkin(s) {
    skin = s;
    document.body.classList.toggle('skin-gb', s === 'gb');
    document.querySelectorAll('#skinSwitch .skin-btn').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-skin') === s);
    });
    try {
      localStorage.setItem(SKIN_KEY, s);
    } catch (e) {}
    renderAll();
  }
  document.getElementById('skinSwitch').addEventListener('click', function (e) {
    var b = e.target.closest('.skin-btn');
    if (b) applySkin(b.getAttribute('data-skin'));
  });

  // ==================== 8-Bit 音效 + 经典俄罗斯方块 A-Type BGM ====================
  var soundOn = true,
    bgmOn = false,
    audioCtx = null,
    bgmTimer = null,
    bgmStep = 0;
  var soundBtn = document.getElementById('soundBtn');
  var bgmBtn = document.getElementById('bgmBtn');
  function ensureAudio() {
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    if (!audioCtx) audioCtx = new AC();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    return audioCtx;
  }
  soundBtn.addEventListener('click', function () {
    soundOn = !soundOn;
    soundBtn.textContent = soundOn ? '🔊 音效' : '🔇 静音';
    soundBtn.classList.toggle('on', soundOn);
  });

  // Korobeiniki (GameBoy 俄罗斯方块经典旋律片段，Hz & 拍数)
  var MELODY = [[659, 2], [494, 1], [523, 1], [587, 2], [523, 1], [494, 1], [440, 2], [440, 1], [523, 1], [659, 2], [587, 1], [523, 1], [494, 3], [523, 1], [587, 2], [659, 2], [523, 2], [440, 2], [440, 2], [0, 2], [587, 2], [698, 1], [880, 2], [784, 1], [698, 1], [659, 3], [523, 1], [659, 2], [587, 1], [523, 1], [494, 2], [494, 1], [523, 1], [587, 2], [659, 2], [523, 2], [440, 2], [440, 2], [0, 2]];
  function stopBgm() {
    if (bgmTimer) {
      clearTimeout(bgmTimer);
      bgmTimer = null;
    }
  }
  function playBgmTick() {
    if (!bgmOn || gameState !== 'playing') {
      stopBgm();
      return;
    }
    var ac = ensureAudio();
    if (!ac) return;
    var note = MELODY[bgmStep % MELODY.length];
    bgmStep++;
    var dur = note[1] * 0.145;
    if (note[0] > 0) {
      var now = ac.currentTime;
      var o = ac.createOscillator(),
        g = ac.createGain();
      o.type = 'square';
      o.frequency.setValueAtTime(note[0], now);
      g.gain.setValueAtTime(0.032, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + dur * 0.9);
      o.connect(g);
      g.connect(ac.destination);
      o.start(now);
      o.stop(now + dur);
    }
    bgmTimer = setTimeout(playBgmTick, dur * 1000);
  }
  bgmBtn.addEventListener('click', function () {
    bgmOn = !bgmOn;
    bgmBtn.textContent = bgmOn ? '🎵 BGM: 开' : '🎵 BGM: 关';
    bgmBtn.classList.toggle('on', bgmOn);
    if (bgmOn && gameState === 'playing') {
      ensureAudio();
      playBgmTick();
    } else stopBgm();
  });
  function sfx(type) {
    if (!soundOn) return;
    var ac = ensureAudio();
    if (!ac) return;
    var now = ac.currentTime;
    var o = ac.createOscillator(),
      g = ac.createGain();
    if (type === 'move') {
      o.type = 'square';
      o.frequency.setValueAtTime(220, now);
      g.gain.setValueAtTime(0.04, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.03);
      o.connect(g);
      g.connect(ac.destination);
      o.start(now);
      o.stop(now + 0.035);
    } else if (type === 'rotate') {
      o.type = 'square';
      o.frequency.setValueAtTime(420, now);
      o.frequency.exponentialRampToValueAtTime(640, now + 0.045);
      g.gain.setValueAtTime(0.055, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
      o.connect(g);
      g.connect(ac.destination);
      o.start(now);
      o.stop(now + 0.055);
    } else if (type === 'drop') {
      o.type = 'triangle';
      o.frequency.setValueAtTime(160, now);
      o.frequency.exponentialRampToValueAtTime(65, now + 0.07);
      g.gain.setValueAtTime(0.15, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
      o.connect(g);
      g.connect(ac.destination);
      o.start(now);
      o.stop(now + 0.08);
    } else if (type === 'hold') {
      o.type = 'sine';
      o.frequency.setValueAtTime(340, now);
      o.frequency.setValueAtTime(510, now + 0.04);
      g.gain.setValueAtTime(0.07, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
      o.connect(g);
      g.connect(ac.destination);
      o.start(now);
      o.stop(now + 0.095);
    } else if (type === 'clear' || type === 'tetris') {
      var arr = type === 'tetris' ? [523, 659, 784, 1046, 1318] : [440, 587, 784];
      arr.forEach(function (f, idx) {
        var o2 = ac.createOscillator(),
          g2 = ac.createGain();
        o2.type = 'square';
        o2.frequency.setValueAtTime(f, now + idx * 0.055);
        g2.gain.setValueAtTime(0.07, now + idx * 0.055);
        g2.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.055 + 0.12);
        o2.connect(g2);
        g2.connect(ac.destination);
        o2.start(now + idx * 0.055);
        o2.stop(now + idx * 0.055 + 0.13);
      });
    } else if (type === 'over') {
      [440, 392, 349, 261].forEach(function (f, idx) {
        var o3 = ac.createOscillator(),
          g3 = ac.createGain();
        o3.type = 'sawtooth';
        o3.frequency.setValueAtTime(f, now + idx * 0.12);
        g3.gain.setValueAtTime(0.07, now + idx * 0.12);
        g3.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.12 + 0.18);
        o3.connect(g3);
        g3.connect(ac.destination);
        o3.start(now + idx * 0.12);
        o3.stop(now + idx * 0.12 + 0.19);
      });
    }
  }

  // ==================== 俄罗斯方块核心引擎 (7-Bag + SRS 踢墙 + Hold + Combo) ====================
  var COLS = 10,
    ROWS = 20,
    CELL = 30;
  var SHAPES = {
    I: [[0, 0, 0, 0], [1, 1, 1, 1], [0, 0, 0, 0], [0, 0, 0, 0]],
    O: [[1, 1], [1, 1]],
    T: [[0, 1, 0], [1, 1, 1], [0, 0, 0]],
    S: [[0, 1, 1], [1, 1, 0], [0, 0, 0]],
    Z: [[1, 1, 0], [0, 1, 1], [0, 0, 0]],
    J: [[1, 0, 0], [1, 1, 1], [0, 0, 0]],
    L: [[0, 0, 1], [1, 1, 1], [0, 0, 0]]
  };
  var NEON_COLORS = {
    I: '#22d3ee',
    O: '#facc15',
    T: '#a855f7',
    S: '#4ade80',
    Z: '#f43f5e',
    J: '#3b82f6',
    L: '#fb923c'
  };
  // GameBoy 经典四阶灰绿纹理样式区分 7 种方块
  var GB_STYLES = {
    I: {
      fill: '#306230',
      inner: '#8bac0f',
      border: '#0f380f'
    },
    O: {
      fill: '#0f380f',
      inner: '#8bac0f',
      border: '#0f380f'
    },
    T: {
      fill: '#306230',
      inner: '#9bbc0f',
      border: '#0f380f'
    },
    S: {
      fill: '#0f380f',
      inner: '#306230',
      border: '#0f380f'
    },
    Z: {
      fill: '#306230',
      inner: '#0f380f',
      border: '#0f380f'
    },
    J: {
      fill: '#0f380f',
      inner: '#9bbc0f',
      border: '#0f380f'
    },
    L: {
      fill: '#306230',
      inner: '#306230',
      border: '#0f380f'
    }
  };
  var HI_KEY = 'onenav_tetris_hi';
  var hiScore = 0;
  try {
    hiScore = parseInt(localStorage.getItem(HI_KEY) || '0', 10) || 0;
  } catch (e) {}
  var gameState = 'title'; // title | playing | paused | gameover
  var board = [];
  var bag = [],
    nextQueue = [];
  var cur = null,
    holdType = null,
    holdUsed = false;
  var score = 0,
    lines = 0,
    level = 1,
    combo = -1,
    b2b = false;
  var dropAcc = 0,
    lockAcc = 0,
    lastTs = 0;
  var popups = [],
    sparks = [];
  function emptyBoard() {
    var b = [];
    for (var r = 0; r < ROWS; r++) b.push(new Array(COLS).fill(null));
    return b;
  }
  function refillBag() {
    var list = ['I', 'O', 'T', 'S', 'Z', 'J', 'L'];
    for (var i = list.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = list[i];
      list[i] = list[j];
      list[j] = t;
    }
    bag = bag.concat(list);
  }
  function pullPieceType() {
    while (bag.length < 7) refillBag();
    while (nextQueue.length < 4) nextQueue.push(bag.shift());
    var t = nextQueue.shift();
    nextQueue.push(bag.shift());
    return t;
  }
  function cloneMat(m) {
    return m.map(function (r) {
      return r.slice();
    });
  }
  function rotMat(m, dir) {
    var n = m.length,
      out = [];
    for (var r = 0; r < n; r++) {
      var row = [];
      for (var c = 0; c < n; c++) row.push(dir === 1 ? m[n - 1 - c][r] : m[c][n - 1 - r]);
      out.push(row);
    }
    return out;
  }
  function collides(mat, px, py) {
    for (var r = 0; r < mat.length; r++) {
      for (var c = 0; c < mat[r].length; c++) {
        if (!mat[r][c]) continue;
        var x = px + c,
          y = py + r;
        if (x < 0 || x >= COLS || y >= ROWS) return true;
        if (y >= 0 && board[y][x]) return true;
      }
    }
    return false;
  }
  function spawnPiece(type) {
    var t = type || pullPieceType();
    var mat = cloneMat(SHAPES[t]);
    var px = Math.floor((COLS - mat[0].length) / 2);
    var py = t === 'I' ? -1 : 0;
    cur = {
      type: t,
      mat: mat,
      x: px,
      y: py,
      lastRot: false
    };
    lockAcc = 0;
    if (collides(cur.mat, cur.x, cur.y)) {
      gameState = 'gameover';
      stopBgm();
      sfx('over');
      document.getElementById('ovTitle').textContent = 'GAME OVER';
      document.getElementById('ovSub').innerHTML = '最终得分：<b>' + score + '</b><br>最高纪录：<b>' + hiScore + '</b> · 消行：<b>' + lines + '</b>';
      document.getElementById('startBtn').textContent = '↻ 再来一局';
      document.getElementById('ovMask').classList.remove('hidden');
    }
  }
  function ghostY() {
    if (!cur) return 0;
    var gy = cur.y;
    while (!collides(cur.mat, cur.x, gy + 1)) gy++;
    return gy;
  }
  function movePiece(dx, dy) {
    if (!cur || gameState !== 'playing') return false;
    if (!collides(cur.mat, cur.x + dx, cur.y + dy)) {
      cur.x += dx;
      cur.y += dy;
      if (dx !== 0) {
        sfx('move');
        cur.lastRot = false;
      }
      if (dy > 0) {
        dropAcc = 0;
        lockAcc = 0;
      }
      return true;
    }
    return false;
  }
  function rotatePiece(dir) {
    if (!cur || gameState !== 'playing' || cur.type === 'O') return;
    var next = rotMat(cur.mat, dir);
    // SRS 踢墙位移表
    var kicks = cur.type === 'I' ? [[0, 0], [-2, 0], [1, 0], [-1, 0], [2, 0], [0, -1], [0, -2]] : [[0, 0], [-1, 0], [1, 0], [0, -1], [-1, -1], [1, -1], [0, 1]];
    for (var i = 0; i < kicks.length; i++) {
      var kx = cur.x + kicks[i][0],
        ky = cur.y + kicks[i][1];
      if (!collides(next, kx, ky)) {
        cur.mat = next;
        cur.x = kx;
        cur.y = ky;
        cur.lastRot = true;
        lockAcc = 0;
        sfx('rotate');
        return;
      }
    }
  }
  function holdPiece() {
    if (!cur || gameState !== 'playing' || holdUsed) return;
    holdUsed = true;
    var curT = cur.type;
    if (holdType) {
      var prev = holdType;
      holdType = curT;
      spawnPiece(prev);
    } else {
      holdType = curT;
      spawnPiece();
    }
    sfx('hold');
    renderAll();
  }
  function hardDrop() {
    if (!cur || gameState !== 'playing') return;
    var gy = ghostY();
    score += (gy - cur.y) * 2;
    cur.y = gy;
    sfx('drop');
    lockPiece();
  }
  function lockPiece() {
    // T-Spin 判定
    var isTSpin = false;
    if (cur.type === 'T' && cur.lastRot) {
      var corners = 0;
      [[0, 0], [2, 0], [0, 2], [2, 2]].forEach(function (pt) {
        var cx = cur.x + pt[0],
          cy = cur.y + pt[1];
        if (cx < 0 || cx >= COLS || cy >= ROWS || cy >= 0 && board[cy][cx]) corners++;
      });
      if (corners >= 3) isTSpin = true;
    }
    for (var r = 0; r < cur.mat.length; r++) {
      for (var c = 0; c < cur.mat[r].length; c++) {
        if (cur.mat[r][c] && cur.y + r >= 0) {
          board[cur.y + r][cur.x + c] = cur.type;
        }
      }
    }

    // 消行检测
    var clearedRows = [];
    for (var y = ROWS - 1; y >= 0; y--) {
      if (board[y].every(function (v) {
        return v !== null;
      })) clearedRows.push(y);
    }
    if (clearedRows.length) {
      clearedRows.forEach(function (rowY) {
        if (skin === 'neon') {
          for (var x = 0; x < COLS; x++) {
            sparks.push({
              x: x * CELL + CELL / 2,
              y: rowY * CELL + CELL / 2,
              vx: (Math.random() - 0.5) * 5,
              vy: (Math.random() - 0.5) * 4 - 1,
              col: NEON_COLORS[board[rowY][x]] || '#fff',
              life: 24
            });
          }
        }
        board.splice(rowY, 1);
        board.unshift(new Array(COLS).fill(null));
      });
      var n = clearedRows.length;
      lines += n;
      combo++;
      var base = [0, 100, 300, 500, 800][n];
      if (isTSpin) base += 400;
      var special = n === 4 || isTSpin;
      if (special && b2b) base = Math.round(base * 1.5);
      b2b = special;
      var gain = (base + combo * 50) * level;
      score += gain;
      level = 1 + Math.floor(lines / 10);
      var label = isTSpin ? 'T-SPIN!' : ['', 'SINGLE', 'DOUBLE', 'TRIPLE', 'TETRIS!'][n];
      if (combo >= 1) label += ' ' + combo + ' COMBO';
      popups.push({
        txt: label + ' +' + gain,
        y: clearedRows[0] * CELL,
        life: 52
      });
      sfx(n === 4 || isTSpin ? 'tetris' : 'clear');
    } else {
      combo = -1;
    }
    if (score > hiScore) {
      hiScore = score;
      try {
        localStorage.setItem(HI_KEY, String(hiScore));
      } catch (e) {}
    }
    holdUsed = false;
    spawnPiece();
    syncHud();
  }
  function startNewGame() {
    ensureAudio();
    board = emptyBoard();
    bag = [];
    nextQueue = [];
    holdType = null;
    holdUsed = false;
    score = 0;
    lines = 0;
    level = 1;
    combo = -1;
    b2b = false;
    dropAcc = 0;
    lockAcc = 0;
    popups = [];
    sparks = [];
    gameState = 'playing';
    document.getElementById('ovMask').classList.add('hidden');
    spawnPiece();
    syncHud();
    renderAll();
    if (bgmOn) {
      bgmStep = 0;
      playBgmTick();
    }
  }
  function togglePause() {
    if (gameState === 'playing') {
      gameState = 'paused';
      stopBgm();
      document.getElementById('ovTitle').textContent = '已暂停';
      document.getElementById('ovSub').textContent = '按 P 或点击继续游戏';
      document.getElementById('startBtn').textContent = '▶ 继续游戏';
      document.getElementById('ovMask').classList.remove('hidden');
    } else if (gameState === 'paused') {
      gameState = 'playing';
      lastTs = performance.now();
      document.getElementById('ovMask').classList.add('hidden');
      if (bgmOn) playBgmTick();
    }
  }
  document.getElementById('startBtn').addEventListener('click', function () {
    if (gameState === 'paused') togglePause();else startNewGame();
  });

  // ==================== 键鼠与手机触控 ====================
  document.addEventListener('keydown', function (e) {
    if (e.code === 'KeyP') {
      togglePause();
      return;
    }
    if (gameState !== 'playing') {
      if (e.code === 'Space' && (gameState === 'title' || gameState === 'gameover')) {
        e.preventDefault();
        startNewGame();
      }
      return;
    }
    if (e.code === 'ArrowLeft' || e.code === 'KeyA') {
      e.preventDefault();
      movePiece(-1, 0);
    } else if (e.code === 'ArrowRight' || e.code === 'KeyD') {
      e.preventDefault();
      movePiece(1, 0);
    } else if (e.code === 'ArrowDown' || e.code === 'KeyS') {
      e.preventDefault();
      if (movePiece(0, 1)) score += 1;
      syncHud();
    } else if (e.code === 'ArrowUp' || e.code === 'KeyX' || e.code === 'KeyW') {
      e.preventDefault();
      rotatePiece(1);
    } else if (e.code === 'KeyZ') {
      e.preventDefault();
      rotatePiece(-1);
    } else if (e.code === 'Space') {
      e.preventDefault();
      hardDrop();
    } else if (e.code === 'KeyC' || e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
      e.preventDefault();
      holdPiece();
    }
  });
  function bindTouchRepeat(id, fn) {
    var el = document.getElementById(id),
      iv = null;
    el.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      el.classList.add('pressed');
      fn();
      iv = setInterval(fn, 95);
    });
    function up() {
      el.classList.remove('pressed');
      if (iv) {
        clearInterval(iv);
        iv = null;
      }
    }
    el.addEventListener('pointerup', up);
    el.addEventListener('pointerleave', up);
    el.addEventListener('pointercancel', up);
  }
  bindTouchRepeat('tLeft', function () {
    movePiece(-1, 0);
  });
  bindTouchRepeat('tRight', function () {
    movePiece(1, 0);
  });
  bindTouchRepeat('tDown', function () {
    if (movePiece(0, 1)) {
      score += 1;
      syncHud();
    }
  });
  document.getElementById('tRot').addEventListener('pointerdown', function (e) {
    e.preventDefault();
    rotatePiece(1);
  });
  document.getElementById('tDrop').addEventListener('pointerdown', function (e) {
    e.preventDefault();
    hardDrop();
  });
  document.getElementById('tHold').addEventListener('pointerdown', function (e) {
    e.preventDefault();
    holdPiece();
  });

  // ==================== 渲染（双皮肤） ====================
  var boardCanvas = document.getElementById('boardCanvas');
  var bCtx = boardCanvas.getContext('2d');
  var holdCanvas = document.getElementById('holdCanvas');
  var hCtx = holdCanvas.getContext('2d');
  var nextCanvas = document.getElementById('nextCanvas');
  var nCtx = nextCanvas.getContext('2d');
  function drawBlock(ctx, x, y, sz, type, isGhost) {
    if (skin === 'gb') {
      if (isGhost) {
        ctx.strokeStyle = '#306230';
        ctx.lineWidth = 2;
        ctx.strokeRect(x + 2, y + 2, sz - 4, sz - 4);
        return;
      }
      var st = GB_STYLES[type];
      ctx.fillStyle = st.border;
      ctx.fillRect(x + 1, y + 1, sz - 2, sz - 2);
      ctx.fillStyle = st.fill;
      ctx.fillRect(x + 3, y + 3, sz - 6, sz - 6);
      ctx.fillStyle = st.inner;
      ctx.fillRect(x + 7, y + 7, sz - 14, sz - 14);
      return;
    }
    var col = NEON_COLORS[type] || '#38bdf8';
    if (isGhost) {
      ctx.save();
      ctx.strokeStyle = col;
      ctx.globalAlpha = 0.42;
      ctx.lineWidth = 2;
      ctx.strokeRect(x + 2, y + 2, sz - 4, sz - 4);
      ctx.fillStyle = col;
      ctx.globalAlpha = 0.12;
      ctx.fillRect(x + 3, y + 3, sz - 6, sz - 6);
      ctx.restore();
      return;
    }
    ctx.save();
    ctx.fillStyle = col;
    ctx.fillRect(x + 1, y + 1, sz - 2, sz - 2);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.32)';
    ctx.fillRect(x + 2, y + 2, sz - 4, 4);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.25)';
    ctx.fillRect(x + 2, y + sz - 5, sz - 4, 3);
    ctx.restore();
  }
  function drawMiniPiece(ctx, type, cx, cy, sz) {
    if (!type) return;
    var mat = SHAPES[type];
    var rows = mat.length,
      cols = mat[0].length;
    var ox = cx - cols * sz / 2,
      oy = cy - rows * sz / 2;
    for (var r = 0; r < rows; r++) {
      for (var c = 0; c < cols; c++) {
        if (mat[r][c]) drawBlock(ctx, ox + c * sz, oy + r * sz, sz, type, false);
      }
    }
  }
  function renderAll() {
    // 主棋盘底色与网格
    bCtx.fillStyle = skin === 'gb' ? '#9bbc0f' : '#070a14';
    bCtx.fillRect(0, 0, COLS * CELL, ROWS * CELL);
    bCtx.strokeStyle = skin === 'gb' ? 'rgba(48, 98, 48, 0.16)' : 'rgba(148, 163, 184, 0.08)';
    bCtx.lineWidth = 1;
    for (var x = 1; x < COLS; x++) {
      bCtx.beginPath();
      bCtx.moveTo(x * CELL, 0);
      bCtx.lineTo(x * CELL, ROWS * CELL);
      bCtx.stroke();
    }
    for (var y = 1; y < ROWS; y++) {
      bCtx.beginPath();
      bCtx.moveTo(0, y * CELL);
      bCtx.lineTo(COLS * CELL, y * CELL);
      bCtx.stroke();
    }

    // 已落定方块
    for (var r = 0; r < ROWS; r++) {
      for (var c = 0; c < COLS; c++) {
        if (board[r][c]) drawBlock(bCtx, c * CELL, r * CELL, CELL, board[r][c], false);
      }
    }

    // 幽灵落点（按设置开关） + 当前方块
    if (cur && gameState === 'playing') {
      if (ghostOn) {
        var gy = ghostY();
        for (var gr = 0; gr < cur.mat.length; gr++) {
          for (var gc = 0; gc < cur.mat[gr].length; gc++) {
            if (cur.mat[gr][gc] && gy + gr >= 0) {
              drawBlock(bCtx, (cur.x + gc) * CELL, (gy + gr) * CELL, CELL, cur.type, true);
            }
          }
        }
      }
      for (var cr = 0; cr < cur.mat.length; cr++) {
        for (var cc = 0; cc < cur.mat[cr].length; cc++) {
          if (cur.mat[cr][cc] && cur.y + cr >= 0) {
            drawBlock(bCtx, (cur.x + cc) * CELL, (cur.y + cr) * CELL, CELL, cur.type, false);
          }
        }
      }
    }

    // 霓虹粒子与飘字连击
    for (var si = sparks.length - 1; si >= 0; si--) {
      var sp = sparks[si];
      bCtx.fillStyle = sp.col;
      bCtx.fillRect(sp.x, sp.y, 4, 4);
    }
    bCtx.font = '900 15px Consolas, "Microsoft YaHei", sans-serif';
    bCtx.textAlign = 'center';
    popups.forEach(function (pp) {
      bCtx.fillStyle = skin === 'gb' ? '#0f380f' : '#fde047';
      bCtx.fillText(pp.txt, COLS * CELL / 2, pp.y);
    });

    // Hold 暂存区
    hCtx.fillStyle = skin === 'gb' ? '#8bac0f' : '#111626';
    hCtx.fillRect(0, 0, holdCanvas.width, holdCanvas.height);
    if (holdType) drawMiniPiece(hCtx, holdType, holdCanvas.width / 2, holdCanvas.height / 2 + 2, 16);

    // Next 未来 3 块
    nCtx.fillStyle = skin === 'gb' ? '#8bac0f' : '#111626';
    nCtx.fillRect(0, 0, nextCanvas.width, nextCanvas.height);
    for (var i = 0; i < 3; i++) {
      if (nextQueue[i]) drawMiniPiece(nCtx, nextQueue[i], nextCanvas.width / 2, 34 + i * 62, 16);
    }
  }
  function syncHud() {
    document.getElementById('scoreVal').textContent = score;
    document.getElementById('hiVal').textContent = hiScore;
    document.getElementById('lvVal').textContent = level;
    document.getElementById('linesVal').textContent = lines;
    document.getElementById('comboVal').textContent = Math.max(0, combo);
  }
  function loop(ts) {
    var dt = Math.min(100, ts - (lastTs || ts));
    lastTs = ts;
    if (gameState === 'playing' && cur) {
      var interval = Math.max(75, 780 - (level - 1) * 58);
      dropAcc += dt;
      if (dropAcc >= interval) {
        dropAcc = 0;
        if (!movePiece(0, 1)) {
          // 触底进入锁块缓冲
        }
      }
      if (collides(cur.mat, cur.x, cur.y + 1)) {
        lockAcc += dt;
        if (lockAcc >= 420) lockPiece();
      } else {
        lockAcc = 0;
      }
    }
    for (var i = sparks.length - 1; i >= 0; i--) {
      sparks[i].x += sparks[i].vx;
      sparks[i].y += sparks[i].vy;
      sparks[i].vy += 0.15;
      sparks[i].life--;
      if (sparks[i].life <= 0) sparks.splice(i, 1);
    }
    for (var j = popups.length - 1; j >= 0; j--) {
      popups[j].y -= 0.7;
      popups[j].life--;
      if (popups[j].life <= 0) popups.splice(j, 1);
    }
    renderAll();
    requestAnimationFrame(loop);
  }
  board = emptyBoard();
  syncHud();
  applySkin(skin);
  requestAnimationFrame(loop);
})();
env.installKeyboardBoundary()
}
