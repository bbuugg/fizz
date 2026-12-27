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

  // 棋盘网格：桌面 24×16，手机竖屏自动加高行数适配屏幕
  var COLS = 24;
  var ROWS = 16;
  var CELL = 16;
  var HUD_H = 38;
  var CW = COLS * CELL;
  var CH = HUD_H + ROWS * CELL;
  function computeGridSize() {
    var vw = window.innerWidth || 390;
    var vh = window.innerHeight || 720;
    var isMobilePortrait = vw <= 540 && vh > vw;
    if (!isMobilePortrait) {
      return {
        cols: 24,
        rows: 16
      };
    }
    var cols = 20;
    var lcdCssW = Math.min(vw - 36, 440);
    var scale = lcdCssW / (cols * CELL);
    // 预留顶部栏、模式栏与诺基亚实体键盘高度（现代皮肤预留更少）
    var chromeH = skin === 'modern' ? 310 : 395;
    var availLcdH = Math.max(250, vh - chromeH);
    var rows = Math.round((availLcdH / scale - HUD_H) / CELL);
    rows = Math.max(18, Math.min(28, rows));
    return {
      cols: cols,
      rows: rows
    };
  }
  function applyGridSize(force) {
    var sz = computeGridSize();
    if (!force && sz.cols === COLS && sz.rows === ROWS) return false;
    COLS = sz.cols;
    ROWS = sz.rows;
    CW = COLS * CELL;
    CH = HUD_H + ROWS * CELL;
    canvas.width = CW;
    canvas.height = CH;
    return true;
  }
  var SKIN_KEY = 'onenav_snake_skin';
  var MODE_KEY = 'onenav_snake_mode';
  var SPD_KEY = 'onenav_snake_speed';
  var HI_PREFIX = 'onenav_snake_hi_';
  var canvas = document.getElementById('gameCanvas');
  var ctx = canvas.getContext('2d');
  var soundBtn = document.getElementById('soundBtn');
  var pauseBtn = document.getElementById('pauseBtn');
  var spdValEl = document.getElementById('spdVal');
  var mScoreEl = document.getElementById('mScore');
  var mHiEl = document.getElementById('mHi');
  var mBonusWrap = document.getElementById('mBonusWrap');
  var mBonusEl = document.getElementById('mBonus');

  // ==================== 状态配置 ====================
  var skin = 'nokia'; // nokia | modern
  var mode = 'wrap'; // wrap | wall | maze
  var speedLevel = 5; // 1..9
  var soundOn = true;
  try {
    if (localStorage.getItem(SKIN_KEY) === 'modern') skin = 'modern';
    var savedMode = localStorage.getItem(MODE_KEY);
    if (savedMode === 'wrap' || savedMode === 'wall' || savedMode === 'maze') mode = savedMode;
    var savedSpd = parseInt(localStorage.getItem(SPD_KEY) || '5', 10);
    if (savedSpd >= 1 && savedSpd <= 9) speedLevel = savedSpd;
  } catch (e) {}
  function getHiScore(m) {
    try {
      return parseInt(localStorage.getItem(HI_PREFIX + m) || '0', 10) || 0;
    } catch (e) {
      return 0;
    }
  }
  function setHiScore(m, v) {
    try {
      localStorage.setItem(HI_PREFIX + m, String(v));
    } catch (e) {}
  }

  // ==================== 诺基亚 3310 蜂鸣器音效 ====================
  var audioCtx = null;
  function getAC() {
    if (!soundOn) return null;
    if (!audioCtx) {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (AC) audioCtx = new AC();
    }
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
    return audioCtx;
  }
  function beep(freq, dur, vol, type) {
    var ac = getAC();
    if (!ac) return;
    var now = ac.currentTime;
    var osc = ac.createOscillator();
    var gain = ac.createGain();
    osc.type = type || (skin === 'nokia' ? 'square' : 'triangle');
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(vol || 0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
    osc.connect(gain);
    gain.connect(ac.destination);
    osc.start(now);
    osc.stop(now + dur);
  }
  var SFX = {
    key: function () {
      beep(skin === 'nokia' ? 1480 : 620, 0.025, 0.04);
    },
    eat: function () {
      beep(skin === 'nokia' ? 1175 : 740, 0.055, 0.09);
      setTimeout(function () {
        beep(skin === 'nokia' ? 1568 : 988, 0.065, 0.08);
      }, 45);
    },
    bonusSpawn: function () {
      beep(880, 0.05, 0.06);
      setTimeout(function () {
        beep(1175, 0.05, 0.06);
      }, 60);
      setTimeout(function () {
        beep(1568, 0.07, 0.07);
      }, 120);
    },
    bonusEat: function () {
      [1046, 1318, 1568, 2093].forEach(function (f, i) {
        setTimeout(function () {
          beep(f, 0.07, 0.09);
        }, i * 50);
      });
    },
    crash: function () {
      beep(260, 0.14, 0.12, 'sawtooth');
      setTimeout(function () {
        beep(170, 0.22, 0.12, 'sawtooth');
      }, 120);
    }
  };

  // ==================== 障碍地图生成 ====================
  function buildObstacles(m) {
    var obs = [];
    if (m !== 'maze') return obs;
    // 自适应对称迷宫障碍（避开出生点水平中线 midY）
    var midY = Math.floor(ROWS / 2);
    var midX = Math.floor(COLS / 2);
    var leftIn = 3,
      rightIn = COLS - 4;
    var topIn = 3,
      botIn = ROWS - 4;
    // 四角 L 型护角
    for (var i = 0; i < 4; i++) {
      obs.push({
        x: leftIn + i,
        y: topIn
      });
      obs.push({
        x: leftIn + i,
        y: botIn
      });
      obs.push({
        x: rightIn - i,
        y: topIn
      });
      obs.push({
        x: rightIn - i,
        y: botIn
      });
    }
    for (var j = 1; j <= 3; j++) {
      if (topIn + j < midY - 1) {
        obs.push({
          x: leftIn,
          y: topIn + j
        });
        obs.push({
          x: rightIn,
          y: topIn + j
        });
      }
      if (botIn - j > midY + 1) {
        obs.push({
          x: leftIn,
          y: botIn - j
        });
        obs.push({
          x: rightIn,
          y: botIn - j
        });
      }
    }
    // 中央上下短柱
    var pyTop = Math.max(topIn + 2, midY - 3);
    var pyBot = Math.min(botIn - 2, midY + 3);
    obs.push({
      x: midX - 1,
      y: pyTop
    }, {
      x: midX,
      y: pyTop
    });
    obs.push({
      x: midX - 1,
      y: pyBot
    }, {
      x: midX,
      y: pyBot
    });
    return obs;
  }

  // ==================== 游戏核心状态 ====================
  var gameState = 'title'; // title | playing | paused | gameover
  var snake = [];
  var dir = {
    x: 1,
    y: 0
  };
  var dirQueue = [];
  var obstacles = [];
  var food = null;
  var bonus = null; // { x, y, ttl, maxTtl }
  var foodCount = 0;
  var score = 0;
  var hiScore = getHiScore(mode);
  var stepAcc = 0;
  var crashFlash = 0;
  var lastTs = performance.now();
  function getStepInterval() {
    // 诺基亚速度 1..9 对应 230ms .. 62ms
    return Math.max(58, 250 - speedLevel * 21);
  }
  function isOccupied(x, y, skipBonus) {
    for (var i = 0; i < obstacles.length; i++) {
      if (obstacles[i].x === x && obstacles[i].y === y) return true;
    }
    for (var j = 0; j < snake.length; j++) {
      if (snake[j].x === x && snake[j].y === y) return true;
    }
    if (food && food.x === x && food.y === y) return true;
    if (!skipBonus && bonus && bonus.x === x && bonus.y === y) return true;
    return false;
  }
  function spawnFood() {
    var free = [];
    for (var y = 0; y < ROWS; y++) {
      for (var x = 0; x < COLS; x++) {
        if (!isOccupied(x, y)) free.push({
          x: x,
          y: y
        });
      }
    }
    if (free.length === 0) {
      food = null;
      return;
    }
    food = free[Math.floor(Math.random() * free.length)];
  }
  function spawnBonus() {
    var free = [];
    for (var y = 0; y < ROWS; y++) {
      for (var x = 0; x < COLS; x++) {
        if (!isOccupied(x, y, true)) free.push({
          x: x,
          y: y
        });
      }
    }
    if (free.length === 0) return;
    var pos = free[Math.floor(Math.random() * free.length)];
    bonus = {
      x: pos.x,
      y: pos.y,
      ttl: 26,
      maxTtl: 26
    };
    SFX.bonusSpawn();
  }
  function resetBoard(toState) {
    applyGridSize(false);
    obstacles = buildObstacles(mode);
    var sy = Math.floor(ROWS / 2);
    var sx = Math.floor(COLS / 2);
    snake = [{
      x: sx,
      y: sy,
      belly: false
    }, {
      x: sx - 1,
      y: sy,
      belly: false
    }, {
      x: sx - 2,
      y: sy,
      belly: false
    }, {
      x: sx - 3,
      y: sy,
      belly: false
    }, {
      x: sx - 4,
      y: sy,
      belly: false
    }];
    dir = {
      x: 1,
      y: 0
    };
    dirQueue = [];
    food = null;
    bonus = null;
    foodCount = 0;
    score = 0;
    hiScore = getHiScore(mode);
    stepAcc = 0;
    crashFlash = 0;
    spawnFood();
    gameState = toState || 'playing';
    syncUI();
  }
  function queueDir(name) {
    var map = {
      up: {
        x: 0,
        y: -1
      },
      down: {
        x: 0,
        y: 1
      },
      left: {
        x: -1,
        y: 0
      },
      right: {
        x: 1,
        y: 0
      }
    };
    var next = map[name];
    if (!next) return;
    if (gameState === 'title' || gameState === 'gameover') {
      resetBoard('playing');
    } else if (gameState === 'paused') {
      gameState = 'playing';
      syncUI();
    }
    var last = dirQueue.length ? dirQueue[dirQueue.length - 1] : dir;
    // 禁止 180° 反向与重复入队
    if (last.x + next.x === 0 && last.y + next.y === 0) return;
    if (last.x === next.x && last.y === next.y) return;
    if (dirQueue.length < 2) dirQueue.push(next);
  }
  function togglePauseOrStart() {
    if (gameState === 'title' || gameState === 'gameover') {
      resetBoard('playing');
      SFX.key();
    } else if (gameState === 'playing') {
      gameState = 'paused';
      SFX.key();
    } else if (gameState === 'paused') {
      gameState = 'playing';
      SFX.key();
    }
    syncUI();
  }
  function stepGame() {
    if (dirQueue.length) dir = dirQueue.shift();
    var head = snake[0];
    var nx = head.x + dir.x;
    var ny = head.y + dir.y;

    // 穿墙 vs 撞墙
    if (mode === 'wrap') {
      nx = (nx + COLS) % COLS;
      ny = (ny + ROWS) % ROWS;
    } else {
      if (nx < 0 || nx >= COLS || ny < 0 || ny >= ROWS) {
        triggerCrash();
        return;
      }
    }

    // 撞障碍
    for (var o = 0; o < obstacles.length; o++) {
      if (obstacles[o].x === nx && obstacles[o].y === ny) {
        triggerCrash();
        return;
      }
    }

    // 吃食物检测
    var ateFood = food && food.x === nx && food.y === ny;
    var ateBonus = bonus && bonus.x === nx && bonus.y === ny;

    // 撞自己（未吃到食物时，尾巴会移走，不碰撞）
    var checkLen = ateFood || ateBonus ? snake.length : snake.length - 1;
    for (var i = 0; i < checkLen; i++) {
      if (snake[i].x === nx && snake[i].y === ny) {
        triggerCrash();
        return;
      }
    }

    // 推进蛇身（保留吃食鼓肚效果）
    snake.unshift({
      x: nx,
      y: ny,
      belly: ateFood || ateBonus
    });
    if (!ateFood && !ateBonus) {
      snake.pop();
    }
    if (ateFood) {
      score += speedLevel;
      foodCount++;
      SFX.eat();
      spawnFood();
      if (foodCount % 5 === 0 && !bonus) {
        spawnBonus();
      }
    }
    if (ateBonus) {
      var bonusPts = Math.max(15, bonus.ttl * 2 + speedLevel * 4);
      score += bonusPts;
      bonus = null;
      SFX.bonusEat();
    }
    if (bonus) {
      bonus.ttl--;
      if (bonus.ttl <= 0) bonus = null;
    }
    if (score > hiScore) {
      hiScore = score;
      setHiScore(mode, hiScore);
    }
    syncUI();
  }
  function triggerCrash() {
    gameState = 'gameover';
    crashFlash = 6;
    SFX.crash();
    syncUI();
  }

  // ==================== 渲染：诺基亚 3310 绿屏点阵 / 现代霓虹 ====================
  function drawNokia() {
    var BG = '#9bbc0f';
    var GRID = '#8ead0e';
    var DARK = '#0f380f';
    var MID = '#306230';

    // 1. LCD 底色与细微点阵网格
    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, CW, CH);
    ctx.fillStyle = GRID;
    for (var gx = 0; gx < CW; gx += 4) ctx.fillRect(gx, 0, 1, CH);
    for (var gy = 0; gy < CH; gy += 4) ctx.fillRect(0, gy, CW, 1);

    // 2. 顶部经典 LCD 状态栏（0000 分数 + 大虫子倒计时）
    ctx.fillStyle = DARK;
    ctx.font = '900 22px "Courier New", Consolas, monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    var scoreStr = String(score).padStart(4, '0');
    ctx.fillText(scoreStr, 10, 19);

    // 模式小标签
    var modeTag = mode === 'wrap' ? '穿墙' : mode === 'wall' ? '围墙' : '迷宫';
    ctx.font = '900 15px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(modeTag + ' L' + speedLevel, 80, 19);

    // 限时奖励倒计时条
    if (bonus) {
      ctx.fillStyle = DARK;
      ctx.font = '900 15px "Courier New", monospace';
      ctx.textAlign = 'right';
      ctx.fillText('★' + String(bonus.ttl).padStart(2, '0'), CW - 88, 19);
      ctx.strokeStyle = DARK;
      ctx.lineWidth = 2;
      ctx.strokeRect(CW - 80, 12, 70, 14);
      var bw = Math.round(64 * (bonus.ttl / bonus.maxTtl));
      ctx.fillRect(CW - 77, 15, bw, 8);
    } else {
      ctx.fillStyle = DARK;
      ctx.font = '900 15px "Courier New", monospace';
      ctx.textAlign = 'right';
      ctx.fillText('HI:' + String(hiScore).padStart(4, '0'), CW - 10, 19);
    }

    // 分隔横线
    ctx.fillStyle = DARK;
    ctx.fillRect(0, HUD_H - 2, CW, 2);

    // 围墙模式下画双线内框
    if (mode !== 'wrap') {
      ctx.strokeStyle = DARK;
      ctx.lineWidth = 2;
      ctx.strokeRect(1, HUD_H + 1, CW - 2, CH - HUD_H - 2);
    }

    // 3. 障碍墙体（像素砖纹）
    ctx.fillStyle = DARK;
    for (var o = 0; o < obstacles.length; o++) {
      var ob = obstacles[o];
      var ox = ob.x * CELL,
        oy = HUD_H + ob.y * CELL;
      ctx.fillRect(ox + 1, oy + 1, CELL - 2, CELL - 2);
      ctx.fillStyle = BG;
      ctx.fillRect(ox + 4, oy + 4, 3, 3);
      ctx.fillRect(ox + 9, oy + 9, 3, 3);
      ctx.fillStyle = DARK;
    }

    // 4. 普通食物（经典诺基亚十字星点阵）
    if (food) {
      var fx = food.x * CELL,
        fy = HUD_H + food.y * CELL;
      ctx.fillStyle = DARK;
      ctx.fillRect(fx + 6, fy + 2, 4, 4);
      ctx.fillRect(fx + 6, fy + 10, 4, 4);
      ctx.fillRect(fx + 2, fy + 6, 4, 4);
      ctx.fillRect(fx + 10, fy + 6, 4, 4);
    }

    // 5. 限时大虫子奖励（像素虫子闪烁）
    if (bonus) {
      var bx = bonus.x * CELL,
        by = HUD_H + bonus.y * CELL;
      var blink = Math.floor(performance.now() / 160) % 2 === 0;
      ctx.fillStyle = blink ? DARK : MID;
      ctx.fillRect(bx + 2, by + 4, 12, 8);
      ctx.fillRect(bx + 5, by + 2, 6, 12);
      ctx.fillStyle = BG;
      ctx.fillRect(bx + 4, by + 6, 2, 2);
      ctx.fillRect(bx + 10, by + 6, 2, 2);
    }

    // 6. 像素蛇身（带经典吃食鼓肚与张嘴蛇头）
    if (crashFlash === 0 || crashFlash % 2 === 1) {
      for (var i = snake.length - 1; i >= 0; i--) {
        var seg = snake[i];
        var sx = seg.x * CELL,
          sy = HUD_H + seg.y * CELL;
        ctx.fillStyle = DARK;
        if (i === 0) {
          // 蛇头
          ctx.fillRect(sx + 1, sy + 1, CELL - 2, CELL - 2);
          // 眼睛（像素留白）
          ctx.fillStyle = BG;
          if (dir.x === 1) {
            ctx.fillRect(sx + 9, sy + 3, 3, 3);
            ctx.fillRect(sx + 9, sy + 10, 3, 3);
          } else if (dir.x === -1) {
            ctx.fillRect(sx + 4, sy + 3, 3, 3);
            ctx.fillRect(sx + 4, sy + 10, 3, 3);
          } else if (dir.y === -1) {
            ctx.fillRect(sx + 3, sy + 4, 3, 3);
            ctx.fillRect(sx + 10, sy + 4, 3, 3);
          } else {
            ctx.fillRect(sx + 3, sy + 9, 3, 3);
            ctx.fillRect(sx + 10, sy + 9, 3, 3);
          }
        } else if (i === snake.length - 1) {
          // 细尾巴
          ctx.fillRect(sx + 4, sy + 4, CELL - 8, CELL - 8);
        } else if (seg.belly) {
          // 经典 Snake II 吃食鼓肚一格！
          ctx.fillRect(sx, sy, CELL, CELL);
          ctx.fillStyle = BG;
          ctx.fillRect(sx + 5, sy + 5, 6, 6);
        } else {
          ctx.fillRect(sx + 2, sy + 2, CELL - 4, CELL - 4);
        }
      }
    }

    // 7. LCD 覆盖菜单（标题 / 暂停 / 结束）
    if (gameState !== 'playing') {
      var boxW = CW - 36;
      var boxH = 148;
      var boxX = 18;
      var boxY = HUD_H + Math.floor((CH - HUD_H - boxH) / 2);
      ctx.fillStyle = BG;
      ctx.fillRect(boxX, boxY, boxW, boxH);
      ctx.strokeStyle = DARK;
      ctx.lineWidth = 3;
      ctx.strokeRect(boxX, boxY, boxW, boxH);
      ctx.lineWidth = 1.5;
      ctx.strokeRect(boxX + 6, boxY + 6, boxW - 12, boxH - 12);
      ctx.fillStyle = DARK;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      if (gameState === 'title') {
        ctx.font = '900 26px "Courier New", monospace';
        ctx.fillText('SNAKE II', CW / 2, boxY + 40);
        ctx.font = '900 15px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.fillText('按方向键或 2/4/6/8 开始', CW / 2, boxY + 78);
        ctx.font = '900 15px "Courier New", monospace';
        ctx.fillText('HIGH SCORE: ' + hiScore, CW / 2, boxY + 114);
      } else if (gameState === 'paused') {
        ctx.font = '900 26px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.fillText('已暂停', CW / 2, boxY + 54);
        ctx.font = '900 15px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.fillText('按 5 / 空格 继续', CW / 2, boxY + 98);
      } else if (gameState === 'gameover') {
        ctx.font = '900 26px "Courier New", monospace';
        ctx.fillText('GAME OVER', CW / 2, boxY + 40);
        ctx.font = '900 16px "Courier New", monospace';
        ctx.fillText('SCORE:' + score + '  HI:' + hiScore, CW / 2, boxY + 78);
        ctx.font = '900 14px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.fillText('按方向键或 C 重新开始', CW / 2, boxY + 114);
      }
    }
  }
  function drawModern() {
    // 现代深色网格背景（全画布铺满，顶部不再占 32px，保持一致坐标偏移 HUD_H）
    ctx.fillStyle = '#070d14';
    ctx.fillRect(0, 0, CW, CH);

    // 顶部现代细条提示
    ctx.fillStyle = '#0c1622';
    ctx.fillRect(0, 0, CW, HUD_H);
    ctx.fillStyle = '#94a3b8';
    ctx.font = '700 14px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    var modeTag = mode === 'wrap' ? '穿墙模式' : mode === 'wall' ? '经典围墙' : '障碍迷宫';
    ctx.fillText(modeTag + ' · 速度 ' + speedLevel, 12, 19);
    if (bonus) {
      ctx.fillStyle = '#f472b6';
      ctx.textAlign = 'right';
      ctx.fillText('限时奖励 ' + bonus.ttl, CW - 12, 19);
    }

    // 网格线
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.07)';
    ctx.lineWidth = 1;
    for (var x = 0; x <= COLS; x++) {
      ctx.beginPath();
      ctx.moveTo(x * CELL, HUD_H);
      ctx.lineTo(x * CELL, CH);
      ctx.stroke();
    }
    for (var y = 0; y <= ROWS; y++) {
      ctx.beginPath();
      ctx.moveTo(0, HUD_H + y * CELL);
      ctx.lineTo(CW, HUD_H + y * CELL);
      ctx.stroke();
    }
    if (mode !== 'wrap') {
      ctx.strokeStyle = 'rgba(248, 113, 113, 0.55)';
      ctx.lineWidth = 2;
      ctx.strokeRect(1, HUD_H + 1, CW - 2, CH - HUD_H - 2);
    }

    // 障碍块
    for (var o = 0; o < obstacles.length; o++) {
      var ob = obstacles[o];
      ctx.fillStyle = '#334155';
      ctx.strokeStyle = '#64748b';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(ob.x * CELL + 1.5, HUD_H + ob.y * CELL + 1.5, CELL - 3, CELL - 3, 3);
      ctx.fill();
      ctx.stroke();
    }

    // 食物（发光红果）
    if (food) {
      var fx = food.x * CELL + CELL / 2,
        fy = HUD_H + food.y * CELL + CELL / 2;
      var pulse = 5.5 + Math.sin(performance.now() * 0.008) * 1.1;
      ctx.save();
      ctx.shadowColor = '#f43f5e';
      ctx.shadowBlur = 12;
      ctx.fillStyle = '#fb7185';
      ctx.beginPath();
      ctx.arc(fx, fy, pulse, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 限时钻石奖励
    if (bonus) {
      var bx = bonus.x * CELL + CELL / 2,
        by = HUD_H + bonus.y * CELL + CELL / 2;
      ctx.save();
      ctx.shadowColor = '#f472b6';
      ctx.shadowBlur = 14;
      ctx.fillStyle = '#f472b6';
      ctx.beginPath();
      ctx.moveTo(bx, by - 7);
      ctx.lineTo(bx + 7, by);
      ctx.lineTo(bx, by + 7);
      ctx.lineTo(bx - 7, by);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    // 现代霓虹渐变蛇身
    for (var i = snake.length - 1; i >= 0; i--) {
      var seg = snake[i];
      var sx = seg.x * CELL,
        sy = HUD_H + seg.y * CELL;
      var t = i / Math.max(1, snake.length - 1);
      ctx.save();
      if (i === 0) {
        ctx.shadowColor = '#10b981';
        ctx.shadowBlur = 12;
        ctx.fillStyle = '#34d399';
        ctx.beginPath();
        ctx.roundRect(sx + 1, sy + 1, CELL - 2, CELL - 2, 5);
        ctx.fill();
        ctx.fillStyle = '#022c22';
        var ex1 = dir.x === 1 ? 10 : dir.x === -1 ? 4 : 4;
        var ey1 = dir.y === 1 ? 10 : dir.y === -1 ? 4 : 4;
        var ex2 = dir.x === 1 ? 10 : dir.x === -1 ? 4 : 10;
        var ey2 = dir.y === 1 ? 10 : dir.y === -1 ? 4 : 10;
        ctx.beginPath();
        ctx.arc(sx + ex1, sy + ey1, 1.8, 0, Math.PI * 2);
        ctx.arc(sx + ex2, sy + ey2, 1.8, 0, Math.PI * 2);
        ctx.fill();
      } else {
        var pad = seg.belly ? 0.8 : 1.8;
        ctx.fillStyle = 'hsl(' + (158 + t * 28) + ', 78%, ' + (52 - t * 18) + '%)';
        ctx.beginPath();
        ctx.roundRect(sx + pad, sy + pad, CELL - pad * 2, CELL - pad * 2, 4);
        ctx.fill();
      }
      ctx.restore();
    }

    // 覆盖提示
    if (gameState !== 'playing') {
      var cy = HUD_H + (CH - HUD_H) / 2;
      ctx.fillStyle = 'rgba(6, 11, 18, 0.78)';
      ctx.fillRect(0, HUD_H, CW, CH - HUD_H);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      if (gameState === 'title') {
        ctx.fillStyle = '#34d399';
        ctx.font = '900 28px sans-serif';
        ctx.fillText('经典贪吃蛇', CW / 2, cy - 22);
        ctx.fillStyle = '#e2e8f0';
        ctx.font = '700 14px sans-serif';
        ctx.fillText('按方向键 / WASD 或滑动开始', CW / 2, cy + 20);
      } else if (gameState === 'paused') {
        ctx.fillStyle = '#fde047';
        ctx.font = '900 28px sans-serif';
        ctx.fillText('已暂停', CW / 2, cy - 18);
        ctx.fillStyle = '#e2e8f0';
        ctx.font = '700 14px sans-serif';
        ctx.fillText('按空格 / P 继续游戏', CW / 2, cy + 22);
      } else if (gameState === 'gameover') {
        ctx.fillStyle = '#fb7185';
        ctx.font = '900 28px sans-serif';
        ctx.fillText('游戏结束', CW / 2, cy - 34);
        ctx.fillStyle = '#f8fafc';
        ctx.font = '700 16px sans-serif';
        ctx.fillText('本局得分：' + score + '   最高：' + hiScore, CW / 2, cy + 4);
        ctx.fillStyle = '#cbd5e1';
        ctx.font = '600 14px sans-serif';
        ctx.fillText('按任意方向键或空格重新开始', CW / 2, cy + 38);
      }
    }
  }
  function render() {
    if (skin === 'nokia') drawNokia();else drawModern();
  }

  // ==================== UI 同步与主循环 ====================
  function syncUI() {
    document.body.classList.toggle('skin-modern', skin === 'modern');
    document.querySelectorAll('#skinGroup .seg-btn').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-skin') === skin);
    });
    document.querySelectorAll('#modeGroup .seg-btn').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-mode') === mode);
    });
    spdValEl.textContent = speedLevel;
    mScoreEl.textContent = score;
    mHiEl.textContent = hiScore;
    if (bonus) {
      mBonusWrap.style.visibility = 'visible';
      mBonusEl.textContent = '★' + bonus.ttl;
    } else {
      mBonusWrap.style.visibility = 'hidden';
    }
    pauseBtn.textContent = gameState === 'paused' ? '▶ 继续' : '⏸ 暂停';
  }
  function loop(ts) {
    var dt = Math.min(80, ts - lastTs);
    lastTs = ts;
    if (gameState === 'playing') {
      stepAcc += dt;
      var iv = getStepInterval();
      while (stepAcc >= iv) {
        stepAcc -= iv;
        stepGame();
        if (gameState !== 'playing') break;
      }
    } else if (crashFlash > 0) {
      stepAcc += dt;
      if (stepAcc >= 110) {
        stepAcc = 0;
        crashFlash--;
      }
    }
    render();
    requestAnimationFrame(loop);
  }

  // ==================== 事件监听 ====================
  document.getElementById('skinGroup').addEventListener('click', function (e) {
    var btn = e.target.closest('.seg-btn');
    if (!btn) return;
    skin = btn.getAttribute('data-skin');
    try {
      localStorage.setItem(SKIN_KEY, skin);
    } catch (err) {}
    SFX.key();
    if (gameState !== 'playing') resetBoard(gameState);else syncUI();
    btn.blur();
  });
  document.getElementById('modeGroup').addEventListener('click', function (e) {
    var btn = e.target.closest('.seg-btn');
    if (!btn) return;
    var nextMode = btn.getAttribute('data-mode');
    if (nextMode === mode) return;
    mode = nextMode;
    try {
      localStorage.setItem(MODE_KEY, mode);
    } catch (err) {}
    SFX.key();
    resetBoard('title');
    btn.blur();
  });
  document.getElementById('spdDown').addEventListener('click', function () {
    if (speedLevel > 1) {
      speedLevel--;
      try {
        localStorage.setItem(SPD_KEY, String(speedLevel));
      } catch (e) {}
      SFX.key();
      syncUI();
    }
  });
  document.getElementById('spdUp').addEventListener('click', function () {
    if (speedLevel < 9) {
      speedLevel++;
      try {
        localStorage.setItem(SPD_KEY, String(speedLevel));
      } catch (e) {}
      SFX.key();
      syncUI();
    }
  });
  soundBtn.addEventListener('click', function () {
    soundOn = !soundOn;
    soundBtn.textContent = soundOn ? '🔊 蜂鸣' : '🔇 静音';
    soundBtn.classList.toggle('on', soundOn);
    if (soundOn) SFX.key();
    soundBtn.blur();
  });
  pauseBtn.addEventListener('click', function () {
    togglePauseOrStart();
    pauseBtn.blur();
  });
  document.getElementById('nkMenu').addEventListener('click', togglePauseOrStart);
  document.getElementById('nkC').addEventListener('click', function () {
    SFX.key();
    resetBoard('playing');
  });
  document.getElementById('nkMode').addEventListener('click', function () {
    var order = ['wrap', 'wall', 'maze'];
    mode = order[(order.indexOf(mode) + 1) % order.length];
    try {
      localStorage.setItem(MODE_KEY, mode);
    } catch (e) {}
    SFX.key();
    resetBoard('title');
  });

  // 实体键盘 + 现代触控方向键
  document.querySelectorAll('[data-dir]').forEach(function (el) {
    el.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      el.classList.add('pressed');
      SFX.key();
      queueDir(el.getAttribute('data-dir'));
    });
    var clear = function () {
      el.classList.remove('pressed');
    };
    el.addEventListener('pointerup', clear);
    el.addEventListener('pointerleave', clear);
    el.addEventListener('pointercancel', clear);
  });
  document.getElementById('key5').addEventListener('pointerdown', function (e) {
    e.preventDefault();
    togglePauseOrStart();
  });

  // 屏幕滑动转向（手机单手友好）
  var touchStart = null;
  canvas.addEventListener('pointerdown', function (e) {
    touchStart = {
      x: getGamePoint(e, "clientX"),
      y: getGamePoint(e, "clientY")
    };
  });
  canvas.addEventListener('pointerup', function (e) {
    if (!touchStart) return;
    var dx = getGamePoint(e, "clientX") - touchStart.x,
      dy = getGamePoint(e, "clientY") - touchStart.y;
    touchStart = null;
    if (Math.hypot(dx, dy) < 18) {
      if (gameState !== 'playing') togglePauseOrStart();
      return;
    }
    if (Math.abs(dx) > Math.abs(dy)) queueDir(dx > 0 ? 'right' : 'left');else queueDir(dy > 0 ? 'down' : 'up');
  });

  // 键盘快捷键（含诺基亚 2/4/6/8 数字键视觉联动）
  var keyToBtn = {
    up: 'key2',
    left: 'key4',
    right: 'key6',
    down: 'key8'
  };
  function flashKey(d) {
    var el = document.getElementById(keyToBtn[d]);
    if (!el) return;
    el.classList.add('pressed');
    setTimeout(function () {
      el.classList.remove('pressed');
    }, 110);
  }
  window.addEventListener('keydown', function (e) {
    var k = e.key;
    if (k === 'ArrowUp' || k === 'w' || k === 'W' || k === '2') {
      e.preventDefault();
      flashKey('up');
      queueDir('up');
    } else if (k === 'ArrowDown' || k === 's' || k === 'S' || k === '8') {
      e.preventDefault();
      flashKey('down');
      queueDir('down');
    } else if (k === 'ArrowLeft' || k === 'a' || k === 'A' || k === '4') {
      e.preventDefault();
      flashKey('left');
      queueDir('left');
    } else if (k === 'ArrowRight' || k === 'd' || k === 'D' || k === '6') {
      e.preventDefault();
      flashKey('right');
      queueDir('right');
    } else if (k === ' ' || k === 'p' || k === 'P' || k === '5' || k === 'Enter') {
      e.preventDefault();
      togglePauseOrStart();
    } else if (k === 'r' || k === 'R' || k === 'c' || k === 'C') {
      SFX.key();
      resetBoard('playing');
    }
  });

  // 屏幕旋转/窗口尺寸变化时自动适配手机竖屏高度（非进行中时刷新棋盘）
  window.addEventListener('resize', function () {
    if (gameState !== 'playing') {
      if (applyGridSize(false)) resetBoard(gameState);
    }
  });

  // 初始化
  applyGridSize(true);
  resetBoard('title');
  requestAnimationFrame(loop);
})();
env.installKeyboardBoundary()
}
