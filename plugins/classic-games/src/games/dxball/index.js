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

  var W = 800,
    H = 560;
  var HI_KEY = 'onenav_dxball_hi';
  var canvas = document.getElementById('gameCanvas');
  var ctx = canvas.getContext('2d');
  var canvasBox = document.getElementById('canvasBox');
  var startOverlay = document.getElementById('startOverlay');
  var overOverlay = document.getElementById('overOverlay');
  var scoreEl = document.getElementById('scoreEl');
  var hiEl = document.getElementById('hiEl');
  var levelEl = document.getElementById('levelEl');
  var livesEl = document.getElementById('livesEl');
  var ctrlModeEl = document.getElementById('ctrlModeEl');
  var buffPills = document.getElementById('buffPills');
  var soundBtn = document.getElementById('soundBtn');
  var pauseBtn = document.getElementById('pauseBtn');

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
  function tone(freq, dur, type, vol, endFreq) {
    var ac = getAC();
    if (!ac) return;
    var now = ac.currentTime;
    var o = ac.createOscillator(),
      g = ac.createGain();
    o.type = type || 'square';
    o.frequency.setValueAtTime(freq, now);
    if (endFreq) o.frequency.exponentialRampToValueAtTime(endFreq, now + dur);
    g.gain.setValueAtTime(vol || 0.08, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);
    o.connect(g);
    g.connect(ac.destination);
    o.start(now);
    o.stop(now + dur);
  }
  var SFX = {
    paddle: function () {
      tone(360, 0.06, 'triangle', 0.12, 460);
    },
    wall: function () {
      tone(240, 0.04, 'sine', 0.08);
    },
    brick: function (combo) {
      tone(440 + Math.min(combo, 12) * 45, 0.07, 'square', 0.07);
    },
    metal: function () {
      tone(820, 0.08, 'triangle', 0.1, 620);
    },
    boom: function () {
      tone(140, 0.25, 'sawtooth', 0.16, 40);
    },
    laser: function () {
      tone(1100, 0.08, 'sawtooth', 0.07, 320);
    },
    power: function () {
      tone(523, 0.07, 'triangle', 0.12);
      setTimeout(function () {
        tone(784, 0.1, 'triangle', 0.12);
      }, 65);
    },
    lose: function () {
      tone(260, 0.28, 'sawtooth', 0.12, 95);
    },
    clear: function () {
      [523, 659, 784, 1046].forEach(function (f, i) {
        setTimeout(function () {
          tone(f, 0.14, 'triangle', 0.12);
        }, i * 85);
      });
    }
  };

  // ==================== 10 大经典像素图案关卡 ====================
  // 字符含义：. 空 | R 红 | O 橙 | Y 黄 | G 绿 | C 青 | B 蓝 | P 紫 | S 银甲(2血) | X 爆炸砖 | M 不可毁金砖
  var LEVELS = [{
    name: '经典彩虹墙',
    map: ['RRRRRRRRRRRRRR', 'OOOOOOOOOOOOOO', 'YYYYYYXXYYYYYY', 'GGGGGGGGGGGGGG', 'CCCCCCCCCCCCCC', 'BBBBBBBBBBBBBB', '....SSSSSS....']
  }, {
    name: '太空侵略者',
    map: ['...G......G...', '....G....G....', '...GGGGGGGG...', '..GGRGGGGRGG..', '.GGGGGGGGGGGG.', '.G.GGGGGGGG.G.', '.G.G......G.G.', '....YY..YY....']
  }, {
    name: '烈焰爱心',
    map: ['..RRR....RRR..', '.RRRRR..RRRRR.', 'RRROORRRROORRR', 'RRROOYRRYOORRR', '.RRRROXXORRRR.', '..RRRRRRRRRR..', '...RRRRRRRR...', '.....RRRR.....']
  }, {
    name: '双翼战机',
    map: ['......CC......', '.....CCCC.....', '....CCYYCC....', '..SSCCXXCCSS..', '.BBBBBBBBBBBB.', 'BB..SBBBBBS..B', '....B....B....', '...OO....OO...']
  }, {
    name: '钻石矩阵',
    map: ['......CC......', '.....CGGC.....', '....CGYYGC....', '...CGYXXYGC...', '..CGYSPPSYGC..', '...CGYXXYGC...', '....CGYYGC....', '.....CGGC.....', '......CC......']
  }, {
    name: '爆炸矿区',
    map: ['S.R.X.O.X.R.S.', '.O.Y.G.G.Y.O..', 'S.X.C.B.C.X.S.', '.Y.G.P.P.G.Y..', 'S.O.X.R.X.O.S.', '..MMMMMMMMMM..', '..CCCCCCCCCC..']
  }, {
    name: '微笑太阳',
    map: ['....YYYYYY....', '..YYYYYYYYYY..', '.YYBYYYYYYBYY.', '.YYYYYYYYYYYY.', '.YYYYYOOYYYYY.', '.YYRYYYYYYRYY.', '..YYRRRRRRYY..', '....YYYYYY....']
  }, {
    name: '霓虹城堡',
    map: ['P.P.P....P.P.P', 'PPPPP....PPPPP', 'PPCBBBBBBBBCPP', 'PPBSSSSSSSSBPP', 'PPBS..XX..SBPP', 'PPBS.GGGG.SBPP', 'MMBS.GGGG.SBMM']
  }, {
    name: '星际迷宫',
    map: ['RRRRRRRRRRRRRR', 'M............M', 'M.CCCCCCCCCC.M', 'M.C.YYYYYY.C.M', 'M.C.Y.XX.Y.C.M', 'M.C.YYYYYY.C.M', 'M.SSSS..SSSS.M']
  }, {
    name: 'DX 终极要塞',
    map: ['SSSSSSXXSSSSSS', 'RR..OOOOOO..RR', 'R.R.O.YY.O.R.R', 'R.R.O.XX.O.R.R', 'RR..OOOOOO..RR', 'CC.GGGGGGGG.CC', 'MM.SSBBBBSS.MM', '....PPPPPP....']
  }];
  var BRICK_COLORS = {
    R: ['#f87171', '#dc2626', '#991b1b'],
    O: ['#fb923c', '#ea580c', '#9a3412'],
    Y: ['#fde047', '#eab308', '#854d0e'],
    G: ['#4ade80', '#16a34a', '#166534'],
    C: ['#22d3ee', '#0891b2', '#155e75'],
    B: ['#60a5fa', '#2563eb', '#1e40af'],
    P: ['#c084fc', '#9333ea', '#581c87'],
    S: ['#e2e8f0', '#94a3b8', '#475569'],
    X: ['#fca5a5', '#ef4444', '#7f1d1d'],
    M: ['#fef08a', '#ca8a04', '#713f12']
  };
  var POWER_TYPES = [{
    id: 'laser',
    label: '激光',
    ico: 'L',
    col: '#ef4444',
    text: '🔫 激光炮激活！'
  }, {
    id: 'multi',
    label: '三球',
    ico: '×3',
    col: '#0ea5e9',
    text: '✨ 三球分裂！'
  }, {
    id: 'expand',
    label: '加长',
    ico: '↔',
    col: '#22c55e',
    text: '↔ 挡板加长！'
  }, {
    id: 'magnet',
    label: '磁铁',
    ico: 'M',
    col: '#a855f7',
    text: '🧲 磁铁吸附！'
  }, {
    id: 'fire',
    label: '火球',
    ico: '🔥',
    col: '#f97316',
    text: '🔥 烈焰穿透！'
  }, {
    id: 'life',
    label: '+1命',
    ico: '♥',
    col: '#ec4899',
    text: '♥ 额外生命 +1！'
  }];

  // 星空背景点
  var stars = [];
  for (var si = 0; si < 75; si++) {
    stars.push({
      x: Math.random() * W,
      y: Math.random() * H,
      r: 0.7 + Math.random() * 1.6,
      a: 0.25 + Math.random() * 0.65
    });
  }

  // ==================== 游戏状态 ====================
  var state = 'start'; // start | playing | paused | gameover
  var score = 0;
  var hiScore = 0;
  try {
    hiScore = parseInt(localStorage.getItem(HI_KEY) || '0', 10) || 0;
  } catch (e) {}
  var levelIdx = 0;
  var lives = 3;
  var combo = 0;
  var paddle = {
    x: W / 2,
    y: H - 34,
    w: 112,
    baseW: 112,
    h: 16,
    vx: 0
  };
  var buffs = {
    laser: 0,
    expand: 0,
    magnet: 0,
    fire: 0
  }; // 剩余秒数
  var laserCD = 0;
  var bricks = [];
  var balls = [];
  var powerups = [];
  var lasers = [];
  var particles = [];
  var popups = [];
  var banner = null;
  var shake = 0;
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
  function spawnAttachedBall() {
    balls.push({
      x: paddle.x,
      y: paddle.y - paddle.h / 2 - 8,
      vx: 0,
      vy: 0,
      r: 7.5,
      stuck: true,
      offsetX: 0,
      speed: 410 + Math.min(120, levelIdx * 12)
    });
  }
  function buildLevel(idx) {
    var lv = LEVELS[idx % LEVELS.length];
    var rows = lv.map;
    var cols = rows[0].length;
    var marginX = 36;
    var gap = 4;
    var bw = (W - marginX * 2 - gap * (cols - 1)) / cols;
    var bh = 22;
    var startY = 58;
    bricks = [];
    for (var r = 0; r < rows.length; r++) {
      for (var c = 0; c < cols; c++) {
        var ch = rows[r][c];
        if (ch === '.' || !BRICK_COLORS[ch]) continue;
        bricks.push({
          x: marginX + c * (bw + gap),
          y: startY + r * (bh + gap),
          w: bw,
          h: bh,
          type: ch,
          hp: ch === 'S' ? 2 : ch === 'M' ? 999 : 1,
          maxHp: ch === 'S' ? 2 : 1,
          alive: true,
          hitFlash: 0
        });
      }
    }
    balls = [];
    powerups = [];
    lasers = [];
    combo = 0;
    paddle.x = W / 2;
    spawnAttachedBall();
    banner = {
      title: '第 ' + (idx + 1) + ' 关',
      sub: lv.name,
      timer: 1.7
    };
    syncHud();
  }
  function startNewGame() {
    score = 0;
    lives = 3;
    levelIdx = 0;
    buffs = {
      laser: 0,
      expand: 0,
      magnet: 0,
      fire: 0
    };
    paddle.w = paddle.baseW;
    particles = [];
    popups = [];
    startOverlay.classList.remove('show');
    overOverlay.classList.remove('show');
    canvasBox.classList.remove('show-cursor');
    state = 'playing';
    buildLevel(0);
  }
  function syncHud() {
    scoreEl.textContent = score;
    hiEl.textContent = hiScore;
    levelEl.textContent = levelIdx + 1 + ' / ' + LEVELS.length;
    livesEl.textContent = '♥'.repeat(Math.max(0, lives));
    var html = '';
    if (buffs.laser > 0) html += '<span class="buff-pill" style="color:#fca5a5;border-color:#ef4444;">🔫 激光 ' + Math.ceil(buffs.laser) + 's</span>';
    if (buffs.expand > 0) html += '<span class="buff-pill" style="color:#86efac;border-color:#22c55e;">↔ 加长 ' + Math.ceil(buffs.expand) + 's</span>';
    if (buffs.magnet > 0) html += '<span class="buff-pill" style="color:#d8b4fe;border-color:#a855f7;">🧲 磁铁 ' + Math.ceil(buffs.magnet) + 's</span>';
    if (buffs.fire > 0) html += '<span class="buff-pill" style="color:#fdba74;border-color:#f97316;">🔥 火球 ' + Math.ceil(buffs.fire) + 's</span>';
    buffPills.innerHTML = html;
  }
  function addParticles(x, y, col, count) {
    for (var i = 0; i < count; i++) {
      var a = Math.random() * Math.PI * 2;
      var sp = 60 + Math.random() * 190;
      particles.push({
        x: x,
        y: y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        r: 2 + Math.random() * 3,
        col: col,
        life: 0.45 + Math.random() * 0.25,
        maxLife: 0.7
      });
    }
  }
  function addPopup(x, y, txt, col) {
    popups.push({
      x: x,
      y: y,
      txt: txt,
      col: col || '#fde047',
      life: 1.1
    });
  }
  function maybeDropPowerup(bx, by) {
    if (Math.random() > 0.26) return;
    // 权重分配：五大核心道具高概率，+1 命较低概率
    var r = Math.random();
    var pType;
    if (r < 0.21) pType = POWER_TYPES[0];else if (r < 0.43) pType = POWER_TYPES[1];else if (r < 0.63) pType = POWER_TYPES[2];else if (r < 0.80) pType = POWER_TYPES[3];else if (r < 0.94) pType = POWER_TYPES[4];else pType = POWER_TYPES[5];
    powerups.push({
      x: bx,
      y: by,
      vy: 150,
      w: 46,
      h: 18,
      info: pType
    });
  }
  function destroyBrick(br, fromExplosion) {
    if (!br.alive) return;
    if (br.type === 'M' && !fromExplosion && buffs.fire <= 0) {
      br.hitFlash = 0.14;
      SFX.metal();
      return;
    }
    br.hp--;
    br.hitFlash = 0.14;
    if (br.hp > 0) {
      SFX.metal();
      addParticles(br.x + br.w / 2, br.y + br.h / 2, '#e2e8f0', 5);
      return;
    }
    br.alive = false;
    combo++;
    var pts = (br.type === 'S' ? 120 : br.type === 'X' ? 150 : 60) + Math.min(combo * 10, 100);
    score += pts;
    saveHi();
    var col = BRICK_COLORS[br.type][0];
    addParticles(br.x + br.w / 2, br.y + br.h / 2, col, 11);
    if (br.type === 'X') {
      SFX.boom();
      shake = 0.28;
      addPopup(br.x + br.w / 2, br.y, 'BOOM!', '#fb923c');
      var cx = br.x + br.w / 2,
        cy = br.y + br.h / 2;
      for (var i = 0; i < bricks.length; i++) {
        var o = bricks[i];
        if (!o.alive || o === br) continue;
        if (Math.hypot(o.x + o.w / 2 - cx, o.y + o.h / 2 - cy) < 88) {
          o.hp = 1;
          destroyBrick(o, true);
        }
      }
    } else {
      SFX.brick(combo);
      maybeDropPowerup(br.x + br.w / 2, br.y + br.h / 2);
    }
  }
  function applyPowerup(info) {
    SFX.power();
    addPopup(paddle.x, paddle.y - 24, info.text, info.col);
    score += 100;
    saveHi();
    if (info.id === 'laser') {
      buffs.laser = 14;
    } else if (info.id === 'expand') {
      buffs.expand = 16;
    } else if (info.id === 'magnet') {
      buffs.magnet = 16;
    } else if (info.id === 'fire') {
      buffs.fire = 12;
    } else if (info.id === 'life') {
      lives = Math.min(5, lives + 1);
    } else if (info.id === 'multi') {
      var cur = balls.slice();
      for (var i = 0; i < cur.length; i++) {
        var b = cur[i];
        if (balls.length >= 12) break;
        var baseAng = b.stuck ? -Math.PI / 2 : Math.atan2(b.vy, b.vx);
        if (b.stuck) {
          b.stuck = false;
          b.vx = Math.cos(-Math.PI / 2) * b.speed;
          b.vy = Math.sin(-Math.PI / 2) * b.speed;
        }
        [-0.32, 0.32].forEach(function (delta) {
          if (balls.length >= 12) return;
          var a = baseAng + delta;
          balls.push({
            x: b.x,
            y: b.y,
            vx: Math.cos(a) * b.speed,
            vy: Math.sin(a) * b.speed,
            r: b.r,
            stuck: false,
            offsetX: 0,
            speed: b.speed
          });
        });
      }
    }
    syncHud();
  }
  function triggerAction() {
    if (state !== 'playing') return;
    // 释放吸附在挡板上的球
    var released = false;
    for (var i = 0; i < balls.length; i++) {
      var b = balls[i];
      if (b.stuck) {
        b.stuck = false;
        var ratio = Math.max(-0.85, Math.min(0.85, b.offsetX / (paddle.w / 2)));
        var ang = -Math.PI / 2 + ratio * 0.95;
        b.vx = Math.cos(ang) * b.speed;
        b.vy = Math.sin(ang) * b.speed;
        released = true;
      }
    }
    if (released) {
      SFX.paddle();
      return;
    }
    // 发射双管激光
    if (buffs.laser > 0 && laserCD <= 0) {
      laserCD = 0.22;
      lasers.push({
        x: paddle.x - paddle.w / 2 + 10,
        y: paddle.y - 10,
        vy: -680
      });
      lasers.push({
        x: paddle.x + paddle.w / 2 - 10,
        y: paddle.y - 10,
        vy: -680
      });
      SFX.laser();
    }
  }
  function update(dt) {
    if (shake > 0) shake = Math.max(0, shake - dt);
    if (banner) {
      banner.timer -= dt;
      if (banner.timer <= 0) banner = null;
    }
    for (var pi = particles.length - 1; pi >= 0; pi--) {
      var pt = particles[pi];
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.vy += 260 * dt;
      pt.life -= dt;
      if (pt.life <= 0) particles.splice(pi, 1);
    }
    for (var fi = popups.length - 1; fi >= 0; fi--) {
      popups[fi].y -= 36 * dt;
      popups[fi].life -= dt;
      if (popups[fi].life <= 0) popups.splice(fi, 1);
    }
    if (state !== 'playing') return;

    // 道具计时
    var buffChanged = false;
    ['laser', 'expand', 'magnet', 'fire'].forEach(function (k) {
      if (buffs[k] > 0) {
        var before = Math.ceil(buffs[k]);
        buffs[k] = Math.max(0, buffs[k] - dt);
        if (Math.ceil(buffs[k]) !== before) buffChanged = true;
      }
    });
    if (laserCD > 0) laserCD -= dt;

    // 平滑调整挡板宽度
    var targetW = buffs.expand > 0 ? 176 : paddle.baseW;
    paddle.w += (targetW - paddle.w) * Math.min(1, dt * 10);

    // 键盘移动挡板
    var kSpeed = 580;
    if (keys.left) paddle.x -= kSpeed * dt;
    if (keys.right) paddle.x += kSpeed * dt;
    paddle.x = Math.max(paddle.w / 2 + 6, Math.min(W - paddle.w / 2 - 6, paddle.x));

    // 砖块受击闪光衰减
    for (var bi = 0; bi < bricks.length; bi++) {
      if (bricks[bi].hitFlash > 0) bricks[bi].hitFlash -= dt;
    }

    // 激光更新
    for (var li = lasers.length - 1; li >= 0; li--) {
      var lz = lasers[li];
      lz.y += lz.vy * dt;
      if (lz.y < -12) {
        lasers.splice(li, 1);
        continue;
      }
      for (var bIdx = 0; bIdx < bricks.length; bIdx++) {
        var br = bricks[bIdx];
        if (!br.alive) continue;
        if (lz.x >= br.x && lz.x <= br.x + br.w && lz.y >= br.y && lz.y <= br.y + br.h) {
          destroyBrick(br, false);
          lasers.splice(li, 1);
          break;
        }
      }
    }

    // 掉落道具更新
    for (var ui = powerups.length - 1; ui >= 0; ui--) {
      var pu = powerups[ui];
      pu.y += pu.vy * dt;
      if (pu.y > H + 20) {
        powerups.splice(ui, 1);
        continue;
      }
      if (pu.y + pu.h / 2 >= paddle.y - paddle.h / 2 && pu.y - pu.h / 2 <= paddle.y + paddle.h / 2 && pu.x + pu.w / 2 >= paddle.x - paddle.w / 2 && pu.x - pu.w / 2 <= paddle.x + paddle.w / 2) {
        applyPowerup(pu.info);
        powerups.splice(ui, 1);
      }
    }

    // 弹球物理更新
    for (var qi = balls.length - 1; qi >= 0; qi--) {
      var b = balls[qi];
      if (b.stuck) {
        b.x = Math.max(paddle.x - paddle.w / 2 + 10, Math.min(paddle.x + paddle.w / 2 - 10, paddle.x + b.offsetX));
        b.y = paddle.y - paddle.h / 2 - b.r;
        continue;
      }
      b.x += b.vx * dt;
      b.y += b.vy * dt;

      // 墙壁反弹
      if (b.x - b.r < 0) {
        b.x = b.r;
        b.vx = Math.abs(b.vx);
        SFX.wall();
      } else if (b.x + b.r > W) {
        b.x = W - b.r;
        b.vx = -Math.abs(b.vx);
        SFX.wall();
      }
      if (b.y - b.r < 0) {
        b.y = b.r;
        b.vy = Math.abs(b.vy);
        SFX.wall();
      }

      // 落出底边
      if (b.y - b.r > H + 10) {
        balls.splice(qi, 1);
        continue;
      }

      // 挡板碰撞
      if (b.vy > 0 && b.y + b.r >= paddle.y - paddle.h / 2 && b.y - b.r <= paddle.y + paddle.h / 2 && b.x + b.r >= paddle.x - paddle.w / 2 && b.x - b.r <= paddle.x + paddle.w / 2) {
        combo = 0;
        var hitOffset = b.x - paddle.x;
        if (buffs.magnet > 0) {
          b.stuck = true;
          b.offsetX = hitOffset;
          b.vx = 0;
          b.vy = 0;
        } else {
          var norm = Math.max(-0.92, Math.min(0.92, hitOffset / (paddle.w / 2)));
          var ang = -Math.PI / 2 + norm * 1.12;
          b.vx = Math.cos(ang) * b.speed;
          b.vy = Math.sin(ang) * b.speed;
          b.y = paddle.y - paddle.h / 2 - b.r - 0.5;
        }
        SFX.paddle();
      }

      // 砖块碰撞
      for (var k = 0; k < bricks.length; k++) {
        var bk = bricks[k];
        if (!bk.alive) continue;
        var cx = Math.max(bk.x, Math.min(b.x, bk.x + bk.w));
        var cy = Math.max(bk.y, Math.min(b.y, bk.y + bk.h));
        var dx = b.x - cx,
          dy = b.y - cy;
        if (dx * dx + dy * dy <= b.r * b.r) {
          var fireMode = buffs.fire > 0;
          destroyBrick(bk, false);
          if (!fireMode || bk.type === 'M') {
            if (Math.abs(dx) > Math.abs(dy)) b.vx = dx > 0 ? Math.abs(b.vx) : -Math.abs(b.vx);else b.vy = dy > 0 ? Math.abs(b.vy) : -Math.abs(b.vy);
            break;
          }
        }
      }
    }

    // 全部球掉落 -> 扣命
    if (balls.length === 0) {
      lives--;
      buffs = {
        laser: 0,
        expand: 0,
        magnet: 0,
        fire: 0
      };
      SFX.lose();
      shake = 0.25;
      if (lives <= 0) {
        state = 'gameover';
        saveHi();
        canvasBox.classList.add('show-cursor');
        document.getElementById('overTitle').textContent = 'GAME OVER';
        document.getElementById('overDesc').textContent = '本局得分 ' + score + ' · 历史最高 ' + hiScore + ' · 到达第 ' + (levelIdx + 1) + ' 关';
        overOverlay.classList.add('show');
      } else {
        spawnAttachedBall();
      }
      syncHud();
      return;
    }

    // 过关判定（忽略不可毁金砖 M）
    var remain = bricks.some(function (br) {
      return br.alive && br.type !== 'M';
    });
    if (!remain) {
      SFX.clear();
      score += 500;
      saveHi();
      levelIdx++;
      buildLevel(levelIdx);
    } else if (buffChanged) {
      syncHud();
    }
  }

  // ==================== 渲染 ====================
  function render() {
    ctx.save();
    if (shake > 0) {
      ctx.translate((Math.random() - 0.5) * 10 * (shake / 0.28), (Math.random() - 0.5) * 10 * (shake / 0.28));
    }

    // 深空背景
    ctx.fillStyle = '#050814';
    ctx.fillRect(0, 0, W, H);
    for (var i = 0; i < stars.length; i++) {
      var st = stars[i];
      ctx.fillStyle = 'rgba(186, 230, 253,' + st.a + ')';
      ctx.fillRect(st.x, st.y, st.r, st.r);
    }

    // 砖块（DX-Ball 立体斜面质感）
    for (var b = 0; b < bricks.length; b++) {
      var br = bricks[b];
      if (!br.alive) continue;
      var cols = BRICK_COLORS[br.type];
      ctx.fillStyle = br.hitFlash > 0 ? '#ffffff' : cols[1];
      ctx.fillRect(br.x, br.y, br.w, br.h);
      // 上左高光边
      ctx.fillStyle = cols[0];
      ctx.fillRect(br.x, br.y, br.w, 3);
      ctx.fillRect(br.x, br.y, 3, br.h);
      // 下右阴影边
      ctx.fillStyle = cols[2];
      ctx.fillRect(br.x, br.y + br.h - 3, br.w, 3);
      ctx.fillRect(br.x + br.w - 3, br.y, 3, br.h);
      if (br.type === 'X') {
        ctx.fillStyle = '#fef08a';
        ctx.font = '900 11px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('TNT', br.x + br.w / 2, br.y + br.h / 2 + 1);
      } else if (br.type === 'S' && br.hp === 1) {
        ctx.strokeStyle = '#1e293b';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(br.x + 8, br.y + 4);
        ctx.lineTo(br.x + br.w / 2, br.y + br.h - 5);
        ctx.lineTo(br.x + br.w - 10, br.y + 6);
        ctx.stroke();
      }
    }

    // 掉落道具胶囊
    for (var u = 0; u < powerups.length; u++) {
      var pu = powerups[u];
      ctx.save();
      ctx.fillStyle = pu.info.col;
      ctx.shadowColor = pu.info.col;
      ctx.shadowBlur = 10;
      ctx.beginPath();
      ctx.roundRect(pu.x - pu.w / 2, pu.y - pu.h / 2, pu.w, pu.h, 9);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = 'rgba(255,255,255,0.75)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.font = '900 11px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(pu.info.label, pu.x, pu.y + 0.5);
      ctx.restore();
    }

    // 激光束
    ctx.save();
    ctx.fillStyle = '#f87171';
    ctx.shadowColor = '#ef4444';
    ctx.shadowBlur = 10;
    for (var l = 0; l < lasers.length; l++) {
      ctx.fillRect(lasers[l].x - 2, lasers[l].y - 12, 4, 16);
    }
    ctx.restore();

    // 挡板（金属质感 + 激光炮管 + 磁铁紫光）
    ctx.save();
    var px = paddle.x - paddle.w / 2,
      py = paddle.y - paddle.h / 2;
    var pg = ctx.createLinearGradient(0, py, 0, py + paddle.h);
    pg.addColorStop(0, buffs.magnet > 0 ? '#e9d5ff' : '#e2e8f0');
    pg.addColorStop(0.5, buffs.magnet > 0 ? '#a855f7' : '#64748b');
    pg.addColorStop(1, '#1e293b');
    ctx.fillStyle = pg;
    ctx.beginPath();
    ctx.roundRect(px, py, paddle.w, paddle.h, 8);
    ctx.fill();
    // 两端红/蓝护帽
    ctx.fillStyle = buffs.laser > 0 ? '#ef4444' : '#38bdf8';
    ctx.beginPath();
    ctx.roundRect(px, py, 14, paddle.h, [8, 2, 2, 8]);
    ctx.fill();
    ctx.beginPath();
    ctx.roundRect(px + paddle.w - 14, py, 14, paddle.h, [2, 8, 8, 2]);
    ctx.fill();
    if (buffs.laser > 0) {
      ctx.fillStyle = '#fca5a5';
      ctx.fillRect(px + 8, py - 6, 4, 7);
      ctx.fillRect(px + paddle.w - 12, py - 6, 4, 7);
    }
    ctx.restore();

    // 弹球
    for (var q = 0; q < balls.length; q++) {
      var bl = balls[q];
      ctx.save();
      if (buffs.fire > 0) {
        ctx.shadowColor = '#f97316';
        ctx.shadowBlur = 16;
        ctx.fillStyle = '#fde047';
      } else {
        ctx.shadowColor = '#38bdf8';
        ctx.shadowBlur = 10;
        ctx.fillStyle = '#f8fafc';
      }
      ctx.beginPath();
      ctx.arc(bl.x, bl.y, bl.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 粒子
    for (var pi = 0; pi < particles.length; pi++) {
      var p = particles[pi];
      ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
      ctx.fillStyle = p.col;
      ctx.fillRect(p.x, p.y, p.r, p.r);
    }
    ctx.globalAlpha = 1;

    // 飘字
    for (var f = 0; f < popups.length; f++) {
      var pp = popups[f];
      ctx.globalAlpha = Math.min(1, pp.life * 1.4);
      ctx.font = '900 16px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = pp.col;
      ctx.fillText(pp.txt, pp.x, pp.y);
    }
    ctx.globalAlpha = 1;

    // 关卡横幅
    if (banner) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, banner.timer * 1.5);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(W / 2 - 160, H / 2 - 46, 320, 92, 14);
      ctx.fill();
      ctx.stroke();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#38bdf8';
      ctx.font = '900 28px sans-serif';
      ctx.fillText(banner.title, W / 2, H / 2 - 12);
      ctx.fillStyle = '#e2e8f0';
      ctx.font = '700 15px sans-serif';
      ctx.fillText(banner.sub, W / 2, H / 2 + 22);
      ctx.restore();
    }
    if (state === 'paused') {
      ctx.fillStyle = 'rgba(4, 7, 17, 0.65)';
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = '#fde047';
      ctx.font = '900 32px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('已暂停 (按 P 继续)', W / 2, H / 2);
    }
    ctx.restore();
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

  // ==================== 交互绑定（鼠标与键盘无缝互相接管，防误触不瞬移） ====================
  var controlMode = 'mouse'; // mouse | keyboard
  var lastMouseX = null;
  var kbLockMouseX = null;
  function setControlMode(m) {
    if (controlMode === m) return;
    controlMode = m;
    if (ctrlModeEl) ctrlModeEl.textContent = m === 'keyboard' ? '⌨ 键盘' : '🖱 鼠标';
  }
  function togglePause() {
    if (state === 'playing') {
      state = 'paused';
      pauseBtn.textContent = '▶ 继续';
      canvasBox.classList.add('show-cursor');
    } else if (state === 'paused') {
      state = 'playing';
      pauseBtn.textContent = '⏸ 暂停';
      canvasBox.classList.remove('show-cursor');
      lastMouseX = null;
    }
  }
  function movePaddleByClientX(clientX) {
    var rect = getGameRect(canvas);
    var x = (clientX - rect.left) * (W / rect.width);
    paddle.x = Math.max(paddle.w / 2 + 6, Math.min(W - paddle.w / 2 - 6, x));
  }
  canvas.addEventListener('pointermove', function (e) {
    if (state !== 'playing') {
      lastMouseX = getGamePoint(e, "clientX");
      return;
    }
    if (e.pointerType === 'touch') {
      setControlMode('mouse');
      movePaddleByClientX(getGamePoint(e, "clientX"));
      return;
    }
    // 键盘模式下过滤轻微误触（移动超过 26px 才由鼠标接管，且采用相对位移，绝不瞬移居中）
    if (controlMode === 'keyboard') {
      if (kbLockMouseX === null) kbLockMouseX = getGamePoint(e, "clientX");
      if (Math.abs(getGamePoint(e, "clientX") - kbLockMouseX) < 26) {
        lastMouseX = getGamePoint(e, "clientX");
        return;
      }
      setControlMode('mouse');
      lastMouseX = getGamePoint(e, "clientX");
      return;
    }
    if (lastMouseX === null) {
      lastMouseX = getGamePoint(e, "clientX");
      return;
    }
    var rect = getGameRect(canvas);
    var dx = (getGamePoint(e, "clientX") - lastMouseX) * (W / rect.width);
    lastMouseX = getGamePoint(e, "clientX");
    paddle.x = Math.max(paddle.w / 2 + 6, Math.min(W - paddle.w / 2 - 6, paddle.x + dx));
  });
  canvas.addEventListener('pointerleave', function () {
    lastMouseX = null;
  });
  canvas.addEventListener('pointerdown', function (e) {
    if (state !== 'playing') return;
    if (e.pointerType === 'touch') {
      setControlMode('mouse');
      movePaddleByClientX(getGamePoint(e, "clientX"));
    } else {
      lastMouseX = getGamePoint(e, "clientX");
      kbLockMouseX = getGamePoint(e, "clientX");
      setControlMode('mouse');
    }
    triggerAction();
  });
  document.getElementById('mActionBtn').addEventListener('click', triggerAction);
  document.getElementById('startBtn').addEventListener('click', function () {
    lastMouseX = null;
    startNewGame();
  });
  document.getElementById('retryBtn').addEventListener('click', function () {
    lastMouseX = null;
    startNewGame();
  });
  document.getElementById('restartBtn').addEventListener('click', function () {
    lastMouseX = null;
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
  window.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
      keys.left = true;
      if (controlMode !== 'keyboard') {
        kbLockMouseX = lastMouseX;
        setControlMode('keyboard');
      }
    } else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
      keys.right = true;
      if (controlMode !== 'keyboard') {
        kbLockMouseX = lastMouseX;
        setControlMode('keyboard');
      }
    } else if (e.code === 'Space') {
      if (state === 'playing') {
        e.preventDefault();
        triggerAction();
      }
    } else if (e.key === 'p' || e.key === 'P') {
      togglePause();
    }
  });
  window.addEventListener('keyup', function (e) {
    if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') keys.left = false;else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') keys.right = false;
  });
  syncHud();
})();
env.installKeyboardBoundary()
}
