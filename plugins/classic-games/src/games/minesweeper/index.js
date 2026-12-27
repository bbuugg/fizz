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
  var SUN = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>';
  var MOON = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';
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

  // ==================== 复古音效 ====================
  var soundOn = true,
    audioCtx = null;
  var soundBtn = document.getElementById('soundBtn');
  soundBtn.addEventListener('click', function () {
    soundOn = !soundOn;
    soundBtn.textContent = soundOn ? '🔊 音效' : '🔇 静音';
  });
  function sfx(type) {
    if (!soundOn) return;
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!audioCtx) audioCtx = new AC();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      var now = audioCtx.currentTime;
      if (type === 'click' || type === 'flag') {
        var o = audioCtx.createOscillator(),
          g = audioCtx.createGain();
        o.type = 'triangle';
        o.frequency.setValueAtTime(type === 'flag' ? 620 : 340, now);
        g.gain.setValueAtTime(0.08, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.045);
        o.connect(g);
        g.connect(audioCtx.destination);
        o.start(now);
        o.stop(now + 0.05);
      } else if (type === 'boom') {
        var len = Math.floor(audioCtx.sampleRate * 0.35);
        var buf = audioCtx.createBuffer(1, len, audioCtx.sampleRate);
        var ch = buf.getChannelData(0);
        for (var i = 0; i < len; i++) ch[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 1.4);
        var src = audioCtx.createBufferSource();
        src.buffer = buf;
        var flt = audioCtx.createBiquadFilter();
        flt.type = 'lowpass';
        flt.frequency.setValueAtTime(460, now);
        var g2 = audioCtx.createGain();
        g2.gain.setValueAtTime(0.24, now);
        g2.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
        src.connect(flt);
        flt.connect(g2);
        g2.connect(audioCtx.destination);
        src.start(now);
      } else if (type === 'win') {
        [523, 659, 784, 1046].forEach(function (f, idx) {
          var o2 = audioCtx.createOscillator(),
            g3 = audioCtx.createGain();
          o2.type = 'square';
          o2.frequency.setValueAtTime(f, now + idx * 0.08);
          g3.gain.setValueAtTime(0.07, now + idx * 0.08);
          g3.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.08 + 0.16);
          o2.connect(g3);
          g3.connect(audioCtx.destination);
          o2.start(now + idx * 0.08);
          o2.stop(now + idx * 0.08 + 0.17);
        });
      }
    } catch (e) {}
  }

  // ==================== 经典像素图标 (SVG 1:1 还原) ====================
  var FACE_SVG = {
    normal: '<svg width="20" height="20" viewBox="0 0 20 20"><circle cx="10" cy="10" r="8.5" fill="#ffeb00" stroke="#000" stroke-width="1.3"/><rect x="6" y="6.5" width="2.2" height="2.2" fill="#000"/><rect x="11.8" y="6.5" width="2.2" height="2.2" fill="#000"/><path d="M6 12.2c1 2.2 7 2.2 8 0" fill="none" stroke="#000" stroke-width="1.4" stroke-linecap="square"/></svg>',
    oh: '<svg width="20" height="20" viewBox="0 0 20 20"><circle cx="10" cy="10" r="8.5" fill="#ffeb00" stroke="#000" stroke-width="1.3"/><circle cx="7.2" cy="7.5" r="1.4" fill="#000"/><circle cx="12.8" cy="7.5" r="1.4" fill="#000"/><circle cx="10" cy="13.2" r="2.1" fill="none" stroke="#000" stroke-width="1.4"/></svg>',
    win: '<svg width="20" height="20" viewBox="0 0 20 20"><circle cx="10" cy="10" r="8.5" fill="#ffeb00" stroke="#000" stroke-width="1.3"/><path d="M4.5 7.5h11v2.5c0 1.4-1.2 2-2.4 2s-2.2-.8-2.4-2h-1.4c-.2 1.2-1.2 2-2.4 2S4.5 11.4 4.5 10V7.5z" fill="#000"/><path d="M6.8 13.5c1 1.6 5.4 1.6 6.4 0" fill="none" stroke="#000" stroke-width="1.4" stroke-linecap="round"/></svg>',
    dead: '<svg width="20" height="20" viewBox="0 0 20 20"><circle cx="10" cy="10" r="8.5" fill="#ffeb00" stroke="#000" stroke-width="1.3"/><path d="M5.6 6.2l2.6 2.6m0-2.6L5.6 8.8m6.2-2.6l2.6 2.6m0-2.6l-2.6 2.6" stroke="#000" stroke-width="1.4"/><path d="M6.5 14.2c1.2-1.8 5.8-1.8 7 0" fill="none" stroke="#000" stroke-width="1.4" stroke-linecap="round"/></svg>'
  };
  var FLAG_SVG = '<svg width="16" height="16" viewBox="0 0 16 16"><path d="M8 2v9" stroke="#000" stroke-width="1.6"/><path d="M8 2L3 4.8 8 7.5z" fill="#ff0000"/><rect x="5" y="11" width="6" height="1.6" fill="#000"/><rect x="3.5" y="12.6" width="9" height="1.8" fill="#000"/></svg>';
  var MINE_SVG = '<svg width="16" height="16" viewBox="0 0 16 16"><path d="M8 1.5v13M1.5 8h13M3.4 3.4l9.2 9.2M12.6 3.4l-9.2 9.2" stroke="#000" stroke-width="1.5"/><circle cx="8" cy="8" r="4.3" fill="#000"/><rect x="6" y="6" width="2" height="2" fill="#fff"/></svg>';
  var WRONG_FLAG_SVG = '<svg width="16" height="16" viewBox="0 0 16 16"><path d="M8 1.5v13M1.5 8h13M3.4 3.4l9.2 9.2M12.6 3.4l-9.2 9.2" stroke="#000" stroke-width="1.3"/><circle cx="8" cy="8" r="4" fill="#000"/><path d="M2.5 2.5l11 11M13.5 2.5l-11 11" stroke="#ff0000" stroke-width="2"/></svg>';

  // ==================== 游戏状态与难度 ====================
  var PRESETS = {
    beginner: {
      rows: 9,
      cols: 9,
      mines: 10
    },
    intermediate: {
      rows: 16,
      cols: 16,
      mines: 40
    },
    expert: {
      rows: 16,
      cols: 30,
      mines: 99
    }
  };
  var REC_KEY = 'onenav_ms95_records';
  var records = {
    beginner: 999,
    intermediate: 999,
    expert: 999
  };
  try {
    var saved = JSON.parse(localStorage.getItem(REC_KEY) || '{}');
    if (saved.beginner) records.beginner = saved.beginner;
    if (saved.intermediate) records.intermediate = saved.intermediate;
    if (saved.expert) records.expert = saved.expert;
  } catch (e) {}
  var diffKey = 'beginner';
  var rows = 9,
    cols = 9,
    totalMines = 10;
  var allowQuestion = false;
  var touchFlagMode = false;
  var grid = []; // { mine, open, flag, qmark, num, exploded, wrongFlag, el }
  var firstClick = true,
    gameOver = false,
    flagsPlaced = 0,
    openedCount = 0;
  var elapsed = 0,
    timerId = null;

  // 鼠标双开状态追踪
  var mouseLeft = false,
    mouseRight = false,
    mouseMid = false;
  var chordOrigin = null; // { r, c }
  var depressedEls = [];

  // ==================== 初代扫雷作弊码：xyzzy + Shift / Enter ====================
  var xyzzyPixel = document.getElementById('xyzzyPixel');
  var cheatActive = false;
  var keySeq = '';
  var armedXyzzy = false;
  document.addEventListener('keydown', function (e) {
    if (e.key === 'F2') {
      e.preventDefault();
      newGame();
      return;
    }
    if (e.target && e.target.tagName === 'INPUT') return;
    if (e.key === 'Shift' || e.key === 'Enter') {
      if (armedXyzzy) {
        armedXyzzy = false;
        keySeq = '';
        cheatActive = !cheatActive;
        xyzzyPixel.style.display = cheatActive ? 'block' : 'none';
        if (!cheatActive) xyzzyPixel.style.background = 'transparent';
      }
      return;
    }
    if (e.key && e.key.length === 1) {
      keySeq = (keySeq + e.key.toLowerCase()).slice(-5);
      armedXyzzy = keySeq === 'xyzzy';
    }
  });
  function updateCheatPixel(r, c) {
    if (!cheatActive) return;
    if (r < 0 || r >= rows || c < 0 || c >= cols) {
      xyzzyPixel.style.display = 'none';
      return;
    }
    var cell = grid[r][c];
    xyzzyPixel.style.display = 'block';
    // 原版 Win95/XP 逻辑：悬停到安全格显示白点，悬停到雷格显示黑点
    xyzzyPixel.style.background = cell.mine ? '#000000' : '#ffffff';
  }

  // ==================== 棋盘生成与核心逻辑 ====================
  var boardEl = document.getElementById('board');
  var msWindow = document.getElementById('msWindow');
  var resultBar = document.getElementById('resultBar');
  var resultText = document.getElementById('resultText');
  var faceBtn = document.getElementById('faceBtn');
  var mineLed = document.getElementById('mineLed');
  var timeLed = document.getElementById('timeLed');
  function showResultBar(type, msg) {
    resultBar.className = 'ms-result-bar show ' + type;
    resultText.textContent = msg;
  }
  function hideResultBar() {
    resultBar.className = 'ms-result-bar';
  }
  function setFace(mode) {
    faceBtn.innerHTML = FACE_SVG[mode] || FACE_SVG.normal;
  }
  function fmtLed(n) {
    if (n < 0) return '-' + String(Math.min(99, Math.abs(n))).padStart(2, '0');
    return String(Math.min(999, n)).padStart(3, '0');
  }
  function updateLeds() {
    mineLed.textContent = fmtLed(totalMines - flagsPlaced);
    timeLed.textContent = fmtLed(elapsed);
  }
  function stopTimer() {
    if (timerId) {
      clearInterval(timerId);
      timerId = null;
    }
  }
  function startTimer() {
    if (timerId) return;
    timerId = setInterval(function () {
      if (elapsed < 999) {
        elapsed++;
        updateLeds();
      }
    }, 1000);
  }
  function neighbors(r, c) {
    var list = [];
    for (var dr = -1; dr <= 1; dr++) {
      for (var dc = -1; dc <= 1; dc++) {
        if (!dr && !dc) continue;
        var nr = r + dr,
          nc = c + dc;
        if (nr >= 0 && nr < rows && nc >= 0 && nc < cols) list.push(grid[nr][nc]);
      }
    }
    return list;
  }
  function computeNumbers() {
    for (var r = 0; r < rows; r++) {
      for (var c = 0; c < cols; c++) {
        if (grid[r][c].mine) {
          grid[r][c].num = -1;
          continue;
        }
        var n = 0;
        neighbors(r, c).forEach(function (nb) {
          if (nb.mine) n++;
        });
        grid[r][c].num = n;
      }
    }
  }
  function placeMinesRandomly() {
    var total = rows * cols;
    var idxs = [];
    for (var i = 0; i < total; i++) idxs.push(i);
    for (var j = total - 1; j > 0; j--) {
      var k = Math.floor(Math.random() * (j + 1));
      var tmp = idxs[j];
      idxs[j] = idxs[k];
      idxs[k] = tmp;
    }
    for (var m = 0; m < totalMines; m++) {
      var idx = idxs[m];
      grid[Math.floor(idx / cols)][idx % cols].mine = true;
    }
    computeNumbers();
  }

  // 原版 Win95 首次点击保命逻辑：如果第一下点到雷，将该雷悄悄移至第一个空位，保证首击必不爆雷
  function ensureFirstClickSafe(r, c) {
    if (!grid[r][c].mine) return;
    grid[r][c].mine = false;
    for (var rr = 0; rr < rows; rr++) {
      for (var cc = 0; cc < cols; cc++) {
        if ((rr !== r || cc !== c) && !grid[rr][cc].mine) {
          grid[rr][cc].mine = true;
          computeNumbers();
          return;
        }
      }
    }
  }
  function renderCell(cell) {
    var el = cell.el;
    el.className = 'cell';
    el.innerHTML = '';
    if (cell.open) {
      el.classList.add('open');
      if (cell.exploded) {
        el.classList.add('exploded');
        el.innerHTML = MINE_SVG;
      } else if (cell.mine) {
        el.innerHTML = MINE_SVG;
      } else if (cell.num > 0) {
        el.classList.add('n' + cell.num);
        el.textContent = cell.num;
      }
    } else if (cell.wrongFlag) {
      el.classList.add('open');
      el.innerHTML = WRONG_FLAG_SVG;
    } else if (cell.flag) {
      el.innerHTML = FLAG_SVG;
    } else if (cell.qmark) {
      el.classList.add('qmark');
      el.textContent = '?';
    }
  }
  function clearDepressed() {
    depressedEls.forEach(function (el) {
      el.classList.remove('pressed');
    });
    depressedEls = [];
  }
  function depressArea(r, c, includeNeighbors) {
    clearDepressed();
    if (gameOver) return;
    setFace('oh');
    var list = includeNeighbors ? [grid[r][c]].concat(neighbors(r, c)) : [grid[r][c]];
    list.forEach(function (cell) {
      if (!cell.open && !cell.flag) {
        cell.el.classList.add('pressed');
        depressedEls.push(cell.el);
      }
    });
  }
  function revealCell(r, c) {
    if (gameOver) return;
    var cell = grid[r][c];
    if (cell.open || cell.flag) return;
    if (firstClick) {
      firstClick = false;
      ensureFirstClickSafe(r, c);
      startTimer();
    }
    if (cell.mine) {
      // 踩雷失败
      cell.open = true;
      cell.exploded = true;
      gameOver = true;
      stopTimer();
      setFace('dead');
      sfx('boom');
      msWindow.classList.remove('boom-shake');
      void msWindow.offsetWidth;
      msWindow.classList.add('boom-shake');
      showResultBar('lose', '💥 踩雷了 · ' + elapsed + ' 秒');
      for (var rr = 0; rr < rows; rr++) {
        for (var cc = 0; cc < cols; cc++) {
          var x = grid[rr][cc];
          if (x.mine && !x.flag) {
            x.open = true;
            renderCell(x);
          } else if (!x.mine && x.flag) {
            x.wrongFlag = true;
            renderCell(x);
          }
        }
      }
      return;
    }

    // BFS 展开空白区
    var queue = [cell];
    cell.open = true;
    cell.qmark = false;
    openedCount++;
    renderCell(cell);
    while (queue.length) {
      var cur = queue.shift();
      if (cur.num !== 0) continue;
      neighbors(cur.r, cur.c).forEach(function (nb) {
        if (!nb.open && !nb.flag && !nb.mine) {
          nb.open = true;
          nb.qmark = false;
          openedCount++;
          renderCell(nb);
          if (nb.num === 0) queue.push(nb);
        }
      });
    }
    sfx('click');
    checkWin();
  }
  function toggleFlag(r, c) {
    if (gameOver) return;
    var cell = grid[r][c];
    if (cell.open) return;
    if (!cell.flag && !cell.qmark) {
      cell.flag = true;
      flagsPlaced++;
    } else if (cell.flag) {
      cell.flag = false;
      flagsPlaced--;
      if (allowQuestion) cell.qmark = true;
    } else {
      cell.qmark = false;
    }
    renderCell(cell);
    updateLeds();
    sfx('flag');
  }
  function chordCell(r, c) {
    if (gameOver) return;
    var cell = grid[r][c];
    if (!cell.open || cell.num <= 0) return;
    var nbs = neighbors(r, c);
    var flg = 0;
    nbs.forEach(function (nb) {
      if (nb.flag) flg++;
    });
    if (flg !== cell.num) return;
    nbs.forEach(function (nb) {
      if (!nb.open && !nb.flag && !gameOver) revealCell(nb.r, nb.c);
    });
  }
  function checkWin() {
    if (openedCount === rows * cols - totalMines) {
      gameOver = true;
      stopTimer();
      setFace('win');
      sfx('win');
      // 自动插满剩余红旗
      for (var r = 0; r < rows; r++) {
        for (var c = 0; c < cols; c++) {
          if (grid[r][c].mine && !grid[r][c].flag) {
            grid[r][c].flag = true;
            flagsPlaced++;
            renderCell(grid[r][c]);
          }
        }
      }
      updateLeds();
      var isNewRec = false;
      if (diffKey !== 'custom' && elapsed < records[diffKey]) {
        records[diffKey] = elapsed;
        isNewRec = true;
        try {
          localStorage.setItem(REC_KEY, JSON.stringify(records));
        } catch (e) {}
      }
      showResultBar('win', '🎉 扫雷成功！用时 ' + elapsed + ' 秒' + (isNewRec ? ' · 🏆 新纪录！' : ''));
    }
  }
  function newGame() {
    stopTimer();
    hideResultBar();
    msWindow.classList.remove('boom-shake');
    firstClick = true;
    gameOver = false;
    flagsPlaced = 0;
    openedCount = 0;
    elapsed = 0;
    mouseLeft = false;
    mouseRight = false;
    mouseMid = false;
    chordOrigin = null;
    clearDepressed();
    setFace('normal');
    updateLeds();
    grid = [];
    boardEl.innerHTML = '';
    boardEl.style.gridTemplateColumns = 'repeat(' + cols + ', auto)';
    for (var r = 0; r < rows; r++) {
      var rowArr = [];
      for (var c = 0; c < cols; c++) {
        var el = document.createElement('div');
        el.className = 'cell';
        el.dataset.r = r;
        el.dataset.c = c;
        boardEl.appendChild(el);
        rowArr.push({
          r: r,
          c: c,
          mine: false,
          open: false,
          flag: false,
          qmark: false,
          num: 0,
          exploded: false,
          wrongFlag: false,
          el: el
        });
      }
      grid.push(rowArr);
    }
    // 立即布雷（配合首击保护，使 xyzzy 作弊码在第一下点击前也能准确工作！）
    placeMinesRandomly();
  }

  // ==================== 鼠标左/右/中键双开 + 手机长按插旗 ====================
  var longPressTimer = null,
    longPressed = false;
  boardEl.addEventListener('contextmenu', function (e) {
    e.preventDefault();
  });
  boardEl.addEventListener('mouseleave', function () {
    clearDepressed();
    if (!gameOver) setFace('normal');
    updateCheatPixel(-1, -1);
  });
  boardEl.addEventListener('mousemove', function (e) {
    var el = e.target.closest('.cell');
    if (!el) {
      updateCheatPixel(-1, -1);
      return;
    }
    var r = +el.dataset.r,
      c = +el.dataset.c;
    updateCheatPixel(r, c);
    if (gameOver) return;
    if (mouseMid || mouseLeft && mouseRight) {
      chordOrigin = {
        r: r,
        c: c
      };
      depressArea(r, c, true);
    } else if (mouseLeft && !mouseRight) {
      depressArea(r, c, false);
    }
  });
  boardEl.addEventListener('mousedown', function (e) {
    if (e.pointerType === 'touch') return;
    var el = e.target.closest('.cell');
    if (!el) return;
    if (gameOver) {
      resultBar.classList.add('pulse');
      setTimeout(function () {
        resultBar.classList.remove('pulse');
      }, 350);
      return;
    }
    var r = +el.dataset.r,
      c = +el.dataset.c;
    if (e.button === 0) mouseLeft = true;
    if (e.button === 1) {
      e.preventDefault();
      mouseMid = true;
    }
    if (e.button === 2) mouseRight = true;
    if (mouseMid || mouseLeft && mouseRight) {
      chordOrigin = {
        r: r,
        c: c
      };
      depressArea(r, c, true);
    } else if (e.button === 2 && !mouseLeft) {
      toggleFlag(r, c);
    } else if (e.button === 0 && !mouseRight) {
      depressArea(r, c, false);
    }
  });
  window.addEventListener('mouseup', function (e) {
    var el = e.target && e.target.closest ? e.target.closest('.cell') : null;
    var wasChord = mouseMid || mouseLeft && mouseRight;
    if (e.button === 0) mouseLeft = false;
    if (e.button === 1) mouseMid = false;
    if (e.button === 2) mouseRight = false;
    clearDepressed();
    if (!gameOver) setFace('normal');
    if (gameOver) {
      chordOrigin = null;
      return;
    }
    if (wasChord) {
      if (!mouseLeft && !mouseRight && !mouseMid && chordOrigin) {
        chordCell(chordOrigin.r, chordOrigin.c);
        chordOrigin = null;
      }
      return;
    }
    if (e.button === 0 && el) {
      var r = +el.dataset.r,
        c = +el.dataset.c;
      if (grid[r][c].open && grid[r][c].num > 0) chordCell(r, c);else if (touchFlagMode) toggleFlag(r, c);else revealCell(r, c);
    }
  });

  // 移动端长按插旗（320ms）+ 短按挖开/双开
  boardEl.addEventListener('touchstart', function (e) {
    var el = e.target.closest('.cell');
    if (!el || gameOver) return;
    var r = +el.dataset.r,
      c = +el.dataset.c;
    longPressed = false;
    clearTimeout(longPressTimer);
    longPressTimer = setTimeout(function () {
      longPressTimer = null;
      longPressed = true;
      toggleFlag(r, c);
      if (navigator.vibrate) navigator.vibrate(25);
    }, 320);
  }, {
    passive: true
  });
  boardEl.addEventListener('touchmove', function () {
    if (longPressTimer) {
      clearTimeout(longPressTimer);
      longPressTimer = null;
    }
  }, {
    passive: true
  });
  boardEl.addEventListener('touchend', function (e) {
    if (longPressTimer) {
      clearTimeout(longPressTimer);
      longPressTimer = null;
    }
    var el = e.target.closest('.cell');
    if (!el || gameOver) return;
    e.preventDefault();
    if (longPressed) {
      longPressed = false;
      return;
    }
    var r = +el.dataset.r,
      c = +el.dataset.c;
    if (grid[r][c].open && grid[r][c].num > 0) chordCell(r, c);else if (touchFlagMode) toggleFlag(r, c);else revealCell(r, c);
  });

  // ==================== 菜单、难度、自定义与弹窗 ====================
  function setDifficulty(key) {
    diffKey = key;
    if (PRESETS[key]) {
      rows = PRESETS[key].rows;
      cols = PRESETS[key].cols;
      totalMines = PRESETS[key].mines;
    }
    document.querySelectorAll('.q-btn[data-diff]').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-diff') === key);
    });
    ['beginner', 'intermediate', 'expert', 'custom'].forEach(function (k) {
      var opt = document.querySelector('.menu-opt[data-act="' + k + '"]');
      if (opt) opt.classList.toggle('checked', k === key);
    });
    newGame();
  }
  faceBtn.addEventListener('click', newGame);
  document.getElementById('winResetBtn').addEventListener('click', newGame);
  document.getElementById('resultRestartBtn').addEventListener('click', newGame);
  document.querySelectorAll('.q-btn[data-diff]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      setDifficulty(btn.getAttribute('data-diff'));
    });
  });
  var touchFlagBtn = document.getElementById('touchFlagBtn');
  touchFlagBtn.addEventListener('click', function () {
    touchFlagMode = !touchFlagMode;
    touchFlagBtn.classList.toggle('active', touchFlagMode);
    touchFlagBtn.textContent = touchFlagMode ? '🚩 插旗模式' : '⛏ 挖开模式';
  });
  function openModal(id) {
    if (id === 'recordsModal') {
      document.getElementById('recBeg').textContent = records.beginner + ' 秒';
      document.getElementById('recInt').textContent = records.intermediate + ' 秒';
      document.getElementById('recExp').textContent = records.expert + ' 秒';
    } else if (id === 'customModal') {
      document.getElementById('inpRows').value = rows;
      document.getElementById('inpCols').value = cols;
      document.getElementById('inpMines').value = totalMines;
    }
    document.getElementById(id).classList.add('show');
  }
  document.getElementById('openCustomQuick').addEventListener('click', function () {
    openModal('customModal');
  });
  document.querySelectorAll('[data-close]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      document.getElementById(btn.getAttribute('data-close')).classList.remove('show');
    });
  });
  document.getElementById('customOk').addEventListener('click', function () {
    var r = Math.max(9, Math.min(24, parseInt(document.getElementById('inpRows').value, 10) || 16));
    var c = Math.max(9, Math.min(30, parseInt(document.getElementById('inpCols').value, 10) || 16));
    var maxM = Math.min(668, (r - 1) * (c - 1));
    var m = Math.max(10, Math.min(maxM, parseInt(document.getElementById('inpMines').value, 10) || 40));
    rows = r;
    cols = c;
    totalMines = m;
    document.getElementById('customModal').classList.remove('show');
    setDifficulty('custom');
  });
  document.getElementById('resetRecBtn').addEventListener('click', function () {
    records = {
      beginner: 999,
      intermediate: 999,
      expert: 999
    };
    try {
      localStorage.setItem(REC_KEY, JSON.stringify(records));
    } catch (e) {}
    openModal('recordsModal');
  });

  // Win95 下拉菜单交互
  var menuItems = document.querySelectorAll('.menu-item');
  function closeMenus() {
    menuItems.forEach(function (m) {
      m.classList.remove('open');
    });
  }
  menuItems.forEach(function (item) {
    item.addEventListener('click', function (e) {
      e.stopPropagation();
      var opt = e.target.closest('.menu-opt');
      if (opt) {
        var act = opt.getAttribute('data-act');
        closeMenus();
        if (act === 'new') newGame();else if (act === 'beginner' || act === 'intermediate' || act === 'expert') setDifficulty(act);else if (act === 'custom') openModal('customModal');else if (act === 'marks') {
          allowQuestion = !allowQuestion;
          opt.classList.toggle('checked', allowQuestion);
        } else if (act === 'records') openModal('recordsModal');else if (act === 'about') openModal('aboutModal');
        return;
      }
      var isOpen = item.classList.contains('open');
      closeMenus();
      if (!isOpen) item.classList.add('open');
    });
  });
  document.addEventListener('click', closeMenus);

  // 启动游戏
  setDifficulty('beginner');
})();
env.installKeyboardBoundary()
}
