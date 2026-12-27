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

  var W = 480,
    H = 640;
  var R = 20;
  var DIAM = R * 2;
  var ROW_H = Math.round(R * Math.sqrt(3)); // ~35px
  var EVEN_COLS = 11; // 11 * 40 = 440, leftPad = 20
  var ODD_COLS = 10;
  var LEFT_PAD = 20;
  var SHOOT_X = W / 2,
    SHOOT_Y = H - 56;
  var DANGER_Y = H - 118;
  var HI_KEY = 'onenav_bubble_hi';

  // 6 种高对比亮泽泡泡色 + 6=彩虹万能泡泡
  var COLORS = [{
    name: '红',
    main: '#ef4444',
    light: '#fca5a5',
    dark: '#991b1b'
  }, {
    name: '蓝',
    main: '#3b82f6',
    light: '#93c5fd',
    dark: '#1e3a8a'
  }, {
    name: '绿',
    main: '#22c55e',
    light: '#86efac',
    dark: '#14532d'
  }, {
    name: '黄',
    main: '#eab308',
    light: '#fef08a',
    dark: '#713f12'
  }, {
    name: '紫',
    main: '#a855f7',
    light: '#d8b4fe',
    dark: '#581c87'
  }, {
    name: '青',
    main: '#06b6d4',
    light: '#a5f3fc',
    dark: '#164e63'
  }];
  var RAINBOW = 99;
  var canvas = document.getElementById('gameCanvas');
  var ctx = canvas.getContext('2d');
  var startOverlay = document.getElementById('startOverlay');
  var overOverlay = document.getElementById('overOverlay');
  var scoreEl = document.getElementById('scoreEl');
  var hiEl = document.getElementById('hiEl');
  var levelEl = document.getElementById('levelEl');
  var dropEl = document.getElementById('dropEl');
  var soundBtn = document.getElementById('soundBtn');

  // ==================== 音效引擎 ====================
  var soundOn = true,
    audioCtx = null;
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
    o.type = t || 'sine';
    o.frequency.setValueAtTime(f, now);
    if (endF) o.frequency.exponentialRampToValueAtTime(endF, now + d);
    g.gain.setValueAtTime(v || 0.09, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + d);
    o.connect(g);
    g.connect(ac.destination);
    o.start(now);
    o.stop(now + d);
  }
  var SFX = {
    shoot: function () {
      tone(340, 0.09, 'triangle', 0.12, 620);
    },
    bounce: function () {
      tone(480, 0.04, 'sine', 0.07);
    },
    snap: function () {
      tone(240, 0.05, 'sine', 0.09, 180);
    },
    pop: function (n) {
      for (var i = 0; i < Math.min(n, 6); i++) {
        (function (idx) {
          setTimeout(function () {
            tone(520 + idx * 95, 0.08, 'sine', 0.11, 860 + idx * 80);
          }, idx * 35);
        })(i);
      }
    },
    drop: function () {
      tone(680, 0.16, 'triangle', 0.12, 1180);
    },
    swap: function () {
      tone(420, 0.05, 'sine', 0.07, 540);
    },
    ceiling: function () {
      tone(130, 0.16, 'sawtooth', 0.1, 80);
    },
    clear: function () {
      [523, 659, 784, 1046].forEach(function (f, i) {
        setTimeout(function () {
          tone(f, 0.14, 'triangle', 0.12);
        }, i * 80);
      });
    },
    over: function () {
      [360, 300, 240].forEach(function (f, i) {
        setTimeout(function () {
          tone(f, 0.18, 'sawtooth', 0.1);
        }, i * 130);
      });
    }
  };

  // ==================== 网格工具 ====================
  var grid = []; // grid[r][c] = colorIndex | RAINBOW | -1
  var ceilingOffsetY = 24;
  var rowParityOffset = 0; // 顶部压顶时保持奇偶交替不变

  function isOddRow(r) {
    return (r + rowParityOffset & 1) === 1;
  }
  function colsForRow(r) {
    return isOddRow(r) ? ODD_COLS : EVEN_COLS;
  }
  function cellCenter(r, c) {
    var x = LEFT_PAD + R + c * DIAM + (isOddRow(r) ? R : 0);
    var y = ceilingOffsetY + R + r * ROW_H;
    return {
      x: x,
      y: y
    };
  }
  function neighbors(r, c) {
    var odd = isOddRow(r);
    var dirs = odd ? [[0, -1], [0, 1], [-1, 0], [-1, 1], [1, 0], [1, 1]] : [[0, -1], [0, 1], [-1, -1], [-1, 0], [1, -1], [1, 0]];
    var res = [];
    for (var i = 0; i < dirs.length; i++) {
      var nr = r + dirs[i][0],
        nc = c + dirs[i][1];
      if (nr >= 0 && nr < grid.length && nc >= 0 && nc < colsForRow(nr)) {
        res.push([nr, nc]);
      }
    }
    return res;
  }
  function ensureRow(r) {
    while (grid.length <= r) {
      var cols = colsForRow(grid.length);
      var row = [];
      for (var c = 0; c < cols; c++) row.push(-1);
      grid.push(row);
    }
  }

  // ==================== 游戏状态 ====================
  var state = 'start'; // start | playing | gameover
  var score = 0;
  var hiScore = 0;
  try {
    hiScore = parseInt(localStorage.getItem(HI_KEY) || '0', 10) || 0;
  } catch (e) {}
  var level = 1;
  var aimAngle = -Math.PI / 2;
  var curColor = 0;
  var nextColor = 1;
  var bullet = null; // { x, y, vx, vy, color }
  var shotsUntilDrop = 6;
  var fallingBubbles = []; // 连锁掉落的泡泡
  var particles = [];
  var popups = [];
  var banner = null;
  var keys = {
    left: false,
    right: false
  };
  function saveHi() {
    if (score > hiScore) {
      hiScore = score;
      try {
        localStorage.setItem(HI_KEY, String(hiScore));
      } catch (e) {}
    }
  }
  function activeColorsOnBoard() {
    var set = {};
    for (var r = 0; r < grid.length; r++) {
      for (var c = 0; c < grid[r].length; c++) {
        var v = grid[r][c];
        if (v >= 0 && v < COLORS.length) set[v] = true;
      }
    }
    var arr = Object.keys(set).map(Number);
    return arr.length ? arr : [0, 1, 2, 3];
  }
  function pickNextColor() {
    if (Math.random() < 0.08) return RAINBOW;
    var avail = activeColorsOnBoard();
    return avail[Math.floor(Math.random() * avail.length)];
  }
  function loadLevel(lv) {
    level = lv;
    grid = [];
    ceilingOffsetY = 24;
    rowParityOffset = 0;
    bullet = null;
    fallingBubbles = [];
    shotsUntilDrop = Math.max(4, 7 - Math.floor((lv - 1) / 2));
    var numColors = Math.min(COLORS.length, 4 + Math.floor((lv - 1) / 2));
    var initRows = Math.min(7, 4 + Math.floor(lv / 2));
    for (var r = 0; r < initRows; r++) {
      ensureRow(r);
      var cols = colsForRow(r);
      for (var c = 0; c < cols; c++) {
        // 关卡造型：对称聚类更容易打出爽快连锁
        var col;
        if (lv % 3 === 1) {
          col = Math.floor((c + r) / 2) % numColors;
        } else if (lv % 3 === 2) {
          if (r >= 2 && (c === 0 || c === cols - 1)) {
            grid[r][c] = -1;
            continue;
          }
          col = (Math.abs(c - Math.floor(cols / 2)) + r) % numColors;
        } else {
          col = Math.floor(Math.random() * numColors);
        }
        grid[r][c] = col;
      }
    }
    curColor = pickNextColor();
    nextColor = pickNextColor();
    banner = {
      text: '第 ' + lv + ' 关',
      sub: '清空泡泡或连锁掉落赚高分！',
      timer: 1.5
    };
    syncHud();
  }
  function startNewGame() {
    score = 0;
    particles = [];
    popups = [];
    startOverlay.classList.remove('show');
    overOverlay.classList.remove('show');
    state = 'playing';
    loadLevel(1);
  }
  function syncHud() {
    scoreEl.textContent = score;
    hiEl.textContent = hiScore;
    levelEl.textContent = '第 ' + level + ' 关';
    dropEl.textContent = shotsUntilDrop;
  }
  function addParticles(x, y, col, n) {
    for (var i = 0; i < n; i++) {
      var a = Math.random() * Math.PI * 2;
      var sp = 50 + Math.random() * 160;
      particles.push({
        x: x,
        y: y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        r: 3 + Math.random() * 3.5,
        col: col,
        life: 0.45,
        maxLife: 0.45
      });
    }
  }
  function addPopup(x, y, txt, col) {
    popups.push({
      x: x,
      y: y,
      txt: txt,
      col: col || '#fde047',
      life: 1.2
    });
  }
  function shoot() {
    if (state !== 'playing' || bullet) return;
    var speed = 780;
    bullet = {
      x: SHOOT_X,
      y: SHOOT_Y,
      vx: Math.cos(aimAngle) * speed,
      vy: Math.sin(aimAngle) * speed,
      color: curColor
    };
    curColor = nextColor;
    nextColor = pickNextColor();
    SFX.shoot();
  }
  function swapBubbles() {
    if (state !== 'playing' || bullet) return;
    var tmp = curColor;
    curColor = nextColor;
    nextColor = tmp;
    SFX.swap();
  }
  function snapBullet() {
    var bestR = 0,
      bestC = 0,
      bestDist = 1e9;
    var maxRow = Math.max(grid.length + 1, 16);
    for (var r = 0; r < maxRow; r++) {
      var cols = colsForRow(r);
      for (var c = 0; c < cols; c++) {
        if (r < grid.length && grid[r][c] !== -1) continue;
        var pos = cellCenter(r, c);
        var d = Math.hypot(bullet.x - pos.x, bullet.y - pos.y);
        if (d < bestDist) {
          bestDist = d;
          bestR = r;
          bestC = c;
        }
      }
    }
    ensureRow(bestR);
    var placedColor = bullet.color;
    grid[bestR][bestC] = placedColor;
    var snapPos = cellCenter(bestR, bestC);
    bullet = null;

    // 1. 查找同色连通块（若为彩虹泡泡，则匹配相邻中数量最多的颜色）
    var targetColors = [];
    if (placedColor === RAINBOW) {
      var nb = neighbors(bestR, bestC);
      var seen = {};
      nb.forEach(function (n) {
        var v = grid[n[0]][n[1]];
        if (v >= 0 && v < COLORS.length && !seen[v]) {
          seen[v] = true;
          targetColors.push(v);
        }
      });
    } else {
      targetColors = [placedColor];
    }
    var matched = [];
    var visited = {};
    function bfsColor(startR, startC, matchCol) {
      var q = [[startR, startC]];
      var comp = [];
      var localVis = {};
      localVis[startR + ',' + startC] = true;
      while (q.length) {
        var cur = q.shift();
        comp.push(cur);
        var nbs = neighbors(cur[0], cur[1]);
        for (var i = 0; i < nbs.length; i++) {
          var nr = nbs[i][0],
            nc = nbs[i][1];
          var key = nr + ',' + nc;
          if (localVis[key]) continue;
          var v = grid[nr][nc];
          if (v === matchCol || v === RAINBOW) {
            localVis[key] = true;
            q.push([nr, nc]);
          }
        }
      }
      return comp;
    }
    if (placedColor === RAINBOW) {
      // 彩虹泡泡可同时消除所有相邻 >=2 的同色群
      var toPopMap = {};
      toPopMap[bestR + ',' + bestC] = [bestR, bestC];
      targetColors.forEach(function (tc) {
        var comp = bfsColor(bestR, bestC, tc);
        if (comp.length >= 3) {
          comp.forEach(function (cell) {
            toPopMap[cell[0] + ',' + cell[1]] = cell;
          });
        }
      });
      var keysArr = Object.keys(toPopMap);
      if (keysArr.length >= 3) {
        matched = keysArr.map(function (k) {
          return toPopMap[k];
        });
      }
    } else {
      var comp = bfsColor(bestR, bestC, placedColor);
      if (comp.length >= 3) matched = comp;
    }
    var poppedAny = false;
    if (matched.length >= 3) {
      poppedAny = true;
      matched.forEach(function (cell) {
        var colVal = grid[cell[0]][cell[1]];
        var pos = cellCenter(cell[0], cell[1]);
        var colHex = colVal === RAINBOW ? '#f472b6' : COLORS[colVal].main;
        addParticles(pos.x, pos.y, colHex, 9);
        grid[cell[0]][cell[1]] = -1;
      });
      var popPts = matched.length * 30;
      score += popPts;
      SFX.pop(matched.length);
      addPopup(snapPos.x, snapPos.y, '+' + popPts, '#fde047');

      // 2. 悬空泡泡检测（从第 0 行 BFS 标记所有与顶部相连的泡泡）
      var anchored = {};
      var q2 = [];
      if (grid.length > 0) {
        for (var c0 = 0; c0 < grid[0].length; c0++) {
          if (grid[0][c0] !== -1) {
            anchored['0,' + c0] = true;
            q2.push([0, c0]);
          }
        }
      }
      while (q2.length) {
        var p = q2.shift();
        var nbs2 = neighbors(p[0], p[1]);
        for (var k = 0; k < nbs2.length; k++) {
          var r2 = nbs2[k][0],
            c2 = nbs2[k][1];
          var k2 = r2 + ',' + c2;
          if (!anchored[k2] && grid[r2][c2] !== -1) {
            anchored[k2] = true;
            q2.push([r2, c2]);
          }
        }
      }

      // 收集所有未锚定（悬空）的泡泡 -> 连锁掉落！
      var droppedCount = 0;
      for (var r3 = 0; r3 < grid.length; r3++) {
        for (var c3 = 0; c3 < grid[r3].length; c3++) {
          if (grid[r3][c3] !== -1 && !anchored[r3 + ',' + c3]) {
            var fPos = cellCenter(r3, c3);
            fallingBubbles.push({
              x: fPos.x,
              y: fPos.y,
              vx: (Math.random() - 0.5) * 140,
              vy: -70 - Math.random() * 90,
              color: grid[r3][c3]
            });
            grid[r3][c3] = -1;
            droppedCount++;
          }
        }
      }
      if (droppedCount > 0) {
        var dropBonus = droppedCount * 60 + (droppedCount >= 5 ? 200 : 0);
        score += dropBonus;
        SFX.drop();
        addPopup(W / 2, Math.max(120, snapPos.y + 24), '连锁掉落 ×' + droppedCount + '  +' + dropBonus, '#67e8f9');
      }
    } else {
      SFX.snap();
      shotsUntilDrop--;
      if (shotsUntilDrop <= 0) {
        // 顶部下压一格
        ceilingOffsetY += ROW_H;
        shotsUntilDrop = Math.max(4, 7 - Math.floor((level - 1) / 2));
        SFX.ceiling();
      }
    }
    saveHi();

    // 清理末尾空行
    while (grid.length > 0 && grid[grid.length - 1].every(function (v) {
      return v === -1;
    })) {
      grid.pop();
    }

    // 3. 过关检测（场上泡泡全清空）
    if (grid.length === 0) {
      SFX.clear();
      score += 500 + level * 150;
      saveHi();
      loadLevel(level + 1);
      return;
    }

    // 若当前球颜色已不存在于场上，自动刷新为有效色
    var avail = activeColorsOnBoard();
    if (curColor !== RAINBOW && avail.indexOf(curColor) === -1) curColor = pickNextColor();
    if (nextColor !== RAINBOW && avail.indexOf(nextColor) === -1) nextColor = pickNextColor();

    // 4. 触底失败检测
    for (var r4 = 0; r4 < grid.length; r4++) {
      for (var c4 = 0; c4 < grid[r4].length; c4++) {
        if (grid[r4][c4] !== -1 && cellCenter(r4, c4).y + R >= DANGER_Y) {
          state = 'gameover';
          SFX.over();
          document.getElementById('overTitle').textContent = '泡泡触底啦！';
          document.getElementById('overDesc').textContent = '本局得分 ' + score + ' · 历史最高 ' + hiScore + ' · 到达第 ' + level + ' 关';
          overOverlay.classList.add('show');
          syncHud();
          return;
        }
      }
    }
    syncHud();
  }
  function update(dt) {
    if (banner) {
      banner.timer -= dt;
      if (banner.timer <= 0) banner = null;
    }
    for (var i = fallingBubbles.length - 1; i >= 0; i--) {
      var fb = fallingBubbles[i];
      fb.x += fb.vx * dt;
      fb.y += fb.vy * dt;
      fb.vy += 820 * dt;
      if (fb.y > H + 40) fallingBubbles.splice(i, 1);
    }
    for (var p = particles.length - 1; p >= 0; p--) {
      var pt = particles[p];
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.life -= dt;
      if (pt.life <= 0) particles.splice(p, 1);
    }
    for (var f = popups.length - 1; f >= 0; f--) {
      popups[f].y -= 36 * dt;
      popups[f].life -= dt;
      if (popups[f].life <= 0) popups.splice(f, 1);
    }
    if (state !== 'playing') return;
    if (keys.left) aimAngle = Math.max(-Math.PI + 0.16, aimAngle - 1.7 * dt);
    if (keys.right) aimAngle = Math.min(-0.16, aimAngle + 1.7 * dt);
    if (bullet) {
      // 分步推进防止高速穿泡
      var subSteps = 3;
      var sdt = dt / subSteps;
      for (var s = 0; s < subSteps; s++) {
        bullet.x += bullet.vx * sdt;
        bullet.y += bullet.vy * sdt;
        if (bullet.x - R < LEFT_PAD) {
          bullet.x = LEFT_PAD + R;
          bullet.vx = Math.abs(bullet.vx);
          SFX.bounce();
        } else if (bullet.x + R > W - LEFT_PAD) {
          bullet.x = W - LEFT_PAD - R;
          bullet.vx = -Math.abs(bullet.vx);
          SFX.bounce();
        }
        var hit = bullet.y - R <= ceilingOffsetY;
        if (!hit) {
          for (var r = 0; r < grid.length && !hit; r++) {
            for (var c = 0; c < grid[r].length; c++) {
              if (grid[r][c] === -1) continue;
              var pos = cellCenter(r, c);
              if (Math.hypot(bullet.x - pos.x, bullet.y - pos.y) <= DIAM - 4) {
                hit = true;
                break;
              }
            }
          }
        }
        if (hit) {
          snapBullet();
          break;
        }
      }
    }
  }

  // ==================== 渲染 ====================
  function drawBubble(x, y, colorIdx, radius) {
    var r = radius || R - 1;
    ctx.save();
    if (colorIdx === RAINBOW) {
      var g = ctx.createRadialGradient(x - r * 0.3, y - r * 0.3, 2, x, y, r);
      g.addColorStop(0, '#ffffff');
      g.addColorStop(0.35, '#f472b6');
      g.addColorStop(0.7, '#38bdf8');
      g.addColorStop(1, '#a855f7');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#fef08a';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 14px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('★', x, y + 1);
    } else {
      var pal = COLORS[colorIdx] || COLORS[0];
      var bg = ctx.createRadialGradient(x - r * 0.32, y - r * 0.32, 2, x, y, r);
      bg.addColorStop(0, pal.light);
      bg.addColorStop(0.55, pal.main);
      bg.addColorStop(1, pal.dark);
      ctx.fillStyle = bg;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      // 玻璃高光点
      ctx.fillStyle = 'rgba(255,255,255,0.55)';
      ctx.beginPath();
      ctx.ellipse(x - r * 0.32, y - r * 0.34, r * 0.28, r * 0.16, -0.6, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
  function drawAimGuide() {
    if (state !== 'playing' || bullet) return;
    ctx.save();
    var x = SHOOT_X,
      y = SHOOT_Y;
    var vx = Math.cos(aimAngle),
      vy = Math.sin(aimAngle);
    var col = curColor === RAINBOW ? '#f472b6' : COLORS[curColor].light;
    ctx.fillStyle = col;
    var step = 12;
    for (var i = 1; i <= 42; i++) {
      x += vx * step;
      y += vy * step;
      if (x - R < LEFT_PAD) {
        x = LEFT_PAD + R + (LEFT_PAD + R - x);
        vx = -vx;
      } else if (x + R > W - LEFT_PAD) {
        x = W - LEFT_PAD - R - (x - (W - LEFT_PAD - R));
        vx = -vx;
      }
      if (y <= ceilingOffsetY + R) break;
      // 撞到已有泡泡停止预览线
      var stop = false;
      for (var r = 0; r < grid.length && !stop; r++) {
        for (var c = 0; c < grid[r].length; c++) {
          if (grid[r][c] === -1) continue;
          var pos = cellCenter(r, c);
          if (Math.hypot(x - pos.x, y - pos.y) <= DIAM - 5) stop = true;
        }
      }
      if (stop) break;
      ctx.globalAlpha = Math.max(0.15, 0.85 - i * 0.017);
      ctx.beginPath();
      ctx.arc(x, y, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
  function render() {
    // 背景与侧墙边框
    ctx.fillStyle = '#120d26';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#1e1640';
    ctx.fillRect(0, 0, LEFT_PAD, H);
    ctx.fillRect(W - LEFT_PAD, 0, LEFT_PAD, H);

    // 顶部压顶铁板
    ctx.fillStyle = '#3b2667';
    ctx.fillRect(LEFT_PAD, 0, W - LEFT_PAD * 2, ceilingOffsetY);
    ctx.fillStyle = '#a855f7';
    ctx.fillRect(LEFT_PAD, ceilingOffsetY - 3, W - LEFT_PAD * 2, 3);

    // 危险警戒线
    ctx.save();
    ctx.strokeStyle = 'rgba(244, 63, 94, 0.45)';
    ctx.lineWidth = 2;
    ctx.setLineDash([8, 6]);
    ctx.beginPath();
    ctx.moveTo(LEFT_PAD, DANGER_Y);
    ctx.lineTo(W - LEFT_PAD, DANGER_Y);
    ctx.stroke();
    ctx.restore();

    // 网格泡泡
    for (var r = 0; r < grid.length; r++) {
      for (var c = 0; c < grid[r].length; c++) {
        if (grid[r][c] === -1) continue;
        var pos = cellCenter(r, c);
        drawBubble(pos.x, pos.y, grid[r][c]);
      }
    }

    // 悬空连锁掉落的泡泡
    for (var f = 0; f < fallingBubbles.length; f++) {
      var fb = fallingBubbles[f];
      drawBubble(fb.x, fb.y, fb.color);
    }

    // 瞄准反射虚线
    drawAimGuide();

    // 发射器指针
    ctx.save();
    ctx.translate(SHOOT_X, SHOOT_Y);
    ctx.rotate(aimAngle + Math.PI / 2);
    ctx.fillStyle = '#e2e8f0';
    ctx.beginPath();
    ctx.moveTo(0, -44);
    ctx.lineTo(-9, -24);
    ctx.lineTo(-4, -24);
    ctx.lineTo(-4, 0);
    ctx.lineTo(4, 0);
    ctx.lineTo(4, -24);
    ctx.lineTo(9, -24);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // 发射器底座与当前/下个泡泡
    ctx.fillStyle = '#2e1d54';
    ctx.strokeStyle = '#a855f7';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(SHOOT_X, SHOOT_Y, 27, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    if (!bullet) drawBubble(SHOOT_X, SHOOT_Y, curColor, R - 1);

    // 下一个泡泡预览（左下角）
    ctx.fillStyle = '#a78bfa';
    ctx.font = 'bold 11px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('NEXT', SHOOT_X - 76, SHOOT_Y + 26);
    drawBubble(SHOOT_X - 76, SHOOT_Y - 2, nextColor, 15);

    // 飞行中的泡泡
    if (bullet) drawBubble(bullet.x, bullet.y, bullet.color);

    // 粒子与飘字
    for (var p = 0; p < particles.length; p++) {
      var pt = particles[p];
      ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife);
      ctx.fillStyle = pt.col;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, pt.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    for (var k = 0; k < popups.length; k++) {
      var pp = popups[k];
      ctx.globalAlpha = Math.min(1, pp.life * 1.3);
      ctx.font = '900 18px sans-serif';
      ctx.textAlign = 'center';
      ctx.strokeStyle = 'rgba(0,0,0,0.75)';
      ctx.lineWidth = 3;
      ctx.strokeText(pp.txt, pp.x, pp.y);
      ctx.fillStyle = pp.col;
      ctx.fillText(pp.txt, pp.x, pp.y);
    }
    ctx.globalAlpha = 1;
    if (banner) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, banner.timer * 1.4);
      ctx.fillStyle = 'rgba(20, 13, 42, 0.88)';
      ctx.strokeStyle = '#ec4899';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(W / 2 - 150, H / 2 - 42, 300, 84, 14);
      ctx.fill();
      ctx.stroke();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#f472b6';
      ctx.font = '900 26px sans-serif';
      ctx.fillText(banner.text, W / 2, H / 2 - 10);
      ctx.fillStyle = '#e9d5ff';
      ctx.font = '700 13px sans-serif';
      ctx.fillText(banner.sub, W / 2, H / 2 + 20);
      ctx.restore();
    }
  }
  var lastTs = performance.now();
  function loop(ts) {
    var dt = Math.min(0.035, (ts - lastTs) / 1000);
    lastTs = ts;
    update(dt);
    render();
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);

  // ==================== 交互控制 ====================
  function updateAimFromPointer(e) {
    var rect = getGameRect(canvas);
    var px = (getGamePoint(e, "clientX") - rect.left) * (W / rect.width);
    var py = (getGamePoint(e, "clientY") - rect.top) * (H / rect.height);
    var ang = Math.atan2(py - SHOOT_Y, px - SHOOT_X);
    if (ang > -0.15 && ang < Math.PI / 2) ang = -0.15;
    if (ang >= Math.PI / 2 || ang < -Math.PI + 0.15) ang = -Math.PI + 0.15;
    aimAngle = ang;
  }
  canvas.addEventListener('pointermove', function (e) {
    if (state === 'playing') updateAimFromPointer(e);
  });
  canvas.addEventListener('pointerdown', function (e) {
    if (state !== 'playing') return;
    if (e.button === 2) {
      swapBubbles();
      return;
    }
    var rect = getGameRect(canvas);
    var px = (getGamePoint(e, "clientX") - rect.left) * (W / rect.width);
    var py = (getGamePoint(e, "clientY") - rect.top) * (H / rect.height);
    // 点击左下角 NEXT 泡泡区域也可直接交换
    if (Math.hypot(px - (SHOOT_X - 76), py - SHOOT_Y) < 28) {
      swapBubbles();
      return;
    }
    updateAimFromPointer(e);
  });
  canvas.addEventListener('pointerup', function (e) {
    if (state !== 'playing' || e.button === 2) return;
    var rect = getGameRect(canvas);
    var px = (getGamePoint(e, "clientX") - rect.left) * (W / rect.width);
    var py = (getGamePoint(e, "clientY") - rect.top) * (H / rect.height);
    if (Math.hypot(px - (SHOOT_X - 76), py - SHOOT_Y) < 28) return;
    updateAimFromPointer(e);
    shoot();
  });
  canvas.addEventListener('contextmenu', function (e) {
    e.preventDefault();
  });
  document.getElementById('startBtn').addEventListener('click', startNewGame);
  document.getElementById('retryBtn').addEventListener('click', startNewGame);
  document.getElementById('restartBtn').addEventListener('click', function () {
    startNewGame();
    this.blur();
  });
  document.getElementById('swapBtn').addEventListener('click', function () {
    swapBubbles();
    this.blur();
  });
  soundBtn.addEventListener('click', function () {
    soundOn = !soundOn;
    soundBtn.textContent = soundOn ? '🔊 音效' : '🔇 静音';
    soundBtn.classList.toggle('on', soundOn);
    this.blur();
  });
  window.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') keys.left = true;else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') keys.right = true;else if (e.code === 'Space' || e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') {
      if (state === 'playing') {
        e.preventDefault();
        shoot();
      }
    } else if (e.key === 'c' || e.key === 'C') swapBubbles();
  });
  window.addEventListener('keyup', function (e) {
    if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') keys.left = false;else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') keys.right = false;
  });
  syncHud();
})();
env.installKeyboardBoundary()
}
