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

  var COLS = 28,
    ROWS = 31,
    TILE = 20;
  var W = COLS * TILE,
    H = ROWS * TILE; // 560 x 620
  var HI_KEY = 'onenav_pacman_hi';

  // 经典 28×31 街机 Pac-Man 迷宫（# 墙 | . 豆子 | o 能量豆 | - 幽灵门 | 空格 通道/鬼屋）
  var MAZE_TEMPLATE = ['############################', '#............##............#', '#.####.#####.##.#####.####.#', '#o####.#####.##.#####.####o#', '#.####.#####.##.#####.####.#', '#..........................#', '#.####.##.########.##.####.#', '#.####.##.########.##.####.#', '#......##....##....##......#', '######.##### ## #####.######', '     #.##### ## #####.#     ', '     #.##          ##.#     ', '     #.## ###--### ##.#     ', '######.## #      # ##.######', '      .   #      #   .      ', '######.## #      # ##.######', '     #.## ######## ##.#     ', '     #.##          ##.#     ', '     #.## ######## ##.#     ', '######.## ######## ##.######', '#............##............#', '#.####.#####.##.#####.####.#', '#.####.#####.##.#####.####.#', '#o..##.......  .......##..o#', '###.##.##.########.##.##.###', '###.##.##.########.##.##.###', '#......##....##....##......#', '#.##########.##.##########.#', '#.##########.##.##########.#', '#..........................#', '############################'];
  var DIRS = {
    up: {
      x: 0,
      y: -1,
      name: 'up'
    },
    down: {
      x: 0,
      y: 1,
      name: 'down'
    },
    left: {
      x: -1,
      y: 0,
      name: 'left'
    },
    right: {
      x: 1,
      y: 0,
      name: 'right'
    }
  };
  var DIR_LIST = [DIRS.up, DIRS.left, DIRS.down, DIRS.right]; // 街机同距优先级：上>左>下>右

  var canvas = document.getElementById('gameCanvas');
  var ctx = canvas.getContext('2d');
  var startOverlay = document.getElementById('startOverlay');
  var overOverlay = document.getElementById('overOverlay');
  var scoreEl = document.getElementById('scoreEl');
  var hiEl = document.getElementById('hiEl');
  var levelEl = document.getElementById('levelEl');
  var livesEl = document.getElementById('livesEl');
  var soundBtn = document.getElementById('soundBtn');
  var pauseBtn = document.getElementById('pauseBtn');

  // ==================== 街机合成音效 ====================
  var soundOn = true,
    audioCtx = null,
    wakaToggle = false;
  function getAC() {
    if (!soundOn) return null;
    if (!audioCtx) {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (AC) audioCtx = new AC();
    }
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
    return audioCtx;
  }
  function tone(f, d, t, v, endF) {
    var ac = getAC();
    if (!ac) return;
    var now = ac.currentTime;
    var o = ac.createOscillator(),
      g = ac.createGain();
    o.type = t || 'triangle';
    o.frequency.setValueAtTime(f, now);
    if (endF) o.frequency.exponentialRampToValueAtTime(endF, now + d);
    g.gain.setValueAtTime(v || 0.08, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + d);
    o.connect(g);
    g.connect(ac.destination);
    o.start(now);
    o.stop(now + d);
  }
  var SFX = {
    waka: function () {
      wakaToggle = !wakaToggle;
      tone(wakaToggle ? 260 : 340, 0.055, 'triangle', 0.07, wakaToggle ? 360 : 220);
    },
    power: function () {
      tone(300, 0.14, 'square', 0.08, 720);
      setTimeout(function () {
        tone(720, 0.14, 'square', 0.08, 420);
      }, 120);
    },
    eatGhost: function () {
      tone(420, 0.22, 'sawtooth', 0.11, 1320);
    },
    fruit: function () {
      tone(587, 0.08, 'triangle', 0.11);
      setTimeout(function () {
        tone(880, 0.12, 'triangle', 0.11);
      }, 80);
    },
    start: function () {
      var notes = [494, 988, 740, 622, 988, 740, 622];
      notes.forEach(function (f, i) {
        setTimeout(function () {
          tone(f, 0.1, 'square', 0.07);
        }, i * 95);
      });
    },
    die: function () {
      for (var i = 0; i < 7; i++) {
        (function (k) {
          setTimeout(function () {
            tone(520 - k * 55, 0.09, 'sawtooth', 0.09, 440 - k * 55);
          }, k * 75);
        })(i);
      }
    },
    clear: function () {
      [523, 659, 784, 1046].forEach(function (f, i) {
        setTimeout(function () {
          tone(f, 0.14, 'square', 0.08);
        }, i * 90);
      });
    }
  };

  // ==================== 游戏状态 ====================
  var state = 'start'; // start | ready | playing | dying | paused | gameover
  var maze = [];
  var dotsLeft = 0;
  var dotsEaten = 0;
  var score = 0;
  var hiScore = 0;
  try {
    hiScore = parseInt(localStorage.getItem(HI_KEY) || '0', 10) || 0;
  } catch (e) {}
  var level = 1;
  var lives = 3;
  var stateTimer = 0;
  var modeTimer = 0;
  var frightTimer = 0;
  var eatStreak = 0;
  var fruit = null; // { col, row, icon, pts, timer }
  var popups = [];
  var pac = {
    x: 0,
    y: 0,
    dir: DIRS.left,
    nextDir: DIRS.left,
    mouth: 0
  };
  var ghosts = [];
  function saveHi() {
    if (score > hiScore) {
      hiScore = score;
      try {
        localStorage.setItem(HI_KEY, String(hiScore));
      } catch (e) {}
    }
  }
  function buildMaze() {
    maze = [];
    dotsLeft = 0;
    dotsEaten = 0;
    for (var r = 0; r < ROWS; r++) {
      var row = MAZE_TEMPLATE[r].split('');
      for (var c = 0; c < COLS; c++) {
        if (row[c] === '.' || row[c] === 'o') dotsLeft++;
      }
      maze.push(row);
    }
  }
  function resetActors() {
    pac = {
      x: 14 * TILE,
      y: 23.5 * TILE,
      dir: DIRS.left,
      nextDir: DIRS.left,
      mouth: 0
    };
    frightTimer = 0;
    eatStreak = 0;
    modeTimer = 0;
    ghosts = [{
      id: 'blinky',
      name: '红影',
      col: '#ef4444',
      x: 14 * TILE,
      y: 11.5 * TILE,
      dir: DIRS.left,
      mode: 'normal',
      scatter: {
        c: 25,
        r: 0
      },
      releaseDelay: 0
    }, {
      id: 'pinky',
      name: '粉影',
      col: '#f472b6',
      x: 14 * TILE,
      y: 14.5 * TILE,
      dir: DIRS.up,
      mode: 'house',
      scatter: {
        c: 2,
        r: 0
      },
      releaseDelay: 2.0
    }, {
      id: 'inky',
      name: '青影',
      col: '#22d3ee',
      x: 12 * TILE,
      y: 14.5 * TILE,
      dir: DIRS.up,
      mode: 'house',
      scatter: {
        c: 27,
        r: 30
      },
      releaseDelay: 5.5
    }, {
      id: 'clyde',
      name: '橙影',
      col: '#fb923c',
      x: 16 * TILE,
      y: 14.5 * TILE,
      dir: DIRS.up,
      mode: 'house',
      scatter: {
        c: 0,
        r: 30
      },
      releaseDelay: 9.0
    }];
  }
  function startNewGame() {
    score = 0;
    level = 1;
    lives = 3;
    fruit = null;
    popups = [];
    startOverlay.classList.remove('show');
    overOverlay.classList.remove('show');
    buildMaze();
    resetActors();
    state = 'ready';
    stateTimer = 1.6;
    SFX.start();
    syncHud();
  }
  function startNextLevel() {
    level++;
    fruit = null;
    buildMaze();
    resetActors();
    state = 'ready';
    stateTimer = 1.4;
    SFX.clear();
    syncHud();
  }
  function syncHud() {
    scoreEl.textContent = score;
    hiEl.textContent = hiScore;
    levelEl.textContent = level;
    livesEl.textContent = '🟡'.repeat(Math.max(0, lives));
  }
  function isWall(c, r, allowGate) {
    if (r < 0 || r >= ROWS) return true;
    // 第 14 行左右传送通道畅通
    if (r === 14 && (c < 0 || c >= COLS)) return false;
    if (c < 0 || c >= COLS) return true;
    var ch = maze[r][c];
    if (ch === '#') return true;
    if (ch === '-' && !allowGate) return true;
    return false;
  }
  function tileCenter(c, r) {
    return {
      x: c * TILE + TILE / 2,
      y: r * TILE + TILE / 2
    };
  }
  function isScatterPhase() {
    // 经典 Scatter / Chase 波次交替
    var t = modeTimer % 27;
    return t < 7;
  }
  function getGhostTarget(g) {
    if (g.mode === 'eaten') return {
      c: 14,
      r: 11
    };
    if (isScatterPhase()) return g.scatter;
    var pc = Math.floor(pac.x / TILE);
    var pr = Math.floor(pac.y / TILE);
    if (g.id === 'blinky') {
      // 红影：直接追击吃豆人当前格
      return {
        c: pc,
        r: pr
      };
    } else if (g.id === 'pinky') {
      // 粉影：伏击吃豆人前方 4 格
      return {
        c: pc + pac.dir.x * 4,
        r: pr + pac.dir.y * 4
      };
    } else if (g.id === 'inky') {
      // 青影：以红影到吃豆人前方 2 格的向量翻倍进行双人包抄
      var blinky = ghosts[0];
      var bc = Math.floor(blinky.x / TILE),
        br = Math.floor(blinky.y / TILE);
      var pivC = pc + pac.dir.x * 2,
        pivR = pr + pac.dir.y * 2;
      return {
        c: pivC + (pivC - bc),
        r: pivR + (pivR - br)
      };
    } else {
      // 橙影：距离 > 8 格追击，靠近后撤退至左下角游荡
      var dist = Math.hypot(Math.floor(g.x / TILE) - pc, Math.floor(g.y / TILE) - pr);
      return dist > 8 ? {
        c: pc,
        r: pr
      } : g.scatter;
    }
  }
  function chooseGhostDir(g, tc, tr) {
    var oppX = -g.dir.x,
      oppY = -g.dir.y;
    var allowGate = g.mode === 'eaten';
    var valid = [];
    for (var i = 0; i < DIR_LIST.length; i++) {
      var d = DIR_LIST[i];
      if (d.x === oppX && d.y === oppY) continue;
      if (!isWall(tc + d.x, tr + d.y, allowGate)) valid.push(d);
    }
    if (valid.length === 0) {
      // 死角兜底反向
      for (var j = 0; j < DIR_LIST.length; j++) {
        if (!isWall(tc + DIR_LIST[j].x, tr + DIR_LIST[j].y, allowGate)) return DIR_LIST[j];
      }
      return g.dir;
    }
    if (g.mode === 'frightened') {
      return valid[Math.floor(Math.random() * valid.length)];
    }
    var tgt = getGhostTarget(g);
    var best = valid[0],
      bestD = 1e9;
    for (var k = 0; k < valid.length; k++) {
      var vd = valid[k];
      var d2 = Math.pow(tc + vd.x - tgt.c, 2) + Math.pow(tr + vd.y - tgt.r, 2);
      if (d2 < bestD) {
        bestD = d2;
        best = vd;
      }
    }
    return best;
  }
  function movePacman(dt) {
    var speed = 114 + Math.min(28, (level - 1) * 5);
    var curC = Math.floor(pac.x / TILE);
    var curR = Math.floor(pac.y / TILE);
    var ctr = tileCenter(curC, curR);

    // 允许任意时刻瞬间 180° 掉头
    if (pac.nextDir.x === -pac.dir.x && pac.nextDir.y === -pac.dir.y) {
      pac.dir = pac.nextDir;
    }

    // 靠近格心时尝试执行预输入转向
    var distCtr = Math.hypot(pac.x - ctr.x, pac.y - ctr.y);
    if (distCtr <= 3.5 && pac.nextDir !== pac.dir) {
      if (!isWall(curC + pac.nextDir.x, curR + pac.nextDir.y, false)) {
        pac.x = ctr.x;
        pac.y = ctr.y;
        pac.dir = pac.nextDir;
      }
    }
    var step = speed * dt;
    var nx = pac.x + pac.dir.x * step;
    var ny = pac.y + pac.dir.y * step;

    // 检查前方是否撞墙
    var aheadC = Math.floor((nx + pac.dir.x * (TILE * 0.48)) / TILE);
    var aheadR = Math.floor((ny + pac.dir.y * (TILE * 0.48)) / TILE);
    if (isWall(aheadC, aheadR, false)) {
      pac.x = ctr.x;
      pac.y = ctr.y;
    } else {
      pac.x = nx;
      pac.y = ny;
      // 垂直方向轻微居中对齐，手感丝滑
      if (pac.dir.x !== 0) pac.y += (ctr.y - pac.y) * Math.min(1, dt * 18);
      if (pac.dir.y !== 0) pac.x += (ctr.x - pac.x) * Math.min(1, dt * 18);
      pac.mouth += dt * 15;
    }

    // 左右传送通道
    if (pac.x < -TILE / 2) pac.x = W + TILE / 2;else if (pac.x > W + TILE / 2) pac.x = -TILE / 2;

    // 吃豆子与能量豆
    var ec = Math.floor(pac.x / TILE),
      er = Math.floor(pac.y / TILE);
    if (er >= 0 && er < ROWS && ec >= 0 && ec < COLS) {
      var cell = maze[er][ec];
      if (cell === '.' || cell === 'o') {
        maze[er][ec] = ' ';
        dotsLeft--;
        dotsEaten++;
        if (cell === '.') {
          score += 10;
          SFX.waka();
        } else {
          score += 50;
          frightTimer = Math.max(3.5, 7.5 - (level - 1) * 0.5);
          eatStreak = 0;
          SFX.power();
          ghosts.forEach(function (g) {
            if (g.mode === 'normal' || g.mode === 'frightened') {
              g.mode = 'frightened';
              g.dir = {
                x: -g.dir.x,
                y: -g.dir.y,
                name: ''
              };
            }
          });
        }
        saveHi();
        syncHud();

        // 70 / 170 颗豆子时在鬼屋下方刷新奖励水果
        if (dotsEaten === 70 || dotsEaten === 170) {
          var fruits = [{
            icon: '🍒',
            pts: 100
          }, {
            icon: '🍓',
            pts: 300
          }, {
            icon: '🍊',
            pts: 500
          }, {
            icon: '🍎',
            pts: 700
          }];
          var fr = fruits[Math.min(fruits.length - 1, level - 1)];
          fruit = {
            x: 14 * TILE,
            y: 17.5 * TILE,
            icon: fr.icon,
            pts: fr.pts,
            timer: 10
          };
        }
      }
    }

    // 吃奖励水果
    if (fruit && Math.hypot(pac.x - fruit.x, pac.y - fruit.y) < 16) {
      score += fruit.pts;
      saveHi();
      popups.push({
        x: fruit.x,
        y: fruit.y,
        txt: '+' + fruit.pts,
        col: '#f472b6',
        life: 1.1
      });
      SFX.fruit();
      fruit = null;
      syncHud();
    }
  }
  function moveGhost(g, dt) {
    // 鬼屋等待出笼
    if (g.mode === 'house') {
      g.releaseDelay -= dt;
      if (g.releaseDelay <= 0) {
        g.mode = 'exiting';
      } else {
        g.y += Math.sin(performance.now() * 0.008) * 14 * dt;
        return;
      }
    }
    // 从鬼屋门垂直升出到第 11 行
    if (g.mode === 'exiting') {
      var gateX = 14 * TILE,
        exitY = 11.5 * TILE;
      if (Math.abs(g.x - gateX) > 2) {
        g.x += Math.sign(gateX - g.x) * 70 * dt;
      } else {
        g.x = gateX;
        g.y -= 70 * dt;
        if (g.y <= exitY) {
          g.y = exitY;
          g.mode = frightTimer > 0 ? 'frightened' : 'normal';
          g.dir = DIRS.left;
          g.lastTurnTile = '';
        }
      }
      return;
    }

    // 速度设定
    var baseSpd = 104 + Math.min(28, (level - 1) * 5);
    if (g.id === 'blinky' && dotsLeft <= 20) baseSpd += 10; // 红影残局加速
    var spd = g.mode === 'eaten' ? 210 : g.mode === 'frightened' ? 66 : baseSpd;
    var gr = Math.floor(g.y / TILE);
    if (gr === 14 && (g.x < 5 * TILE || g.x > 23 * TILE) && g.mode !== 'eaten') spd *= 0.6;

    // 已吃掉的眼睛回到鬼屋入口重生
    if (g.mode === 'eaten' && Math.hypot(g.x - 14 * TILE, g.y - 11.5 * TILE) < 10) {
      g.x = 14 * TILE;
      g.y = 14.5 * TILE;
      g.mode = 'exiting';
      return;
    }
    var tc = Math.floor(g.x / TILE),
      tr = Math.floor(g.y / TILE);
    var ctr = tileCenter(tc, tr);
    var tileKey = tc + ',' + tr;
    if (Math.hypot(g.x - ctr.x, g.y - ctr.y) <= Math.max(2.5, spd * dt * 0.7) && g.lastTurnTile !== tileKey) {
      g.x = ctr.x;
      g.y = ctr.y;
      g.dir = chooseGhostDir(g, tc, tr);
      g.lastTurnTile = tileKey;
    }
    g.x += g.dir.x * spd * dt;
    g.y += g.dir.y * spd * dt;
    if (g.x < -TILE / 2) g.x = W + TILE / 2;else if (g.x > W + TILE / 2) g.x = -TILE / 2;
  }
  function update(dt) {
    for (var i = popups.length - 1; i >= 0; i--) {
      popups[i].y -= 24 * dt;
      popups[i].life -= dt;
      if (popups[i].life <= 0) popups.splice(i, 1);
    }
    if (state === 'ready') {
      stateTimer -= dt;
      if (stateTimer <= 0) state = 'playing';
      return;
    }
    if (state === 'dying') {
      stateTimer -= dt;
      if (stateTimer <= 0) {
        lives--;
        syncHud();
        if (lives <= 0) {
          state = 'gameover';
          document.getElementById('overTitle').textContent = 'GAME OVER';
          document.getElementById('overDesc').textContent = '本局得分 ' + score + ' · 历史最高 ' + hiScore + ' · 第 ' + level + ' 关';
          overOverlay.classList.add('show');
        } else {
          resetActors();
          state = 'ready';
          stateTimer = 1.2;
        }
      }
      return;
    }
    if (state !== 'playing') return;
    modeTimer += dt;
    if (fruit) {
      fruit.timer -= dt;
      if (fruit.timer <= 0) fruit = null;
    }
    if (frightTimer > 0) {
      frightTimer -= dt;
      if (frightTimer <= 0) {
        frightTimer = 0;
        ghosts.forEach(function (g) {
          if (g.mode === 'frightened') g.mode = 'normal';
        });
      }
    }
    movePacman(dt);
    if (dotsLeft <= 0) {
      startNextLevel();
      return;
    }
    for (var gi = 0; gi < ghosts.length; gi++) {
      var g = ghosts[gi];
      moveGhost(g, dt);
      if (g.mode === 'house' || g.mode === 'eaten') continue;
      if (Math.hypot(pac.x - g.x, pac.y - g.y) < 15) {
        if (g.mode === 'frightened') {
          g.mode = 'eaten';
          g.lastTurnTile = '';
          eatStreak++;
          var pts = 200 * Math.pow(2, Math.min(3, eatStreak - 1));
          score += pts;
          saveHi();
          syncHud();
          popups.push({
            x: g.x,
            y: g.y,
            txt: String(pts),
            col: '#38bdf8',
            life: 1.0
          });
          SFX.eatGhost();
        } else {
          state = 'dying';
          stateTimer = 1.1;
          SFX.die();
          return;
        }
      }
    }
  }

  // ==================== 渲染 ====================
  function drawMaze() {
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, W, H);
    for (var r = 0; r < ROWS; r++) {
      for (var c = 0; c < COLS; c++) {
        var ch = maze[r][c];
        var x = c * TILE,
          y = r * TILE;
        if (ch === '#') {
          ctx.fillStyle = '#172554';
          ctx.fillRect(x + 1, y + 1, TILE - 2, TILE - 2);
          ctx.strokeStyle = '#3b82f6';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(x + 2, y + 2, TILE - 4, TILE - 4);
        } else if (ch === '-') {
          ctx.fillStyle = '#f472b6';
          ctx.fillRect(x, y + TILE / 2 - 2, TILE, 4);
        } else if (ch === '.') {
          ctx.fillStyle = '#fde68a';
          ctx.beginPath();
          ctx.arc(x + TILE / 2, y + TILE / 2, 2.5, 0, Math.PI * 2);
          ctx.fill();
        } else if (ch === 'o') {
          if (Math.floor(performance.now() / 180) % 2 === 0) {
            ctx.fillStyle = '#fef08a';
            ctx.beginPath();
            ctx.arc(x + TILE / 2, y + TILE / 2, 6.2, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
    }
  }
  function drawPacman() {
    ctx.save();
    ctx.translate(pac.x, pac.y);
    if (state === 'dying') {
      var frac = Math.max(0, stateTimer / 1.1);
      var open = (1 - frac) * Math.PI;
      ctx.fillStyle = '#facc15';
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, 9.5, -Math.PI / 2 + open, Math.PI * 1.5 - open);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
      return;
    }
    var rot = 0;
    if (pac.dir === DIRS.left) rot = Math.PI;else if (pac.dir === DIRS.up) rot = -Math.PI / 2;else if (pac.dir === DIRS.down) rot = Math.PI / 2;
    ctx.rotate(rot);
    var bite = 0.08 + Math.abs(Math.sin(pac.mouth)) * 0.58;
    ctx.fillStyle = '#facc15';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, 9.5, bite, Math.PI * 2 - bite);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
  function drawGhost(g) {
    ctx.save();
    ctx.translate(g.x, g.y);
    var bodyCol = g.col;
    var isFright = g.mode === 'frightened';
    if (isFright) {
      var flash = frightTimer < 2.0 && Math.floor(performance.now() / 160) % 2 === 0;
      bodyCol = flash ? '#f8fafc' : '#2563eb';
    }
    if (g.mode !== 'eaten') {
      ctx.fillStyle = bodyCol;
      ctx.beginPath();
      ctx.arc(0, -1, 9, Math.PI, 0);
      ctx.lineTo(9, 8.5);
      // 波浪裙边
      var wave = Math.floor(performance.now() / 130) % 2 === 0 ? 0 : 2;
      ctx.lineTo(6 - wave, 6);
      ctx.lineTo(3, 8.5);
      ctx.lineTo(0, 6);
      ctx.lineTo(-3, 8.5);
      ctx.lineTo(-6 + wave, 6);
      ctx.lineTo(-9, 8.5);
      ctx.closePath();
      ctx.fill();
    }

    // 眼睛
    if (isFright) {
      ctx.fillStyle = '#fde68a';
      ctx.fillRect(-4, -3, 2.5, 2.5);
      ctx.fillRect(1.5, -3, 2.5, 2.5);
      ctx.strokeStyle = '#fde68a';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(-5, 3);
      ctx.lineTo(-2.5, 1.5);
      ctx.lineTo(0, 3);
      ctx.lineTo(2.5, 1.5);
      ctx.lineTo(5, 3);
      ctx.stroke();
    } else {
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.ellipse(-3.5, -2, 3, 3.8, 0, 0, Math.PI * 2);
      ctx.ellipse(3.5, -2, 3, 3.8, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#1e3a8a';
      var px = g.dir.x * 1.6,
        py = g.dir.y * 1.8;
      ctx.beginPath();
      ctx.arc(-3.5 + px, -2 + py, 1.7, 0, Math.PI * 2);
      ctx.arc(3.5 + px, -2 + py, 1.7, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
  function render() {
    drawMaze();
    if (fruit) {
      ctx.font = '18px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(fruit.icon, fruit.x, fruit.y);
    }
    if (state !== 'start') {
      drawPacman();
      for (var i = 0; i < ghosts.length; i++) drawGhost(ghosts[i]);
    }
    for (var p = 0; p < popups.length; p++) {
      var pp = popups[p];
      ctx.fillStyle = pp.col;
      ctx.font = '900 14px Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(pp.txt, pp.x, pp.y);
    }
    if (state === 'ready') {
      ctx.fillStyle = '#fde047';
      ctx.font = '900 22px Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('READY!', 14 * TILE, 17.5 * TILE);
    } else if (state === 'paused') {
      ctx.fillStyle = 'rgba(0,0,0,0.68)';
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = '#fde047';
      ctx.font = '900 30px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('已暂停 (按 P 继续)', W / 2, H / 2);
    }
  }
  var lastTs = performance.now();
  function loop(ts) {
    var dt = Math.min(0.04, (ts - lastTs) / 1000);
    lastTs = ts;
    update(dt);
    render();
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);

  // ==================== 控制绑定 ====================
  function setNextDir(name) {
    if (DIRS[name]) pac.nextDir = DIRS[name];
  }
  function togglePause() {
    if (state === 'playing') {
      state = 'paused';
      pauseBtn.textContent = '▶ 继续';
    } else if (state === 'paused') {
      state = 'playing';
      pauseBtn.textContent = '⏸ 暂停';
    }
  }
  document.getElementById('startBtn').addEventListener('click', startNewGame);
  document.getElementById('retryBtn').addEventListener('click', startNewGame);
  document.getElementById('restartBtn').addEventListener('click', function () {
    startNewGame();
    this.blur();
  });
  pauseBtn.addEventListener('click', function () {
    togglePause();
    this.blur();
  });
  soundBtn.addEventListener('click', function () {
    soundOn = !soundOn;
    soundBtn.textContent = soundOn ? '🔊 音效' : '🔇 静音';
    soundBtn.classList.toggle('on', soundOn);
    this.blur();
  });
  document.querySelectorAll('.dpad button').forEach(function (b) {
    b.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      setNextDir(b.getAttribute('data-dir'));
    });
  });
  var swipeStart = null;
  canvas.addEventListener('pointerdown', function (e) {
    swipeStart = {
      x: getGamePoint(e, "clientX"),
      y: getGamePoint(e, "clientY")
    };
  });
  canvas.addEventListener('pointerup', function (e) {
    if (!swipeStart) return;
    var dx = getGamePoint(e, "clientX") - swipeStart.x,
      dy = getGamePoint(e, "clientY") - swipeStart.y;
    swipeStart = null;
    if (Math.hypot(dx, dy) < 16) return;
    if (Math.abs(dx) > Math.abs(dy)) setNextDir(dx > 0 ? 'right' : 'left');else setNextDir(dy > 0 ? 'down' : 'up');
  });
  window.addEventListener('keydown', function (e) {
    var k = e.key;
    if (k === 'ArrowUp' || k === 'w' || k === 'W') {
      e.preventDefault();
      setNextDir('up');
    } else if (k === 'ArrowDown' || k === 's' || k === 'S') {
      e.preventDefault();
      setNextDir('down');
    } else if (k === 'ArrowLeft' || k === 'a' || k === 'A') {
      e.preventDefault();
      setNextDir('left');
    } else if (k === 'ArrowRight' || k === 'd' || k === 'D') {
      e.preventDefault();
      setNextDir('right');
    } else if (k === 'p' || k === 'P') togglePause();
  });
  buildMaze();
  syncHud();
})();
env.installKeyboardBoundary()
}
