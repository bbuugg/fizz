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

  // ==================== 音效合成 ====================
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
      if (type === 'step' || type === 'push') {
        var o = audioCtx.createOscillator(),
          g = audioCtx.createGain();
        o.type = type === 'push' ? 'triangle' : 'sine';
        o.frequency.setValueAtTime(type === 'push' ? 190 : 280, now);
        o.frequency.exponentialRampToValueAtTime(type === 'push' ? 95 : 180, now + 0.05);
        g.gain.setValueAtTime(type === 'push' ? 0.14 : 0.06, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
        o.connect(g);
        g.connect(audioCtx.destination);
        o.start(now);
        o.stop(now + 0.06);
      } else if (type === 'goal') {
        var o2 = audioCtx.createOscillator(),
          g2 = audioCtx.createGain();
        o2.type = 'sine';
        o2.frequency.setValueAtTime(660, now);
        o2.frequency.setValueAtTime(880, now + 0.05);
        g2.gain.setValueAtTime(0.11, now);
        g2.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
        o2.connect(g2);
        g2.connect(audioCtx.destination);
        o2.start(now);
        o2.stop(now + 0.17);
      } else if (type === 'win') {
        [523, 659, 784, 1046].forEach(function (f, idx) {
          var o3 = audioCtx.createOscillator(),
            g3 = audioCtx.createGain();
          o3.type = 'triangle';
          o3.frequency.setValueAtTime(f, now + idx * 0.08);
          g3.gain.setValueAtTime(0.12, now + idx * 0.08);
          g3.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.08 + 0.22);
          o3.connect(g3);
          g3.connect(audioCtx.destination);
          o3.start(now + idx * 0.08);
          o3.stop(now + idx * 0.08 + 0.23);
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

  // ==================== 精选 30 道经典推箱子关卡 (XSB 标准格式，已逐关核验箱数=目标数) ====================
  var LEVELS = [
  // 1: 入门初体验 (1箱)
  ['######', '#    #', '# @$ #', '#  . #', '#    #', '######'],
  // 2: 双箱起步 (2箱)
  ['#######', '#  .  #', '#  $  #', '# .@$ #', '#     #', '#######'],
  // 3: 经典十字 (4箱)
  ['  ###  ', '  #.#  ', '  # ####', '###$ $.#', '#.$ @###', '####$#  ', '   #.#  ', '   ###  '],
  // 4: 走廊腾挪 (2箱)
  ['#######', '#     #', '# $@$ #', '#  #  #', '# . . #', '#######'],
  // 5: 转角推箱 (3箱)
  ['########', '#  .   #', '#  ##  #', '# $.$@ #', '#  $   #', '#  .   #', '########'],
  // 6: 经典微关 #1 (3箱)
  ['#######', '#..   #', '#.#$  #', '#  $@ #', '#  $  #', '#######'],
  // 7: 仓库双室 (3箱)
  ['########', '#  #   #', '# @$ $ #', '#  #$  #', '# . . .#', '########'],
  // 8: 回字腾挪 (3箱)
  ['#######', '#  .  #', '# .#. #', '#  $  #', '# $@$ #', '#     #', '#######'],
  // 9: 窄道会车 (3箱)
  ['#########', '#   #   #', '# $ @ $ #', '# # . # #', '#  .$.  #', '#       #', '#########'],
  // 10: 阶梯仓库 (4箱)
  ['########', '#  ..  #', '#  ..  #', '# $$## #', '#  $$  #', '#  @   #', '########'],
  // 11: 四角归位 (4箱)
  ['#########', '# .   . #', '#  $ $  #', '#   @   #', '#  $ $  #', '# .   . #', '#########'],
  // 12: 经典 Microban 风格 (3箱)
  ['  ##### ', '###   # ', '# $ # ##', '# #  . #', '#    # #', '## # . #', ' #@$$. #', ' #######'],
  // 13: 中柱绕行 (4箱)
  ['########', '# .  . #', '#  $$  #', '# #@#  #', '#  $$  #', '# .  . #', '########'],
  // 14: 侧翼库房 (3箱)
  ['####### ', '#     ##', '# $ $  #', '# ##.# #', '# @$.  #', '#  .   #', '########'],
  // 15: L型走廊 (4箱)
  ['  ######', '  #    #', '### $$ #', '# . $  #', '# .@$. #', '#  .   #', '########'],
  // 16: 紧致四箱 (4箱)
  ['########', '#  . . #', '# $#$# #', '#  @ $ #', '# #$ . #', '#   .  #', '########'],
  // 17: 双门仓库 (4箱)
  ['#########', '#  . .  #', '#  # #  #', '# $ @ $ #', '#  $ $  #', '#  . .  #', '#########'],
  // 18: 错位搬运 (4箱)
  ['########', '#   .  #', '# ##.# #', '# $ $. #', '# @ $  #', '#  $ . #', '########'],
  // 19: 五箱入门 (5箱)
  ['#########', '#  ...  #', '#   ..  #', '# $ $ $ #', '#  $@$  #', '#       #', '#########'],
  // 20: 经典工字 (4箱)
  ['######## ', '#  ..  # ', '# #  # ##', '#  $$$  #', '# #  #  #', '#  @ $ .#', '#    .  #', '#########'],
  // 21: 迷宫仓 (4箱)
  ['#########', '#   #   #', '# $ . $ #', '#  #.#  #', '# $ @ $ #', '#  . .  #', '#########'],
  // 22: 绕柱五箱 (5箱)
  ['#########', '# . . . #', '#  $#$  #', '# $ @ $ #', '#  #.#  #', '#   $ . #', '#########'],
  // 23: 侧厅调度 (4箱)
  ['  ###### ', '###    # ', '#  $## ##', '# . $   #', '# .#$@  #', '# . $ . #', '#########'],
  // 24: 中心集结 (5箱)
  ['#########', '#       #', '# $ . $ #', '#  .@.  #', '# $ . $ #', '#   $.  #', '#########'],
  // 25: 双翼六箱 (6箱)
  ['##########', '#  ....  #', '#   ..   #', '# $ $$ $ #', '#  $@$   #', '#        #', '##########'],
  // 26: 走廊谜题 (4箱)
  ['#########', '#  ..   #', '# #..#  #', '#  $$ # #', '# $  $  #', '#  @  # #', '#########'],
  // 27: 井字深仓 (5箱)
  ['#########', '# .   . #', '# #$$$# #', '#   @   #', '# #$#$# #', '# . . . #', '#########'],
  // 28: 阶梯六箱 (6箱)
  ['##########', '# ...    #', '# ... ## #', '#  $$$   #', '#  @ $$$ #', '#        #', '##########'],
  // 29: 对称挑战 (6箱)
  ['###########', '# .  .  . #', '#  $ # $  #', '# $  @  $ #', '#  $ # $  #', '# .  .  . #', '###########'],
  // 30: 终极仓库 (6箱)
  ['##########', '#  .  .  #', '# #$##$# #', '# . @ $ .#', '# #$..$# #', '#   $    #', '#        #', '##########']];

  // ==================== 游戏状态与存档 ====================
  var SAVE_KEY = 'onenav_sokoban_records';
  var records = {}; // { levelIndex: bestSteps }
  try {
    records = JSON.parse(localStorage.getItem(SAVE_KEY) || '{}') || {};
  } catch (e) {}
  var curLevel = 0;
  var mapH = 0,
    mapW = 0;
  var walls = [],
    goals = [],
    interior = [],
    boxes = [];
  var player = {
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    dirX: 0,
    dirY: 1,
    pushing: 0
  };
  var steps = 0,
    pushes = 0,
    levelCleared = false;
  var undoStack = [],
    redoStack = [];
  var walkQueue = [],
    walkTimer = null;
  var particles = [];
  function hasWall(x, y) {
    return y < 0 || y >= mapH || x < 0 || x >= mapW || walls[y][x];
  }
  function hasGoal(x, y) {
    return y >= 0 && y < mapH && x >= 0 && x < mapW && goals[y][x];
  }
  function boxAt(x, y) {
    for (var i = 0; i < boxes.length; i++) if (boxes[i].x === x && boxes[i].y === y) return i;
    return -1;
  }

  // 从角色位置洪水填充计算仓库内部地板（墙外留暗色背景，立体轮廓更清晰）
  function computeInterior() {
    interior = [];
    for (var y = 0; y < mapH; y++) {
      var row = [];
      for (var x = 0; x < mapW; x++) row.push(false);
      interior.push(row);
    }
    var q = [[player.x, player.y]];
    interior[player.y][player.x] = true;
    var dirs = [[0, -1], [0, 1], [-1, 0], [1, 0]];
    while (q.length) {
      var cur = q.shift();
      for (var i = 0; i < 4; i++) {
        var nx = cur[0] + dirs[i][0],
          ny = cur[1] + dirs[i][1];
        if (nx >= 0 && nx < mapW && ny >= 0 && ny < mapH && !walls[ny][nx] && !interior[ny][nx]) {
          interior[ny][nx] = true;
          q.push([nx, ny]);
        }
      }
    }
  }
  function spawnSparks(gx, gy, color, count) {
    var cx = (gx + 0.5) * tile,
      cy = (gy + 0.5) * tile;
    for (var i = 0; i < count; i++) {
      var a = Math.random() * Math.PI * 2;
      var sp = 28 + Math.random() * 82;
      particles.push({
        x: cx,
        y: cy,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - 18,
        r: 2 + Math.random() * 2.5,
        color: color,
        life: 0.48 + Math.random() * 0.22,
        maxLife: 0.7
      });
    }
  }
  function stopAutoWalk() {
    walkQueue = [];
    if (walkTimer) {
      clearTimeout(walkTimer);
      walkTimer = null;
    }
  }
  function loadLevel(idx) {
    stopAutoWalk();
    curLevel = Math.max(0, Math.min(LEVELS.length - 1, idx));
    var lines = LEVELS[curLevel];
    mapH = lines.length;
    mapW = Math.max.apply(null, lines.map(function (l) {
      return l.length;
    }));
    walls = [];
    goals = [];
    boxes = [];
    particles = [];
    for (var y = 0; y < mapH; y++) {
      var wRow = [],
        gRow = [];
      for (var x = 0; x < mapW; x++) {
        var ch = lines[y][x] || ' ';
        wRow.push(ch === '#');
        gRow.push(ch === '.' || ch === '*' || ch === '+');
        if (ch === '$' || ch === '*') boxes.push({
          x: x,
          y: y,
          vx: x,
          vy: y
        });
        if (ch === '@' || ch === '+') player = {
          x: x,
          y: y,
          vx: x,
          vy: y,
          dirX: 0,
          dirY: 1,
          pushing: 0
        };
      }
      walls.push(wRow);
      goals.push(gRow);
    }
    computeInterior();
    steps = 0;
    pushes = 0;
    levelCleared = false;
    undoStack = [];
    redoStack = [];
    document.getElementById('clearMask').classList.remove('show');
    resizeAndDraw();
    updateUI();
  }
  function isCornerDeadlock(x, y) {
    if (hasGoal(x, y)) return false;
    var u = hasWall(x, y - 1),
      d = hasWall(x, y + 1);
    var l = hasWall(x - 1, y),
      r = hasWall(x + 1, y);
    return u && l || u && r || d && l || d && r;
  }
  function tryMove(dx, dy) {
    if (levelCleared) return false;
    player.dirX = dx;
    player.dirY = dy;
    var nx = player.x + dx,
      ny = player.y + dy;
    if (hasWall(nx, ny)) {
      return false;
    }
    var bi = boxAt(nx, ny);
    if (bi >= 0) {
      var bx = nx + dx,
        by = ny + dy;
      if (hasWall(bx, by) || boxAt(bx, by) >= 0) {
        return false;
      }
      undoStack.push({
        px: player.x,
        py: player.y,
        dx: dx,
        dy: dy,
        bi: bi,
        oldBx: nx,
        oldBy: ny
      });
      redoStack = [];
      boxes[bi].x = bx;
      boxes[bi].y = by;
      player.x = nx;
      player.y = ny;
      player.pushing = 0.22;
      steps++;
      pushes++;
      if (hasGoal(bx, by)) {
        sfx('goal');
        spawnSparks(bx, by, '#4ade80', 14);
        spawnSparks(bx, by, '#fde047', 10);
      } else {
        sfx('push');
        spawnSparks(bx, by, '#d6b98c', 5);
        if (isCornerDeadlock(bx, by)) showToast('⚠️ 箱子被推入死角，可按 Z 撤回');
      }
    } else {
      undoStack.push({
        px: player.x,
        py: player.y,
        dx: dx,
        dy: dy,
        bi: -1
      });
      redoStack = [];
      player.x = nx;
      player.y = ny;
      steps++;
      sfx('step');
    }
    checkClear();
    updateUI();
    return true;
  }
  function undo() {
    stopAutoWalk();
    if (!undoStack.length) return;
    var act = undoStack.pop();
    redoStack.push(act);
    player.x = act.px;
    player.y = act.py;
    steps--;
    if (act.bi >= 0) {
      boxes[act.bi].x = act.oldBx;
      boxes[act.bi].y = act.oldBy;
      pushes--;
    }
    levelCleared = false;
    document.getElementById('clearMask').classList.remove('show');
    draw();
    updateUI();
  }
  function redo() {
    stopAutoWalk();
    if (!redoStack.length) return;
    var act = redoStack.pop();
    undoStack.push(act);
    player.x = act.px + act.dx;
    player.y = act.py + act.dy;
    player.dirX = act.dx;
    player.dirY = act.dy;
    steps++;
    if (act.bi >= 0) {
      boxes[act.bi].x = act.oldBx + act.dx;
      boxes[act.bi].y = act.oldBy + act.dy;
      pushes++;
    }
    draw();
    checkClear();
    updateUI();
  }
  function checkClear() {
    if (boxes.every(function (b) {
      return hasGoal(b.x, b.y);
    })) {
      levelCleared = true;
      stopAutoWalk();
      sfx('win');
      var prevBest = records[curLevel];
      if (!prevBest || steps < prevBest) {
        records[curLevel] = steps;
        try {
          localStorage.setItem(SAVE_KEY, JSON.stringify(records));
        } catch (e) {}
      }
      document.getElementById('clearSub').textContent = '第 ' + (curLevel + 1) + ' 关完成！用步 ' + steps + ' 步 · 推箱 ' + pushes + ' 次';
      document.getElementById('nextClearBtn').style.display = curLevel < LEVELS.length - 1 ? '' : 'none';
      document.getElementById('clearMask').classList.add('show');
    }
  }

  // ==================== 点击地板 BFS 自动寻路 ====================
  function findPath(tx, ty) {
    if (hasWall(tx, ty) || boxAt(tx, ty) >= 0) return null;
    var q = [{
      x: player.x,
      y: player.y,
      path: []
    }];
    var vis = {};
    vis[player.x + ',' + player.y] = true;
    var dirs = [[0, -1], [0, 1], [-1, 0], [1, 0]];
    while (q.length) {
      var cur = q.shift();
      if (cur.x === tx && cur.y === ty) return cur.path;
      for (var i = 0; i < 4; i++) {
        var nx = cur.x + dirs[i][0],
          ny = cur.y + dirs[i][1];
        var k = nx + ',' + ny;
        if (!vis[k] && !hasWall(nx, ny) && boxAt(nx, ny) < 0) {
          vis[k] = true;
          q.push({
            x: nx,
            y: ny,
            path: cur.path.concat([dirs[i]])
          });
        }
      }
    }
    return null;
  }
  function runWalkQueue() {
    if (!walkQueue.length || levelCleared) {
      walkTimer = null;
      return;
    }
    var step = walkQueue.shift();
    tryMove(step[0], step[1]);
    if (walkQueue.length) walkTimer = setTimeout(runWalkQueue, 55);else walkTimer = null;
  }

  // ==================== 高清 Canvas 仓库渲染 ====================
  var canvas = document.getElementById('sokoCanvas');
  var ctx = canvas.getContext('2d');
  var tile = 44,
    offX = 0,
    offY = 0;
  function resizeAndDraw() {
    var box = getGameRect(canvas.parentElement);
    var availW = Math.max(240, box.width - 24);
    var availH = Math.min(window.innerHeight * 0.6, 480);
    tile = Math.floor(Math.min(availW / mapW, availH / mapH));
    tile = Math.max(24, Math.min(54, tile));
    var cw = tile * mapW,
      ch = tile * mapH;
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.style.width = cw + 'px';
    canvas.style.height = ch + 'px';
    canvas.width = Math.round(cw * dpr);
    canvas.height = Math.round(ch * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    offX = 0;
    offY = 0;
    draw();
  }
  window.addEventListener('resize', resizeAndDraw);
  function draw(now) {
    var t = tile;
    var time = (now || performance.now()) * 0.004;

    // 1. 仓库外部暗色环境背景（与室内木地板清晰区分）
    ctx.fillStyle = '#1b1714';
    ctx.fillRect(0, 0, mapW * t, mapH * t);

    // 2. 室内木地板 + 墙体阴影 + 发光目标点
    for (var y = 0; y < mapH; y++) {
      for (var x = 0; x < mapW; x++) {
        var px = x * t,
          py = y * t;
        if (walls[y][x]) continue;
        if (!interior[y][x]) continue;

        // 温暖橡木拼接地板
        ctx.fillStyle = (x + y) % 2 === 0 ? '#e6d3b3' : '#dec7a1';
        ctx.fillRect(px, py, t, t);
        // 细微木板拼接线
        ctx.strokeStyle = 'rgba(130, 95, 55, 0.14)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(px, py + t * 0.5);
        ctx.lineTo(px + t, py + t * 0.5);
        ctx.stroke();

        // 上方墙体投射的 2.5D 环境阴影
        if (y > 0 && walls[y - 1][x]) {
          var sh = ctx.createLinearGradient(0, py, 0, py + t * 0.28);
          sh.addColorStop(0, 'rgba(30, 20, 10, 0.34)');
          sh.addColorStop(1, 'rgba(30, 20, 10, 0)');
          ctx.fillStyle = sh;
          ctx.fillRect(px, py, t, t * 0.28);
        }

        // 发光呼吸目标底座
        if (goals[y][x]) {
          var pulse = 0.5 + 0.5 * Math.sin(time * 1.4 + x + y);
          var cx = px + t / 2,
            cy = py + t / 2;
          ctx.save();
          // 外圈柔光
          var gg = ctx.createRadialGradient(cx, cy, t * 0.05, cx, cy, t * 0.42);
          gg.addColorStop(0, 'rgba(245, 158, 11,' + (0.38 + pulse * 0.18) + ')');
          gg.addColorStop(1, 'rgba(245, 158, 11, 0)');
          ctx.fillStyle = gg;
          ctx.beginPath();
          ctx.arc(cx, cy, t * 0.42, 0, Math.PI * 2);
          ctx.fill();
          // 四角定位框
          var pad = t * 0.2,
            len = t * 0.16;
          ctx.strokeStyle = '#d97706';
          ctx.lineWidth = 2;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(px + pad, py + pad + len);
          ctx.lineTo(px + pad, py + pad);
          ctx.lineTo(px + pad + len, py + pad);
          ctx.moveTo(px + t - pad - len, py + pad);
          ctx.lineTo(px + t - pad, py + pad);
          ctx.lineTo(px + t - pad, py + pad + len);
          ctx.moveTo(px + pad, py + t - pad - len);
          ctx.lineTo(px + pad, py + t - pad);
          ctx.lineTo(px + pad + len, py + t - pad);
          ctx.moveTo(px + t - pad - len, py + t - pad);
          ctx.lineTo(px + t - pad, py + t - pad);
          ctx.lineTo(px + t - pad, py + t - pad - len);
          ctx.stroke();
          // 中心菱形光徽
          var dr = t * (0.14 + pulse * 0.025);
          ctx.fillStyle = '#f59e0b';
          ctx.beginPath();
          ctx.moveTo(cx, cy - dr);
          ctx.lineTo(cx + dr, cy);
          ctx.lineTo(cx, cy + dr);
          ctx.lineTo(cx - dr, cy);
          ctx.closePath();
          ctx.fill();
          ctx.fillStyle = '#fef08a';
          ctx.beginPath();
          ctx.arc(cx, cy, dr * 0.35, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }
    }

    // 3. 2.5D 立体砖石墙（错缝砖纹 + 顶面高光 + 正面立边）
    for (var wy = 0; wy < mapH; wy++) {
      for (var wx = 0; wx < mapW; wx++) {
        if (!walls[wy][wx]) continue;
        var wpx = wx * t,
          wpy = wy * t;
        var exposedBottom = wy + 1 < mapH && !walls[wy + 1][wx];
        var topH = exposedBottom ? Math.round(t * 0.72) : t;

        // 墙顶面
        var wg = ctx.createLinearGradient(wpx, wpy, wpx, wpy + topH);
        wg.addColorStop(0, '#8d7362');
        wg.addColorStop(1, '#6f5849');
        ctx.fillStyle = wg;
        ctx.fillRect(wpx, wpy, t, topH);

        // 错缝石砖纹理
        ctx.strokeStyle = 'rgba(42, 30, 22, 0.38)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(wpx, wpy + topH * 0.5);
        ctx.lineTo(wpx + t, wpy + topH * 0.5);
        ctx.moveTo(wpx + t * 0.5, wpy);
        ctx.lineTo(wpx + t * 0.5, wpy + topH * 0.5);
        ctx.moveTo(wpx + t * 0.25, wpy + topH * 0.5);
        ctx.lineTo(wpx + t * 0.25, wpy + topH);
        ctx.moveTo(wpx + t * 0.75, wpy + topH * 0.5);
        ctx.lineTo(wpx + t * 0.75, wpy + topH);
        ctx.stroke();

        // 顶部边缘高光
        if (wy === 0 || !walls[wy - 1][wx]) {
          ctx.fillStyle = 'rgba(255, 238, 220, 0.24)';
          ctx.fillRect(wpx, wpy, t, 2.5);
        }
        // 暴露底部的 2.5D 立体前壁
        if (exposedBottom) {
          ctx.fillStyle = '#4a392e';
          ctx.fillRect(wpx, wpy + topH, t, t - topH);
          ctx.fillStyle = '#33261e';
          ctx.fillRect(wpx, wpy + t - 2.5, t, 2.5);
        }
      }
    }

    // 4. 3D 精致木箱 / 归位翡翠宝箱
    boxes.forEach(function (b) {
      var px = b.vx * t + 3.5,
        py = b.vy * t + 3.5,
        s = t - 7;
      var onGoal = hasGoal(b.x, b.y);
      ctx.save();
      // 地面投影
      ctx.fillStyle = 'rgba(20, 12, 5, 0.28)';
      ctx.beginPath();
      ctx.roundRect(px + 2, py + 4, s, s, 5);
      ctx.fill();

      // 箱体渐变
      var bg = ctx.createLinearGradient(px, py, px, py + s);
      if (onGoal) {
        bg.addColorStop(0, '#4ade80');
        bg.addColorStop(0.5, '#16a34a');
        bg.addColorStop(1, '#14532d');
      } else {
        bg.addColorStop(0, '#f59e0b');
        bg.addColorStop(0.5, '#c2782e');
        bg.addColorStop(1, '#854d0e');
      }
      ctx.fillStyle = bg;
      ctx.beginPath();
      ctx.roundRect(px, py, s, s, 5);
      ctx.fill();
      ctx.strokeStyle = onGoal ? '#052e16' : '#5c2e0a';
      ctx.lineWidth = 1.8;
      ctx.stroke();

      // 内凹木板框 + 交叉加强梁
      var ip = Math.max(3, s * 0.14);
      ctx.fillStyle = onGoal ? 'rgba(220, 252, 231, 0.22)' : 'rgba(254, 243, 199, 0.22)';
      ctx.beginPath();
      ctx.roundRect(px + ip, py + ip, s - ip * 2, s - ip * 2, 3);
      ctx.fill();
      ctx.strokeStyle = onGoal ? 'rgba(255,255,255,0.45)' : 'rgba(120, 53, 15, 0.45)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(px + ip + 1, py + ip + 1);
      ctx.lineTo(px + s - ip - 1, py + s - ip - 1);
      ctx.moveTo(px + s - ip - 1, py + ip + 1);
      ctx.lineTo(px + ip + 1, py + s - ip - 1);
      ctx.stroke();

      // 四角金属铆钉
      ctx.fillStyle = onGoal ? '#fef08a' : '#fef3c7';
      var rv = 1.6;
      [[px + 4.5, py + 4.5], [px + s - 4.5, py + 4.5], [px + 4.5, py + s - 4.5], [px + s - 4.5, py + s - 4.5]].forEach(function (pt) {
        ctx.beginPath();
        ctx.arc(pt[0], pt[1], rv, 0, Math.PI * 2);
        ctx.fill();
      });

      // 归位发光对勾徽章
      if (onGoal) {
        ctx.fillStyle = 'rgba(20, 83, 45, 0.72)';
        ctx.beginPath();
        ctx.arc(px + s / 2, py + s / 2, s * 0.26, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#fef08a';
        ctx.lineWidth = 2.4;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(px + s * 0.36, py + s * 0.51);
        ctx.lineTo(px + s * 0.47, py + s * 0.62);
        ctx.lineTo(px + s * 0.66, py + s * 0.39);
        ctx.stroke();
      }
      ctx.restore();
    });

    // 5. 精致 3/4 视角 Q 版小人（小红帽/黄安全帽 + 蓝背带裤 + 腮红高光大眼 + 迈步动画）
    var cx = (player.vx + 0.5) * t;
    var cy = (player.vy + 0.5) * t;
    var moving = Math.hypot(player.x - player.vx, player.y - player.vy) > 0.04;
    var stride = moving ? Math.sin(time * 9) * (t * 0.06) : 0;
    var bob = moving ? -Math.abs(Math.sin(time * 9)) * (t * 0.06) : Math.sin(time * 1.8) * (t * 0.02);
    var facingUp = player.dirY === -1;
    var faceShiftX = player.dirX * (t * 0.08);
    var pushLeanX = player.pushing > 0 ? player.dirX * (t * 0.08) : 0;
    var pushLeanY = player.pushing > 0 ? player.dirY * (t * 0.06) : 0;
    ctx.save();
    ctx.translate(cx + pushLeanX, cy + pushLeanY);

    // 脚底椭圆阴影
    ctx.fillStyle = 'rgba(20, 12, 5, 0.34)';
    ctx.beginPath();
    ctx.ellipse(0, t * 0.36, t * 0.27, t * 0.11, 0, 0, Math.PI * 2);
    ctx.fill();

    // 小皮鞋（随迈步微动）
    ctx.fillStyle = '#5c3317';
    ctx.strokeStyle = '#2d1608';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.ellipse(-t * 0.11, t * 0.31 + stride, t * 0.095, t * 0.065, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(t * 0.11, t * 0.31 - stride, t * 0.095, t * 0.065, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // 身体：红色T恤 + 经典蓝色工装背带裤
    ctx.translate(0, bob);
    ctx.fillStyle = '#ef4444';
    ctx.strokeStyle = '#7f1d1d';
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.roundRect(-t * 0.2, t * 0.03, t * 0.4, t * 0.26, t * 0.09);
    ctx.fill();
    ctx.stroke();

    // 蓝色背带裤下半与背带
    ctx.fillStyle = '#2563eb';
    ctx.beginPath();
    ctx.roundRect(-t * 0.19, t * 0.13, t * 0.38, t * 0.16, [0, 0, t * 0.08, t * 0.08]);
    ctx.fill();
    ctx.fillRect(-t * 0.13, t * 0.04, t * 0.06, t * 0.11);
    ctx.fillRect(t * 0.07, t * 0.04, t * 0.06, t * 0.11);
    // 两颗金色小纽扣
    if (!facingUp) {
      ctx.fillStyle = '#fde047';
      ctx.beginPath();
      ctx.arc(-t * 0.1, t * 0.15, t * 0.024, 0, Math.PI * 2);
      ctx.arc(t * 0.1, t * 0.15, t * 0.024, 0, Math.PI * 2);
      ctx.fill();
    }

    // 两侧可爱白手套小手（推箱时向前伸出）
    var handDx = player.pushing > 0 ? player.dirX * t * 0.14 : 0;
    var handDy = player.pushing > 0 ? player.dirY * t * 0.1 : 0;
    ctx.fillStyle = '#fff7ed';
    ctx.strokeStyle = '#9a3412';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(-t * 0.23 + handDx, t * 0.14 + handDy, t * 0.075, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(t * 0.23 + handDx, t * 0.14 + handDy, t * 0.075, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // 圆润 Q 版大头
    var headY = -t * 0.13;
    var headR = t * 0.25;
    ctx.fillStyle = '#ffe0bd';
    ctx.strokeStyle = '#b45309';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(0, headY, headR, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    if (facingUp) {
      // 背面朝上：显示棕色短发后脑勺
      ctx.fillStyle = '#78350f';
      ctx.beginPath();
      ctx.arc(0, headY + t * 0.01, headR * 0.94, 0, Math.PI * 2);
      ctx.fill();
    } else {
      // 额前可爱棕色刘海
      ctx.fillStyle = '#78350f';
      ctx.beginPath();
      ctx.arc(0, headY - headR * 0.15, headR * 0.95, Math.PI * 1.05, Math.PI * -0.05);
      ctx.fill();

      // 灵动大眼 + 白色高光点 + 粉红腮红
      var eyeY = headY + t * 0.025;
      var eyeSpread = t * 0.095;
      ctx.fillStyle = '#1e293b';
      ctx.beginPath();
      ctx.ellipse(-eyeSpread + faceShiftX, eyeY, t * 0.036, t * 0.048, 0, 0, Math.PI * 2);
      ctx.ellipse(eyeSpread + faceShiftX, eyeY, t * 0.036, t * 0.048, 0, 0, Math.PI * 2);
      ctx.fill();
      // 眼睛高光
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(-eyeSpread + faceShiftX - t * 0.012, eyeY - t * 0.016, t * 0.015, 0, Math.PI * 2);
      ctx.arc(eyeSpread + faceShiftX - t * 0.012, eyeY - t * 0.016, t * 0.015, 0, Math.PI * 2);
      ctx.fill();
      // 软萌腮红
      ctx.fillStyle = 'rgba(251, 113, 133, 0.45)';
      ctx.beginPath();
      ctx.ellipse(-eyeSpread - t * 0.04 + faceShiftX, eyeY + t * 0.055, t * 0.045, t * 0.025, 0, 0, Math.PI * 2);
      ctx.ellipse(eyeSpread + t * 0.04 + faceShiftX, eyeY + t * 0.055, t * 0.045, t * 0.025, 0, 0, Math.PI * 2);
      ctx.fill();
      // 小微笑嘴
      ctx.strokeStyle = '#9a3412';
      ctx.lineWidth = 1.2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(faceShiftX, eyeY + t * 0.06, t * 0.038, 0.15 * Math.PI, 0.85 * Math.PI);
      ctx.stroke();
    }

    // 标志性明黄小安全帽（带帽檐与高光）
    var hatY = headY - t * 0.07;
    ctx.fillStyle = '#facc15';
    ctx.strokeStyle = '#a16207';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(0, hatY, headR * 1.02, Math.PI, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // 帽檐（随左右朝向偏转）
    ctx.fillStyle = '#eab308';
    ctx.beginPath();
    ctx.roundRect(-headR * 1.12 + faceShiftX * 0.7, hatY - t * 0.03, headR * 2.24, t * 0.075, t * 0.04);
    ctx.fill();
    ctx.stroke();
    // 安全帽顶部高光
    ctx.fillStyle = 'rgba(255, 255, 255, 0.65)';
    ctx.beginPath();
    ctx.ellipse(-t * 0.08, hatY - t * 0.13, t * 0.07, t * 0.032, -0.35, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // 6. 归位星光与推箱尘埃粒子
    for (var i = 0; i < particles.length; i++) {
      var pt = particles[i];
      ctx.save();
      ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife);
      ctx.fillStyle = pt.color;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, pt.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  // 60fps 丝滑缓动动画与粒子循环
  var lastAnimTs = performance.now();
  function animLoop(ts) {
    var dt = Math.min(0.05, (ts - lastAnimTs) / 1000);
    lastAnimTs = ts;
    var lerp = Math.min(1, dt * 24);
    player.vx += (player.x - player.vx) * lerp;
    player.vy += (player.y - player.vy) * lerp;
    if (Math.abs(player.x - player.vx) < 0.01) player.vx = player.x;
    if (Math.abs(player.y - player.vy) < 0.01) player.vy = player.y;
    if (player.pushing > 0) player.pushing = Math.max(0, player.pushing - dt);
    for (var b = 0; b < boxes.length; b++) {
      boxes[b].vx += (boxes[b].x - boxes[b].vx) * lerp;
      boxes[b].vy += (boxes[b].y - boxes[b].vy) * lerp;
      if (Math.abs(boxes[b].x - boxes[b].vx) < 0.01) boxes[b].vx = boxes[b].x;
      if (Math.abs(boxes[b].y - boxes[b].vy) < 0.01) boxes[b].vy = boxes[b].y;
    }
    for (var p = particles.length - 1; p >= 0; p--) {
      var pt = particles[p];
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.vy += 140 * dt;
      pt.life -= dt;
      if (pt.life <= 0) particles.splice(p, 1);
    }
    if (mapW > 0 && mapH > 0) draw(ts);
    requestAnimationFrame(animLoop);
  }
  requestAnimationFrame(animLoop);

  // ==================== UI 与输入 ====================
  function updateUI() {
    var onGoalCnt = boxes.filter(function (b) {
      return hasGoal(b.x, b.y);
    }).length;
    document.getElementById('goalPill').textContent = '📦 ' + onGoalCnt + ' / ' + boxes.length;
    document.getElementById('lvlTitle').textContent = '第 ' + (curLevel + 1) + ' 关 / ' + LEVELS.length;
    document.getElementById('stepVal').textContent = steps;
    document.getElementById('pushVal').textContent = pushes;
    document.getElementById('bestVal').textContent = records[curLevel] ? records[curLevel] + '步' : '-';
    document.getElementById('prevBtn').disabled = curLevel <= 0;
    document.getElementById('nextBtn').disabled = curLevel >= LEVELS.length - 1;
    document.getElementById('undoBtn').disabled = undoStack.length === 0;
    document.getElementById('redoBtn').disabled = redoStack.length === 0;
    var doneCnt = Object.keys(records).length;
    document.getElementById('progressTxt').textContent = '已通关 ' + doneCnt + ' / ' + LEVELS.length;
    var gridEl = document.getElementById('lvlGrid');
    gridEl.innerHTML = '';
    for (var i = 0; i < LEVELS.length; i++) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'lvl-cell' + (i === curLevel ? ' cur' : '') + (records[i] ? ' done' : '');
      btn.textContent = i + 1;
      btn.dataset.lvl = i;
      gridEl.appendChild(btn);
    }
  }
  document.getElementById('lvlGrid').addEventListener('click', function (e) {
    var btn = e.target.closest('.lvl-cell');
    if (btn) loadLevel(+btn.dataset.lvl);
  });
  document.getElementById('prevBtn').addEventListener('click', function () {
    if (curLevel > 0) loadLevel(curLevel - 1);
  });
  document.getElementById('nextBtn').addEventListener('click', function () {
    if (curLevel < LEVELS.length - 1) loadLevel(curLevel + 1);
  });
  document.getElementById('jumpNextBtn').addEventListener('click', function () {
    loadLevel((curLevel + 1) % LEVELS.length);
  });
  document.getElementById('nextClearBtn').addEventListener('click', function () {
    loadLevel(curLevel + 1);
  });
  document.getElementById('replayClearBtn').addEventListener('click', function () {
    loadLevel(curLevel);
  });
  document.getElementById('resetBtn').addEventListener('click', function () {
    loadLevel(curLevel);
  });
  document.getElementById('undoBtn').addEventListener('click', undo);
  document.getElementById('redoBtn').addEventListener('click', redo);
  document.querySelectorAll('.d-btn').forEach(function (btn) {
    btn.addEventListener('click', function () {
      stopAutoWalk();
      var p = btn.getAttribute('data-dir').split(',');
      tryMove(+p[0], +p[1]);
    });
  });
  document.addEventListener('keydown', function (e) {
    if (levelCleared && (e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'Space')) {
      e.preventDefault();
      if (curLevel < LEVELS.length - 1) loadLevel(curLevel + 1);else loadLevel(0);
      return;
    }
    if (e.code === 'ArrowUp' || e.code === 'KeyW') {
      e.preventDefault();
      stopAutoWalk();
      tryMove(0, -1);
    } else if (e.code === 'ArrowDown' || e.code === 'KeyS') {
      e.preventDefault();
      stopAutoWalk();
      tryMove(0, 1);
    } else if (e.code === 'ArrowLeft' || e.code === 'KeyA') {
      e.preventDefault();
      stopAutoWalk();
      tryMove(-1, 0);
    } else if (e.code === 'ArrowRight' || e.code === 'KeyD') {
      e.preventDefault();
      stopAutoWalk();
      tryMove(1, 0);
    } else if (e.code === 'KeyZ' || e.code === 'Backspace') {
      e.preventDefault();
      undo();
    } else if (e.code === 'KeyY') {
      e.preventDefault();
      redo();
    } else if (e.code === 'KeyR') {
      e.preventDefault();
      loadLevel(curLevel);
    }
  });

  // 点击地板自动寻路 / 点击相邻箱子推动 + 触屏滑动
  var touchStart = null;
  canvas.addEventListener('pointerdown', function (e) {
    touchStart = {
      x: getGamePoint(e, "clientX"),
      y: getGamePoint(e, "clientY")
    };
  });
  canvas.addEventListener('pointerup', function (e) {
    if (!touchStart || levelCleared) return;
    var dx = getGamePoint(e, "clientX") - touchStart.x,
      dy = getGamePoint(e, "clientY") - touchStart.y;
    touchStart = null;
    if (Math.hypot(dx, dy) > 26) {
      stopAutoWalk();
      if (Math.abs(dx) > Math.abs(dy)) tryMove(dx > 0 ? 1 : -1, 0);else tryMove(0, dy > 0 ? 1 : -1);
      return;
    }
    var rect = getGameRect(canvas);
    var tx = Math.floor((getGamePoint(e, "clientX") - rect.left) / tile);
    var ty = Math.floor((getGamePoint(e, "clientY") - rect.top) / tile);
    if (Math.abs(tx - player.x) + Math.abs(ty - player.y) === 1) {
      stopAutoWalk();
      tryMove(tx - player.x, ty - player.y);
    } else {
      var path = findPath(tx, ty);
      if (path && path.length) {
        stopAutoWalk();
        walkQueue = path;
        runWalkQueue();
      }
    }
  });
  loadLevel(0);
})();
env.installKeyboardBoundary()
}
